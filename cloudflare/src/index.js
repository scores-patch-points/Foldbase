// The eodb relay as a Cloudflare Worker, backed by D1 (strongly consistent SQLite).
// It speaks the same three calls as the local relay: list / get / create-only put.
// Everything it stores is sealed bytes (AES-GCM) from the client; it never reads them.
// Each space has its own box, opened by a pass (app/keys/def-ground/box.mjs): without one nothing can be listed, read or put, apart from a shared file by its exact
// name and a one-time pairing drop. With the secret RELAY_KEY set, only a request carrying it can start a NEW box; without it anyone may start their own.
// A crowded pairing table asks for work and keeps only a few drops for one address (app/relay-pairs.mjs); it is never answered "full".
// With the variable WORK set to 1 (and no RELAY_KEY), starting a box and filling one past its allowance cost the sender some work (app/relay-work.mjs). Off unless set.
import { PASS_HEADER, KEY_HEADER, KEEPER_PUB_HEADER, KEEPER_SIG_HEADER, boxOf, isFileName, isOwner, claimSent, noRemoving, NO_PASS, OWNER_ONLY } from '../../app/keys/def-ground/box.mjs';
import { parseAllow, allows, clientAddress } from '../../app/gate.mjs';
import { pull } from '../../app/pull.mjs';
import { limits as limitsOf, fromVars, mayPut, isFileObject } from '../../app/limits.mjs';
import { pairPrice, sourceOf, PER_SOURCE } from '../../app/relay-pairs.mjs';
import * as Work from '../../app/relay-work.mjs';
import { warranted } from '../../app/relay-immune.mjs';
import { carry } from './carry.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Max-Age': '600',
};
const MAX = 5 * 1024 * 1024;
const PAIR_MAX = 4096, PAIR_MS = 10 * 60 * 1000;
// `boxed` holds what each space puts. `objects` is what was put before boxes: only a shared file is still read from it, by someone holding its link.
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS objects (name TEXT PRIMARY KEY, value BLOB)',
  'CREATE TABLE IF NOT EXISTS boxed (box TEXT NOT NULL, name TEXT NOT NULL, value BLOB, PRIMARY KEY (box, name))',
  'CREATE INDEX IF NOT EXISTS boxed_name ON boxed (name)',
  // what each box holds and when it was last put into, so a put need not add up the box (app/limits.mjs). A box from before this table is counted once, on its next put.
  'CREATE TABLE IF NOT EXISTS box_use (box TEXT PRIMARY KEY, bytes INTEGER NOT NULL, objects INTEGER NOT NULL, last INTEGER NOT NULL)',
  // the public half of the claim that first named a keeper for a box (app/keys/def-ground/box.mjs): from then on nothing of the box is removed without a matching signature
  'CREATE TABLE IF NOT EXISTS box_keeper (box TEXT PRIMARY KEY, pub TEXT NOT NULL)',
  // what is known of a waiting pairing drop besides its bytes (the `pairs` table): a fingerprint of the address that left it, and what was paid. Gone when the drop is.
  'CREATE TABLE IF NOT EXISTS pairs (id TEXT PRIMARY KEY, value BLOB, expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS pair_from (id TEXT PRIMARY KEY, source TEXT NOT NULL, bits INTEGER NOT NULL, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS pair_from_source ON pair_from (source, expires)',
  // who started boxes lately, while WORK is on: a fingerprint of the address and no box. Gone after a day.
  'CREATE TABLE IF NOT EXISTS box_from (source TEXT NOT NULL, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS box_from_source ON box_from (source, expires)',
  'CREATE INDEX IF NOT EXISTS box_from_expires ON box_from (expires)',
  // what the whole relay holds, kept as it changes: adding up every box on each put would use up the rows a free database may read in a day
  'CREATE TABLE IF NOT EXISTS box_total (one INTEGER PRIMARY KEY, bytes INTEGER NOT NULL, boxes INTEGER NOT NULL, at INTEGER NOT NULL)',
  // file objects an erase left for their links: not listed and not read with a pass
  'CREATE TABLE IF NOT EXISTS hidden (box TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (box, name))',
];
/** what to answer a removal from `box` that may not go ahead, or null. Asked of an empty box too: its claim stands. */
async function noRemovingFrom(env, request, box) {
  const row = await env.DB.prepare('SELECT pub FROM box_keeper WHERE box = ?').bind(box).first();
  return noRemoving(row && row.pub, claimSent(request.headers.get(KEEPER_PUB_HEADER), request.headers.get(KEEPER_SIG_HEADER), box));
}
// the limits (app/limits.mjs) come from Worker variables: BOX_MB, MAX_BOXES, RELAY_MB, BOX_OBJECTS, MAX_PAIRS, IDLE_DAYS. Idle expiry is off unless set, so nothing is let go that the operator did not ask for.
// Idle here means no put: a box that is only read is not counted as used. Counts are checked then written, so a burst of puts at once can pass a limit by a few objects.
const limitsFor = (env) => limitsOf(fromVars(env));
const RECOUNT_MS = 6 * 60 * 60 * 1000;   // typed gap: hand-set. Puts at the same moment can leave the running total a little off
/** { bytes, boxes }: what the whole relay holds (box_total), added up afresh now and then */
async function wholeOf(env, now) {
  const kept = await env.DB.prepare('SELECT bytes, boxes, at FROM box_total WHERE one = 1').first();
  if (kept && now - kept.at < RECOUNT_MS) return kept;
  const all = await env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS bytes, COUNT(*) AS boxes FROM box_use').first();
  await env.DB.prepare('INSERT OR REPLACE INTO box_total (one, bytes, boxes, at) VALUES (1, ?, ?, ?)').bind(all.bytes, all.boxes, now).run();
  return all;
}
/** take a box off the total, before its box_use row goes; and put one back */
const takenOff = (env, box) => env.DB.prepare('UPDATE box_total SET bytes = MAX(bytes - COALESCE((SELECT bytes FROM box_use WHERE box = ?), 0), 0), boxes = MAX(boxes - (SELECT COUNT(*) FROM box_use WHERE box = ?), 0)').bind(box, box);
const putBack = (env, box) => env.DB.prepare('UPDATE box_total SET bytes = bytes + COALESCE((SELECT bytes FROM box_use WHERE box = ?), 0), boxes = boxes + (SELECT COUNT(*) FROM box_use WHERE box = ?)').bind(box, box);
/** let go of boxes nothing has been put into for IDLE_DAYS, a few at a time, so a new space can come in; a device that still has the space puts it back */
async function sweepIdle(env, L, now) {
  if (!L.idleMs) return;
  const { results } = await env.DB.prepare('SELECT box FROM box_use WHERE last < ? ORDER BY last LIMIT 20').bind(now - L.idleMs).all();
  for (const r of results) await env.DB.batch([takenOff(env, r.box), env.DB.prepare('DELETE FROM boxed WHERE box = ?').bind(r.box), env.DB.prepare('DELETE FROM box_use WHERE box = ?').bind(r.box), env.DB.prepare('DELETE FROM hidden WHERE box = ?').bind(r.box)]);   // its keeper stays: the box is still its maker's
}
/** make places for one more drop from `source`: its own oldest go when it holds its share, and when all places are taken, the oldest of whoever holds most, else the oldest least paid for */
async function roomForDrop(env, L, source, each) {
  const gone = async (id) => { await env.DB.batch([env.DB.prepare('DELETE FROM pairs WHERE id = ?').bind(id), env.DB.prepare('DELETE FROM pair_from WHERE id = ?').bind(id)]); };
  if (source && each) {
    const { results } = await env.DB.prepare('SELECT id FROM pair_from WHERE source = ? ORDER BY expires, rowid').bind(source).all();
    for (const r of results.slice(0, Math.max(0, results.length - each + 1))) await gone(r.id);
  }
  if (!L.pairs) return;
  for (let over = (await env.DB.prepare('SELECT COUNT(*) AS n FROM pairs').first()).n - L.pairs + 1; over > 0; over--) {
    const most = await env.DB.prepare("SELECT source, COUNT(*) AS n FROM pair_from WHERE source != '' GROUP BY source ORDER BY n DESC LIMIT 1").first();
    const row = (most && most.n > 1 ? await env.DB.prepare('SELECT id FROM pair_from WHERE source = ? ORDER BY expires, rowid LIMIT 1').bind(most.source).first() : null)
      || await env.DB.prepare('SELECT p.id AS id FROM pairs p LEFT JOIN pair_from f ON f.id = p.id ORDER BY COALESCE(f.bits, 0), p.expires, p.rowid LIMIT 1').first();
    if (!row) return;
    await gone(row.id);
  }
}
/** a fingerprint of who is asking (relay-pairs.mjs sourceOf), or '' when it cannot be told */
async function sourceHash(request) {
  const who = sourceOf(request, { header: 'cf-connecting-ip' });
  return who ? boxOf([...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(who)))].map((b) => b.toString(16).padStart(2, '0')).join('')) : '';
}
// each NEW_STEP boxes one address started in a day add a bit to the price of its next one: a household never notices, a flood soon cannot pay (typed gap: hand-set)
const NEW_STEP = 10, NEW_MS = 24 * 60 * 60 * 1000;
const made = new WeakMap();   // the tables are made on first use too, so a deploy that skipped the migration still works
function ready(env) {
  let p = made.get(env.DB);
  if (!p) { p = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => { made.delete(env.DB); throw e; }); made.set(env.DB, p); }
  return p;
}
// may this request start something new here? Only a question where the owner has set RELAY_KEY.
async function mayStart(env, request, box) {
  if (!env.RELAY_KEY || await isOwner(request.headers.get(KEY_HEADER), env.RELAY_KEY)) return true;
  if (!box) return false;
  await ready(env);
  return !!(await env.DB.prepare('SELECT 1 AS yes FROM boxed WHERE box = ? LIMIT 1').bind(box).first());
}

// D1 returns BLOBs as a byte array; normalise to Uint8Array so Response and comparisons get real bytes.
function asU8(v) {
  if (v == null) return null;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v)) return Uint8Array.from(v);
  if (typeof v === 'string') return new TextEncoder().encode(v);
  return new Uint8Array(v);
}
function bytesEqual(a, b) {
  const ua = asU8(a), ub = asU8(b);
  if (ua.byteLength !== ub.byteLength) return false;
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return false;
  return true;
}

const GATES = new Map();   // ALLOW_FROM, read once per value
export default {
  async fetch(request, env) {
    // ALLOW_FROM (a Worker variable, e.g. "100.64.0.0/10"): only those addresses, as Cloudflare saw them. A value that is not a list of ranges refuses everything rather than letting it all in.
    if (env.ALLOW_FROM) { let g = GATES.get(env.ALLOW_FROM); if (g === undefined) { try { g = parseAllow(env.ALLOW_FROM); } catch (e) { g = null; } GATES.set(env.ALLOW_FROM, g); } if (!g || !allows(g, clientAddress(request, { header: 'cf-connecting-ip' }))) return new Response('This relay answers only on its own network.', { status: 403 }); }
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    // /pull?u=<link>: a shared link fetched FOR the caller, from a short list of named platforms only (app/pull.mjs): the platform sees this Worker, not the person
    if (url.pathname === '/pull' && request.method === 'GET') { const r = await pull(url.searchParams.get('u') || ''); return r.ok ? new Response(r.bytes, { headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }) : new Response(r.why, { status: r.status, headers: CORS }); }
    if (url.pathname === '/carry') return carry(request, env, url, CORS);   // the common carry (carry.js)
    if (url.pathname === '/health') return new Response('ok', { headers: CORS });
    // says what it is, so the app can list its Cloudflare instances by name even on a custom domain; nothing about any space
    if (url.pathname === '/about') return new Response(JSON.stringify({ relay: 'foldbase', runs: 'cloudflare-worker' }), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

    // one-time pairing drop: a few hundred sealed bytes that can be collected once, within ten minutes. Never listed.
    const p = /^\/pair\/([0-9a-f]{32})$/.exec(url.pathname);   // regex-ok: id format
    if (p) {
      const now = Date.now();
      await ready(env);
      await env.DB.batch([env.DB.prepare('DELETE FROM pairs WHERE expires < ?').bind(now), env.DB.prepare('DELETE FROM pair_from WHERE expires < ?').bind(now)]);
      if (request.method === 'PUT') {
        if (!await mayStart(env, request, await boxOf(request.headers.get(PASS_HEADER)))) return new Response(OWNER_ONLY, { status: 403, headers: CORS });
        const body = await request.arrayBuffer();
        if (body.byteLength > PAIR_MAX) return new Response('too large', { status: 413, headers: CORS });
        const L = limitsFor(env), waiting = (await env.DB.prepare('SELECT COUNT(*) AS n FROM pairs').first()).n;
        const bits = env.RELAY_KEY || env.PAIR_WORK === '0' ? 0 : pairPrice({ waiting, limit: L.pairs });
        if (bits && !Work.paysFor(request.headers.get(Work.WORK_HEADER), { box: 'pair', name: p[1], size: body.byteLength, bits, now })) return new Response(Work.ask(bits, now), { status: 428, headers: CORS });
        if (await env.DB.prepare('SELECT id FROM pairs WHERE id = ?').bind(p[1]).first()) return new Response('taken', { status: 409, headers: CORS });
        const source = await sourceHash(request);
        await roomForDrop(env, L, source, env.PAIRS_PER_SOURCE === undefined ? PER_SOURCE : Number(env.PAIRS_PER_SOURCE));
        const r = await env.DB.prepare('INSERT OR IGNORE INTO pairs (id, value, expires) VALUES (?, ?, ?)').bind(p[1], body, now + PAIR_MS).run();
        if (r.meta.changes) await env.DB.prepare('INSERT OR REPLACE INTO pair_from (id, source, bits, expires) VALUES (?, ?, ?, ?)').bind(p[1], source, bits, now + PAIR_MS).run();
        return r.meta.changes ? new Response('created', { status: 201, headers: CORS }) : new Response('taken', { status: 409, headers: CORS });
      }
      if (request.method === 'GET') {   // delete and return in one statement, so two collectors cannot both get it
        const row = await env.DB.prepare('DELETE FROM pairs WHERE id = ? RETURNING value').bind(p[1]).first();
        await env.DB.prepare('DELETE FROM pair_from WHERE id = ?').bind(p[1]).run();
        return row ? new Response(asU8(row.value), { headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }) : new Response('gone', { status: 404, headers: CORS });
      }
      return new Response('method not allowed', { status: 405, headers: CORS });
    }

    const object = /^\/o(?:\/(.+))?$/.exec(url.pathname);   // regex-ok: path
    if (object) {
      const say = (status, text) => new Response(text, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });
      const bytes = (value) => new Response(asU8(value), { headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
      const box = await boxOf(request.headers.get(PASS_HEADER));
      await ready(env);

      if (object[1] === undefined) {
        // the device that made the space can have the relay forget it: with the box's keeper it erases that box and the file links made from it (see app/relay.mjs for why, and its limits)
        if (request.method === 'DELETE') {
          if (!box) return say(401, NO_PASS);
          const no = await noRemovingFrom(env, request, box); if (no) return say(no.status, no.why);
          if (url.searchParams.get('files') === 'keep') {   // everything goes but the file objects, readable by their exact names (a file link) and no other way; they still count against the box
            await env.DB.batch([
              takenOff(env, box),
              env.DB.prepare("DELETE FROM boxed WHERE box = ? AND substr(name, 1, 5) != 'blob/'").bind(box),
              env.DB.prepare('INSERT OR IGNORE INTO hidden (box, name) SELECT box, name FROM boxed WHERE box = ?').bind(box),
              env.DB.prepare('UPDATE box_use SET bytes = (SELECT COALESCE(SUM(LENGTH(value)), 0) FROM boxed WHERE box = ?), objects = (SELECT COUNT(*) FROM boxed WHERE box = ?) WHERE box = ?').bind(box, box, box),
              putBack(env, box),
            ]);
            return say(200, 'erased');
          }
          await env.DB.batch([takenOff(env, box), env.DB.prepare('DELETE FROM boxed WHERE box = ?').bind(box), env.DB.prepare('DELETE FROM box_use WHERE box = ?').bind(box), env.DB.prepare('DELETE FROM hidden WHERE box = ?').bind(box)]);   // the keeper stays: the box is still its maker's
          return say(200, 'erased');
        }
        if (request.method !== 'GET') return say(405, 'method not allowed');
        if (!box) return say(401, NO_PASS);
        const { results } = await env.DB.prepare('SELECT name FROM boxed WHERE box = ? AND name NOT IN (SELECT name FROM hidden WHERE box = ?) ORDER BY name').bind(box, box).all();
        return new Response(JSON.stringify(results.map((r) => r.name)), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }

      let name; try { name = decodeURIComponent(object[1]); } catch { return say(400, 'bad name'); }
      if (request.method === 'GET') {
        if (!box && !isFileName(name)) return say(401, NO_PASS);
        const row = box
          ? await env.DB.prepare('SELECT value FROM boxed WHERE box = ? AND name = ? AND name NOT IN (SELECT name FROM hidden WHERE box = ?)').bind(box, name, box).first()
          // a file link: the first thing ever put under that name, so a later put under it cannot take its place
          : await env.DB.prepare('SELECT value FROM objects WHERE name = ?').bind(name).first()
            || await env.DB.prepare('SELECT value FROM boxed WHERE name = ? ORDER BY rowid LIMIT 1').bind(name).first();
        return !row || row.value == null ? say(404, 'no such object') : bytes(row.value);
      }
      // besides a whole box, the only thing that is ever removed is a content key (a key/ object), with the same keeper
      if (request.method === 'DELETE' && name.startsWith('key/')) {
        if (!box) return say(401, NO_PASS);
        const no = await noRemovingFrom(env, request, box); if (no) return say(no.status, no.why);
        const gone = await env.DB.prepare('DELETE FROM boxed WHERE box = ? AND name = ? RETURNING LENGTH(value) AS n').bind(box, name).first();
        if (gone) await env.DB.batch([env.DB.prepare('UPDATE box_use SET bytes = MAX(bytes - ?, 0), objects = MAX(objects - 1, 0) WHERE box = ?').bind(gone.n || 0, box), env.DB.prepare('UPDATE box_total SET bytes = MAX(bytes - ?, 0)').bind(gone.n || 0)]);
        return say(200, 'gone');
      }
      if (request.method === 'PUT') {
        if (!box) return say(401, NO_PASS);
        if (!await mayStart(env, request, box)) return say(403, OWNER_ONLY);
        const body = await request.arrayBuffer();
        if (body.byteLength > MAX) return say(413, 'too large');
        const row = await env.DB.prepare('SELECT value FROM boxed WHERE box = ? AND name = ?').bind(box, name).first();
        if (row && row.value != null) await env.DB.prepare('DELETE FROM hidden WHERE box = ? AND name = ?').bind(box, name).run();   // put again by a holder of the pass: listed again
        if (row && row.value != null) return bytesEqual(row.value, body) ? say(200, 'same') : say(409, 'exists with different bytes');   // the same object again is no put: never refused for room
        // limits (app/limits.mjs): what the box holds now (a box from before box_use is added up once), and what the whole relay holds when a limit on that is set
        const L = limitsFor(env), now = Date.now();
        let use = await env.DB.prepare('SELECT bytes, objects FROM box_use WHERE box = ?').bind(box).first();
        if (!use) use = await env.DB.prepare('SELECT COALESCE(SUM(LENGTH(value)), 0) AS bytes, COUNT(*) AS objects FROM boxed WHERE box = ?').bind(box).first();
        const isNew = !use.objects, W = env.WORK === '1' && !env.RELAY_KEY ? Work.settings(Work.fromVars(env)) : null;
        if (isNew) await sweepIdle(env, L, now);   // make room before saying no
        const whole = L.totalBytes || ((isNew || W) && L.boxes) ? await wholeOf(env, now) : { bytes: 0, boxes: 0 }, boxes = whole.boxes, total = whole.bytes;
        const source = isNew && W ? await sourceHash(request) : '';
        if (source) await env.DB.prepare('DELETE FROM box_from WHERE expires < ?').bind(now).run();
        if (W) {
          const lately = source ? (await env.DB.prepare('SELECT COUNT(*) AS n FROM box_from WHERE source = ?').bind(source).first()).n : 0;
          const size = body.byteLength, wanted = warranted(W, { box, lately, fill: Work.fillOf(L, { total, boxes }) });
          const bits = wanted ? Work.askFor(Work.price(W, L, { size, isNew, used: use.bytes, total, boxes }) + Math.floor(lately / NEW_STEP)) : 0;
          if (bits && !Work.paysFor(request.headers.get(Work.WORK_HEADER), { box, name, size, bits, now })) return say(428, Work.ask(bits, now));
          const full = Work.room(W, L, { size, total, paid: bits > 0 }); if (full) return say(full.status, full.why);
        }
        const pub = claimSent(request.headers.get(KEEPER_PUB_HEADER), request.headers.get(KEEPER_SIG_HEADER), box), kept = await env.DB.prepare('SELECT pub FROM box_keeper WHERE box = ?').bind(box).first();
        const no = mayPut(L, { size: body.byteLength, use, isNew, boxes, total, file: isFileObject(name), others: !!kept && kept.pub !== pub });
        if (no) return say(no.status, no.why);
        await env.DB.batch([
          ...(pub ? [env.DB.prepare('INSERT OR IGNORE INTO box_keeper (box, pub) VALUES (?, ?)').bind(box, pub)] : []),
          ...(source ? [env.DB.prepare('INSERT INTO box_from (source, expires) VALUES (?, ?)').bind(source, now + NEW_MS)] : []),
          env.DB.prepare('INSERT INTO boxed (box, name, value) VALUES (?, ?, ?)').bind(box, name, body),
          env.DB.prepare('INSERT INTO box_use (box, bytes, objects, last) VALUES (?, ?, ?, ?) ON CONFLICT (box) DO UPDATE SET bytes = bytes + ?, objects = objects + 1, last = ?')
            .bind(box, use.bytes + body.byteLength, use.objects + 1, now, body.byteLength, now),
          env.DB.prepare('UPDATE box_total SET bytes = bytes + ?, boxes = boxes + ?').bind(body.byteLength, isNew ? 1 : 0),
        ]);
        return say(201, 'created');
      }
      return say(405, 'method not allowed');
    }

    return new Response('not found', { status: 404, headers: CORS });
  },
};
