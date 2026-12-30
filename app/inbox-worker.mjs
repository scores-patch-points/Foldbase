// inbox-worker.mjs: the blind inbox (inbox/server.mjs) as a Cloudflare Worker with a D1 database, for a person's OWN Cloudflare account.
// Same calls, so the app and the collector use it unchanged. It holds no key that opens anything. D1 takes at most 2 MB a row, so what it keeps is cut
// into pieces. Bindings: DB (D1), OPERATOR_TOKEN (secret).
// The owner may add storage of their own (inbox-storage.mjs): waiting items then go there, still sealed. Its password or key is kept in the database,
// locked with a key made from OPERATOR_TOKEN, so it can be added from a browser without touching the Worker's settings.
// With APP_COMMIT set it is also the owner's own copy of Foldbase, served from ONE fixed published version, and it relays sealed sync objects (the same
// calls as relay.mjs): so this node helps the owner's devices, and anyone the owner shares a space with, reach each other.
// The owner may also switch an automation (automation.mjs) on for an address. TO ACT ON SOMETHING IT HAS TO READ IT: for a form that means this Worker
// is given the form's opening key. Without an automation nothing here can open anything.
// The owner's own machine comes first: while one keeps visiting (it says how often), an arrival is left for it and this Worker does not run.
// Each inbox has two keys, as on inbox/server.mjs. Its secret is kept in the owner's space, where every member reads it: it collects, closes and reads how things are going. Opening an address, its page,
// an automation and where answers are kept take the owner's key, which only the owner's devices hold. An inbox registered without one takes none of those.
import { sealWith, openSealed, PAD_SIZES, SEALED_OVERHEAD } from './forms.mjs';
import { PASS_HEADER, KEY_HEADER, KEEPER_PUB_HEADER, KEEPER_SIG_HEADER, boxOf, isFileName, isOwner, cloudOwnerKey, claimSent, noRemoving, NO_PASS, OWNER_ONLY } from './keys/def-ground/box.mjs';
import { OTHERS_SHARE } from './limits.mjs';
import { sourceOf } from './relay-pairs.mjs';
import { runAutomation } from './automation.mjs';
import { prepare, openStorage, checkStorage } from './inbox-storage.mjs';

const HOUR = 3600_000, DAYS = 30, PIECE = 1_500_000;
const OWNER_ONLY_WORDS = 'only the owner’s devices can change what this inbox publishes, what it does with answers or where it keeps them';
const NO_OWNER_KEY = 'this inbox was opened without an owner’s key, so it publishes nothing new: connect the server again from Foldbase';
/** what takes the owner's key */
const ownersOnly = (method, rest) => (method === 'PUT' && (rest.startsWith('addresses/') || rest.startsWith('automation/') || rest.startsWith('locks/'))) || ((method === 'PUT' || method === 'DELETE') && rest === 'storage');
const ROOM = 500 * 1024 * 1024;   // one database on Cloudflare's free plan
const ID = /^[a-f0-9]{32}$/, ITEM = /^[a-f0-9]{32}\.[a-f0-9]{24}$/, HEX64 = /^[a-f0-9]{64}$/;
// typed in, not measured. A webhook is smaller than on the Node server: sealing it costs this Worker's limited processor time.
export const LIMITS = { webhook: 1024 * 1024, sealed: 10 * 1024 * 1024, page: 8 * 1024 * 1024, relayObject: 5 * 1024 * 1024, relayBytes: 200 * 1024 * 1024, relayPosts: 2000, waiting: 2000, waitingBytes: 300 * 1024 * 1024, outsideBytes: 5 * 1024 * 1024 * 1024, posts: 30, windowMs: 10 * 60_000 };
const RECHECK = 6 * HOUR;
/** the keys of a locked page (locked-page.mjs): { reader: { proof: a hash, key: sealed bytes } }, or null */
const locksIn = (v) => { const l = v && v.readers && typeof v.readers === 'object' ? Object.entries(v.readers) : []; return l.length && l.length <= 200 && l.every(([id, r]) => ID.test(id) && r && HEX64.test(r.proof) && typeof r.key === 'string' && /^[A-Za-z0-9+/=]{40,400}$/.test(r.key)) ? Object.fromEntries(l.map(([id, r]) => [id, { proof: r.proof, key: r.key }])) : null; };   // regex-ok: base64
const LOCK_TRIES = 10;   // typed gap: how many tries at one page from one connection in ten minutes
const KEPT = ['x-hub-signature-256', 'stripe-signature', 'x-github-event', 'x-signature'];
const SIZES = [...PAD_SIZES.map((n, i) => [n + SEALED_OVERHEAD + 512, ['up to 4 KB', 'up to 16 KB', 'up to 64 KB', 'up to 256 KB', 'up to 1 MB', 'up to 4 MB'][i]]), [Infinity, 'over 4 MB']];   // a padded reply plus what sealing adds, and 512 bytes of room (forms.mjs)
const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data:; media-src data: blob:; connect-src 'self'; form-action 'none'; base-uri 'none'";
const ABOUT = {
  // what it is, as the plain relay Worker also says, so the app lists it among your Cloudflare instances whatever its address
  relay: 'foldbase', runs: 'cloudflare-worker',
  records: [
    'Counts, published at /log one hour behind: how many things arrived (by rough size), were collected, expired or were refused. No sender, no address.',
    'What is waiting: the sealed item, which address it was left at, and the hour it came. Deleted when its owner has saved it, or after 30 days.',
    'For each page locked with codes: a fingerprint of each reader’s proof, and their key, sealed so that this server cannot open it. Deleted when withdrawn.',
  ],
  couldSee: [
    'This inbox runs in its owner’s Cloudflare account. Cloudflare sees every connection: IP address, address used, time and size.',
    'Cloudflare, or someone who got into that account, could read anything NOT sealed before sending (ordinary webhooks) as it arrives, or change this program.',
    'A changed program could serve a changed form page that reads answers before they are sealed.',
    'Deleted data may remain in the database’s history for a time.',
  ],
};
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, ' + [PASS_HEADER, KEY_HEADER, KEEPER_PUB_HEADER, KEEPER_SIG_HEADER].join(', '), 'Access-Control-Max-Age': '600' };

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS inboxes (id TEXT PRIMARY KEY, secret TEXT NOT NULL, pub TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS inbox_owners (inbox TEXT PRIMARY KEY, hash TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS addresses (id TEXT PRIMARY KEY, inbox TEXT NOT NULL, live INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS items (name TEXT PRIMARY KEY, inbox TEXT NOT NULL, address TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, outside INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS storage (inbox TEXT PRIMARY KEY, kind TEXT NOT NULL, sealed BLOB NOT NULL, ok INTEGER NOT NULL, error TEXT NOT NULL, checked INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS pieces (owner TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (owner, n))',
  'CREATE TABLE IF NOT EXISTS locks (address TEXT PRIMARY KEY, inbox TEXT NOT NULL, readers TEXT NOT NULL)',   // locked pages: each reader's key, sealed (locked-page.mjs)
  'CREATE TABLE IF NOT EXISTS hours (hour INTEGER NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (hour, kind))',
  'CREATE TABLE IF NOT EXISTS log (hour INTEGER PRIMARY KEY, entry TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS objects (name TEXT PRIMARY KEY, size INTEGER NOT NULL, outside TEXT NOT NULL DEFAULT \'\')',
  'CREATE TABLE IF NOT EXISTS pairs (id TEXT PRIMARY KEY, value BLOB NOT NULL, expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS keepers (box TEXT PRIMARY KEY, pub TEXT NOT NULL)',   // who may remove from a space's box (keys/def-ground/box.mjs)
  'CREATE TABLE IF NOT EXISTS machines (inbox TEXT PRIMARY KEY, until INTEGER NOT NULL)',   // the owner's own machine: taken to be on until then
  'CREATE TABLE IF NOT EXISTS yours (name TEXT PRIMARY KEY)',   // arrivals left for that machine to act on
  'CREATE TABLE IF NOT EXISTS automations (address TEXT PRIMARY KEY, inbox TEXT NOT NULL, sealed BLOB NOT NULL, every INTEGER NOT NULL, ok INTEGER NOT NULL, error TEXT NOT NULL, ran INTEGER NOT NULL, runs INTEGER NOT NULL)',
];
const ready = new WeakMap(), seen = new Map();   // memory only

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const json = (code, body) => new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS } });
const fail = (code, error) => json(code, { error });
const hourOf = (t) => Math.floor(t / HOUR) * HOUR;

const q = (db, sql, ...args) => db.prepare(sql).bind(...args);
const count = (db, kind) => q(db, 'INSERT INTO hours (hour, kind, n) VALUES (?, ?, 1) ON CONFLICT (hour, kind) DO UPDATE SET n = n + 1', hourOf(Date.now()), kind).run();
async function put(db, owner, bytes) {
  await q(db, 'DELETE FROM pieces WHERE owner = ?', owner).run();
  for (let n = 0, at = 0; at < bytes.length; n++, at += PIECE) await q(db, 'INSERT INTO pieces (owner, n, data) VALUES (?, ?, ?)', owner, n, bytes.slice(at, at + PIECE)).run();
}
async function take(db, owner) {
  const { results } = await q(db, 'SELECT data FROM pieces WHERE owner = ? ORDER BY n', owner).all();
  if (!results.length) return null;
  const parts = results.map((r) => new Uint8Array(r.data)), out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => { out.set(p, at); return at + p.length; }, 0);
  return out;
}
async function forget(env, name) {
  const db = env.DB, item = await q(db, 'SELECT inbox, outside FROM items WHERE name = ?', name).first();
  if (item?.outside) { try { await (await storeOf(env, item.inbox)).store.del(name); } catch (e) { await mark(db, item.inbox, e); } }
  await q(db, 'DELETE FROM pieces WHERE owner = ?', name).run(); await q(db, 'DELETE FROM items WHERE name = ?', name).run(); await q(db, 'DELETE FROM yours WHERE name = ?', name).run();
}

/* ---- automations the owner switched on ---- */
const NODES = new Set(['webhook', 'text', 'http', 'rss', 'ics', 'json', 'transform', 'store']);   // not the ones that need a computer
function automationFrom(v) {
  const g = v?.graph;
  if (!g || !Array.isArray(g.nodes) || !g.nodes.length || g.nodes.length > 20 || !Array.isArray(g.edges)) throw new Error('That is not an automation.');
  const bad = g.nodes.find((n) => !NODES.has(n?.type));
  if (bad) throw new Error(`The step "${String(bad?.type).slice(0, 20)}" cannot run in the cloud.`);
  return { name: String(v.name || 'automation').slice(0, 80), label: String(v.label || '').slice(0, 80), graph: { nodes: g.nodes, edges: g.edges }, key: typeof v.key === 'string' && /^[0-9a-f]{64}$/.test(v.key) ? v.key : null,   // regex-ok: a key's format
     titles: v.titles && typeof v.titles === 'object' ? v.titles : null, home: v.home === true };
}
async function runFor(env, address, arrived) {
  const db = env.DB, row = await q(db, 'SELECT inbox, sealed FROM automations WHERE address = ?', address).first();
  if (!row) return;
  let error = '';
  try {
    const a = await unlock(env, row.inbox, new Uint8Array(row.sealed));
    let body;
    if (arrived?.sealed) {
      const got = a.key && await openSealed(a.key, address, arrived.sealed);
      if (!got?.answers) throw new Error('could not open what arrived');
      body = Object.fromEntries(Object.entries(got.answers).map(([k, v]) => [a.titles?.[k] || k, v]));
    } else if (arrived) { try { body = JSON.parse(arrived.text); } catch { body = arrived.text; } }
    const inbox = await q(db, 'SELECT pub FROM inboxes WHERE id = ?', row.inbox).first();
    let requests = 0;
    const ctx = { unattended: true,   // nobody is watching this run: its steps send where they were set to (automation.mjs)
      automation: a.name,
      triggerData: { path: a.label, body },
      // marked, so an automation that posts to an inbox cannot set itself off again
      fetch: (url, init = {}) => {
        const u = new URL(url);
        if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return Promise.reject(new Error('only https addresses'));
        if (++requests > 10) return Promise.reject(new Error('too many web requests in one run'));
        return fetch(u, { ...init, headers: { ...(init.headers || {}), 'X-Foldbase-Automation': '1' } });
      },
      // "store to table" leaves the rows in this inbox, sealed, for the owner's app to bring in
      space: { landTable: async ({ name, rows }) => {
        const sealed = await sealWith(JSON.parse(inbox.pub), address, { at: Date.now(), type: 'application/json', headers: {}, text: JSON.stringify({ table: name, rows }) });
        const item = `${address}.${hex(crypto.getRandomValues(new Uint8Array(12)))}`;
        await put(db, item, sealed);
        await q(db, 'INSERT INTO items (name, inbox, address, size, at, outside) VALUES (?, ?, ?, ?, ?, 0)', item, row.inbox, address, sealed.length, hourOf(Date.now())).run();
        return { tableId: name, rows: rows.length };
      } },
    };
    const out = await runAutomation(a.graph, ctx);
    const failed = out.order.map((id) => out.results[id]).find((r) => !r.ok);
    if (failed) error = failed.error;
    // a web request that was refused is a failure the owner should hear about
    const refused = Object.values(out.results).find((r) => r.ok && r.output?.status >= 400);
    if (!error && refused) error = `a web address answered ${refused.output.status}`;
  } catch (e) { error = String(e.message || e); }
  await q(db, 'UPDATE automations SET ok = ?, error = ?, ran = ?, runs = runs + 1 WHERE address = ?', error ? 0 : 1, error.slice(0, 200), Date.now(), address).run();
}
const machineOn = async (db, inbox) => ((await q(db, 'SELECT until FROM machines WHERE inbox = ?', inbox).first())?.until || 0) > Date.now();
// left to the owner's machine only when it is on AND holds this automation too (`home`): an older app did not give it one
async function leftForMachine(env, inbox, address) {
  if (!await machineOn(env.DB, inbox)) return false;
  const row = await q(env.DB, 'SELECT sealed FROM automations WHERE address = ?', address).first();
  try { return !!row && (await unlock(env, inbox, new Uint8Array(row.sealed))).home === true; } catch { return false; }
}
async function automationStatus(db, address) {
  const row = await q(db, 'SELECT inbox, every, ok, error, ran, runs FROM automations WHERE address = ?', address).first();
  return json(200, row ? { on: true, every: row.every, ok: !!row.ok, error: row.error, ran: row.ran, runs: row.runs, machine: await machineOn(db, row.inbox) } : { on: false });
}

/* ---- the owner's own storage ---- */
const lockKey = async (env) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`foldbase-storage/1|${env.OPERATOR_TOKEN}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function lock(env, inbox, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(inbox) }, await lockKey(env), new TextEncoder().encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
const unlock = async (env, inbox, bytes) => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: new TextEncoder().encode(inbox) }, await lockKey(env), bytes.slice(12))));
async function storeOf(env, inbox) {
  const row = await q(env.DB, 'SELECT kind, sealed, ok, error, checked FROM storage WHERE inbox = ?', inbox).first();
  return row && { row, store: openStorage(await unlock(env, inbox, new Uint8Array(row.sealed)), undefined, env.STORAGE_URLS) };
}
const mark = (db, inbox, error) => q(db, 'UPDATE storage SET ok = ?, error = ?, checked = ? WHERE inbox = ?', error ? 0 : 1, error ? String(error.message || error).slice(0, 200) : '', Date.now(), inbox).run();
async function recheck(env, inbox) {
  const s = await storeOf(env, inbox);
  if (!s) return;
  try { await checkStorage(s.store); await mark(env.DB, inbox, null); } catch (e) { await mark(env.DB, inbox, e); }
}
async function storageStatus(env, inbox) {
  const row = await q(env.DB, 'SELECT kind, ok, error, checked FROM storage WHERE inbox = ?', inbox).first();
  const held = await q(env.DB, 'SELECT COUNT(*) AS n FROM items WHERE inbox = ? AND outside = 1', inbox).first();
  return json(200, row ? { kind: row.kind, ok: !!row.ok, error: row.error, checked: row.checked, holding: held.n } : { kind: null });
}

/** publish finished hours (each entry locking in the one before) and drop what has waited too long */
async function tidy(env) {
  const db = env.DB, now = Date.now();
  const { results: old } = await q(db, 'SELECT name FROM items WHERE at < ? LIMIT 20', now - DAYS * 24 * HOUR).all();
  for (const { name } of old) { await forget(env, name); await count(db, 'expired'); }
  const { results } = await q(db, 'SELECT hour, kind, n FROM hours WHERE hour < ? ORDER BY hour, kind', hourOf(now)).all();
  for (const hour of [...new Set(results.map((r) => r.hour))]) {
    const rows = results.filter((r) => r.hour === hour), of = (k) => rows.find((r) => r.kind === k)?.n || 0;
    const last = await q(db, 'SELECT entry FROM log ORDER BY hour DESC LIMIT 1').first();
    const entry = { hour: new Date(hour).toISOString().slice(0, 13) + ':00Z', arrived: Object.fromEntries(rows.filter((r) => r.kind.startsWith('up to') || r.kind.startsWith('over')).map((r) => [r.kind, r.n])), collected: of('collected'), expired: of('expired'), refused: of('refused'), prev: last ? JSON.parse(last.entry).hash : '0'.repeat(64) };
    await q(db, 'INSERT OR IGNORE INTO log (hour, entry) VALUES (?, ?)', hour, JSON.stringify({ ...entry, hash: await sha(JSON.stringify(entry)) })).run();
    await q(db, 'DELETE FROM hours WHERE hour = ?', hour).run();
  }
}

function flooding(request, address, posts = LIMITS.posts) {
  const who = `${address}|${sourceOf(request, { header: 'cf-connecting-ip' })}`, t = Date.now(), recent = (seen.get(who) || []).filter((x) => t - x < LIMITS.windowMs);
  if (recent.length >= posts) return true;
  recent.push(t); seen.set(who, recent);
  if (seen.size > 5000) seen.clear();
  return false;
}
const read = async (request, max) => {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  return bytes.length > max ? null : bytes;
};

async function arrive(env, request, address, context) {
  const db = env.DB;
  const rec = await q(db, 'SELECT inbox, live FROM addresses WHERE id = ?', address).first();
  if (!rec || !rec.live) return fail(404, 'nothing is received here');
  if (flooding(request, address)) { await count(db, 'refused'); return fail(429, 'too many from this connection'); }
  const type = (request.headers.get('content-type') || '').slice(0, 120), sealedAlready = type.startsWith('application/x-foldbase-sealed');
  const bytes = await read(request, sealedAlready ? LIMITS.sealed : LIMITS.webhook);
  if (!bytes) return fail(413, 'too large');
  if (!bytes.length) return fail(400, 'empty');
  let sealed = bytes;
  if (!sealedAlready) {
    const inbox = await q(db, 'SELECT pub FROM inboxes WHERE id = ?', rec.inbox).first();
    let text = null; try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { /* not text */ }
    const headers = Object.fromEntries(KEPT.filter((h) => request.headers.get(h)).map((h) => [h, request.headers.get(h).slice(0, 500)]));
    let binary = ''; if (text === null) for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    sealed = await sealWith(JSON.parse(inbox.pub), address, { at: Date.now(), type, headers, ...(text === null ? { base64: btoa(binary) } : { text }) });
  }
  const held = await q(db, 'SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN outside = 0 THEN size ELSE 0 END), 0) AS here, COALESCE(SUM(CASE WHEN outside = 1 THEN size ELSE 0 END), 0) AS there FROM items WHERE inbox = ?', rec.inbox).first();
  if (held.n >= LIMITS.waiting) { await count(db, 'refused'); return fail(429, 'this inbox is full'); }
  const name = `${address}.${hex(crypto.getRandomValues(new Uint8Array(12)))}`;
  let outside = 0;
  const extra = await storeOf(env, rec.inbox);
  // storage that failed is left alone until it is checked again, so one bad password does not slow every arrival
  if (extra && (extra.row.ok || Date.now() - extra.row.checked > RECHECK) && held.there + sealed.length <= LIMITS.outsideBytes) {
    try { await extra.store.put(name, sealed); outside = 1; if (!extra.row.ok) await mark(db, rec.inbox, null); } catch (e) { await mark(db, rec.inbox, e); }
  }
  if (!outside) {
    if (held.here + sealed.length > LIMITS.waitingBytes) { await count(db, 'refused'); return fail(429, 'this inbox is full'); }
    await put(db, name, sealed);
  }
  const fromAutomation = request.headers.get('x-foldbase-automation'), left = !fromAutomation && await leftForMachine(env, rec.inbox, address);
  if (left) await q(db, 'INSERT OR IGNORE INTO yours (name) VALUES (?)', name).run();   // marked before it is listed, so a visit cannot miss the mark
  await q(db, 'INSERT INTO items (name, inbox, address, size, at, outside) VALUES (?, ?, ?, ?, ?, ?)', name, rec.inbox, address, sealed.length, hourOf(Date.now()), outside).run();   // listed only once it is all in
  await count(db, SIZES.find(([n]) => sealed.length <= n)[1]);
  if (!fromAutomation && !left) {
    const task = runFor(env, address, sealedAlready ? { sealed: bytes } : { text: new TextDecoder().decode(bytes) });
    if (context?.waitUntil) context.waitUntil(task); else await task;   // the sender is not kept waiting
  }
  return json(201, { received: true });
}

async function owner(env, request, inbox, rest) {
  const db = env.DB;
  const rec = await q(db, 'SELECT secret FROM inboxes WHERE id = ?', inbox).first();
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!rec) return fail(401, 'not your inbox');
  const ownerHash = (await q(db, 'SELECT hash FROM inbox_owners WHERE inbox = ?', inbox).first())?.hash || '';
  const given = await sha(bearer), held = !!ownerHash && same(given, ownerHash);
  if (!held && !same(given, rec.secret)) return fail(401, 'not your inbox');
  const method = request.method;
  if (!held && ownersOnly(method, rest)) return fail(403, ownerHash ? OWNER_ONLY_WORDS : NO_OWNER_KEY);
  let m;
  if ((m = rest.match(/^addresses\/([a-f0-9]{32})(\/page)?$/))) {
    const had = await q(db, 'SELECT inbox FROM addresses WHERE id = ?', m[1]).first();
    if (had && had.inbox !== inbox) return fail(409, 'that address is taken');
    if (m[2] && method === 'PUT') {
      if (!had) return fail(404, 'no such address');
      const bytes = await read(request, LIMITS.page);
      if (!bytes) return fail(413, 'too large');
      await put(db, `page:${m[1]}`, bytes);
      return json(201, { page: true });
    }
    if (!m[2] && (method === 'PUT' || method === 'DELETE')) {
      const live = method === 'PUT' ? 1 : 0;
      if (had || live) await q(db, 'INSERT INTO addresses (id, inbox, live) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET live = excluded.live', m[1], inbox, live).run();
      if (!live) await q(db, 'DELETE FROM pieces WHERE owner = ?', `page:${m[1]}`).run();
      return json(live ? 201 : 200, { on: !!live });
    }
    return fail(405, 'no route');
  }
  if ((m = rest.match(/^automation\/([a-f0-9]{32})$/))) {
    const had = await q(db, 'SELECT inbox FROM addresses WHERE id = ?', m[1]).first();
    if (!had || had.inbox !== inbox) return fail(404, 'no such address');
    if (method === 'DELETE') { await q(db, 'DELETE FROM automations WHERE address = ?', m[1]).run(); return automationStatus(db, m[1]); }
    if (method === 'PUT') {
      const bytes = await read(request, 64 * 1024);
      if (!bytes) return fail(413, 'too large');
      let a, every;
      try { const v = JSON.parse(new TextDecoder().decode(bytes)); a = automationFrom(v); every = Math.max(0, Math.min(Math.floor(Number(v.every) || 0), 10080)); } catch (e) { return fail(400, String(e.message || e).slice(0, 200)); }
      await q(db, 'INSERT INTO automations (address, inbox, sealed, every, ok, error, ran, runs) VALUES (?, ?, ?, ?, 1, ?, 0, 0) ON CONFLICT (address) DO UPDATE SET sealed = excluded.sealed, every = excluded.every, ok = 1, error = excluded.error', m[1], inbox, await lock(env, inbox, a), every, '').run();
    }
    return automationStatus(db, m[1]);
  }
  if (rest === 'status' && method === 'GET') {
    const one = (sql, ...args) => q(db, sql, ...args).first();
    const waiting = await one('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM items WHERE inbox = ?', inbox);
    const sync = await one("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes, COALESCE(SUM(CASE WHEN outside != '' THEN size ELSE 0 END), 0) AS outside FROM objects");
    const used = await one('SELECT COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM pieces');
    const addresses = await one('SELECT COUNT(*) AS n FROM addresses WHERE inbox = ? AND live = 1', inbox);
    const automations = await one('SELECT COUNT(*) AS n, COALESCE(SUM(runs), 0) AS runs, COALESCE(SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END), 0) AS failing FROM automations WHERE inbox = ?', inbox);
    const extra = await one('SELECT kind, ok, error FROM storage WHERE inbox = ?', inbox);
    return json(200, { now: Date.now(), waiting, sync: { ...sync, limit: LIMITS.relayBytes }, stored: used.bytes, room: ROOM, addresses: addresses.n, automations, storage: extra ? { kind: extra.kind, ok: !!extra.ok, error: extra.error } : null, app: env.APP_COMMIT || null, host: 'cloudflare' });
  }
  if (rest === 'storage' && method === 'GET') {
    const row = await q(db, 'SELECT checked FROM storage WHERE inbox = ?', inbox).first();
    if (row && Date.now() - row.checked > RECHECK) await recheck(env, inbox);   // asking is also when an old answer is renewed
    return storageStatus(env, inbox);
  }
  if (rest === 'storage/check' && method === 'POST') { await recheck(env, inbox); return storageStatus(env, inbox); }
  if (rest === 'storage' && (method === 'PUT' || method === 'DELETE')) {
    const holding = await q(db, 'SELECT COUNT(*) AS n FROM items WHERE inbox = ? AND outside = 1', inbox).first();
    const synced = await q(db, 'SELECT COUNT(*) AS n FROM objects WHERE outside = ?', inbox).first();
    if (method === 'DELETE') {
      if (holding.n) return fail(409, `Collect the ${holding.n} waiting there first.`);
      if (synced.n) return fail(409, 'Your synced data is kept there, so it cannot be removed. Change its password instead.');
      await q(db, 'DELETE FROM storage WHERE inbox = ?', inbox).run();
      return storageStatus(env, inbox);
    }
    const bytes = await read(request, 8192);
    let config;
    try { config = await prepare(JSON.parse(new TextDecoder().decode(bytes)), undefined, env.STORAGE_URLS); await checkStorage(openStorage(config, undefined, env.STORAGE_URLS)); }
    catch (e) { return fail(400, String(e.message || e).slice(0, 200)); }   // nothing is kept unless it works
    const before = await storeOf(env, inbox);
    if (before && before.row.kind !== config.kind && (holding.n || synced.n)) return fail(409, 'Things are kept in the storage you have now, so it cannot be swapped for another kind yet.');
    await q(db, 'INSERT INTO storage (inbox, kind, sealed, ok, error, checked) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT (inbox) DO UPDATE SET kind = excluded.kind, sealed = excluded.sealed, ok = 1, error = excluded.error, checked = excluded.checked', inbox, config.kind, await lock(env, inbox, config), '', Date.now()).run();
    return storageStatus(env, inbox);
  }
  if (rest === 'items' && method === 'GET') {
    // every one, not a first page: what cannot be opened stays, and must not hide what came after it (LIMITS.waiting bounds the list)
    // said by the owner's own machine that runs automations: it is taken to be on until it has missed three visits (typed gap: three is not measured)
    const every = Math.min(Math.max(0, Math.floor(Number(request.headers.get('x-foldbase-runs-every')) || 0)), 3600);
    if (every) await q(db, 'INSERT INTO machines (inbox, until) VALUES (?, ?) ON CONFLICT (inbox) DO UPDATE SET until = excluded.until', inbox, Date.now() + 3 * every * 1000).run();
    return json(200, { items: (await q(db, 'SELECT name, address, size, at, EXISTS (SELECT 1 FROM yours WHERE yours.name = items.name) AS yours FROM items WHERE inbox = ? ORDER BY at', inbox).all()).results });
  }
  if ((m = rest.match(/^locks\/([^/]+)$/)) && ID.test(m[1])) {
    const had = await q(db, 'SELECT inbox FROM locks WHERE address = ?', m[1]).first(); if (had && had.inbox !== inbox) return fail(409, 'that address is taken');
    if (method === 'PUT') { const b = await read(request, 256 * 1024); let r = null; try { r = locksIn(JSON.parse(new TextDecoder().decode(b))); } catch { /* not one */ } if (!r) return fail(400, 'not a lock'); await q(db, 'INSERT INTO locks (address, inbox, readers) VALUES (?, ?, ?) ON CONFLICT (address) DO UPDATE SET readers = excluded.readers', m[1], inbox, JSON.stringify(r)).run(); return json(201, { on: true }); }
    if (method === 'DELETE') { await q(db, 'DELETE FROM locks WHERE address = ?', m[1]).run(); return json(200, { on: false }); }
    return fail(405, 'no route');
  }
  if ((m = rest.match(/^items\/(.+)$/)) && ITEM.test(m[1])) {
    const item = await q(db, 'SELECT outside FROM items WHERE name = ? AND inbox = ?', m[1], inbox).first();
    if (!item) return fail(404, 'no such item');
    if (method === 'GET') {
      let bytes;
      if (item.outside) { try { bytes = await (await storeOf(env, inbox)).store.get(m[1]); } catch (e) { await mark(db, inbox, e); return fail(502, 'your extra storage did not give it back'); } }
      else bytes = await take(db, m[1]);
      return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', ...CORS } });
    }
    if (method === 'DELETE') { await forget(env, m[1]); await count(db, 'collected'); return json(200, { shredded: true }); }
  }
  return fail(404, 'no route');
}

/** a reader's proof for their sealed key. One answer for a wrong proof, a withdrawn reader and a page that never was */
async function unlockFor(db, request, address) {
  if (flooding(request, `k|${address}`, LOCK_TRIES)) return fail(429, 'too many from this connection');
  const b = await read(request, 1024); let v = null, all = null; try { v = JSON.parse(new TextDecoder().decode(b)); } catch { /* not one */ }
  const row = await q(db, 'SELECT readers FROM locks WHERE address = ?', address).first(); try { all = row && JSON.parse(row.readers); } catch { /* none */ }
  const r = v && ID.test(v.r) && HEX64.test(v.p) && all && Object.hasOwn(all, v.r) ? all[v.r] : null; return r && same(await sha(v.p), r.proof) ? json(200, { key: r.key }) : fail(403, 'no');
}

async function openInbox(db, request, operator) {
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!operator || !same(bearer, operator)) return fail(401, 'the operator token is needed to open an inbox');
  const bytes = await read(request, 4096);
  let v; try { v = JSON.parse(new TextDecoder().decode(bytes)); } catch { return fail(400, 'not an inbox'); }
  if (!ID.test(v.id) || !HEX64.test(v.secretHash) || (v.ownerHash !== undefined && (!HEX64.test(v.ownerHash) || v.ownerHash === v.secretHash)) || typeof v.pub !== 'string' || !/^xw1\.[0-9a-f]{2432}$/.test(v.pub)) return fail(400, 'not an inbox');
  if (await q(db, 'SELECT id FROM inboxes WHERE id = ?', v.id).first()) return fail(409, 'that inbox exists');
  await db.batch([q(db, 'INSERT INTO inboxes (id, secret, pub) VALUES (?, ?, ?)', v.id, v.secretHash, JSON.stringify(v.pub)), ...(v.ownerHash ? [q(db, 'INSERT INTO inbox_owners (inbox, hash) VALUES (?, ?)', v.id, v.ownerHash)] : [])]);
  return json(201, { id: v.id });
}

/* ---- the relay: sealed sync objects (list, get, create-only put) and the one-time pairing drop ---- */
// Each space has its own box here (box.mjs): what it puts is kept as `<box>/<name>`, and without its pass nothing can be listed, read or put, apart from a
// shared file by its exact name and a pairing drop. This is one person's cloud, and its address is no secret (every form link carries it), so only its owner
// starts a NEW box or leaves a pairing drop for one: with the key made from OPERATOR_TOKEN, which their device makes when it connects, the token itself, or
// RELAY_KEY if they set one. Boxes that exist, a shared space's included, carry on without it. What was put before boxes carries no box: only a shared
// file is still read from it, by someone holding its link.
const boxRange = (box) => [`${box}/`, `${box}0`];   // every name from "<box>/" up to, not including, "<box>0" ("0" is the character after "/")
const BOXED = "(length(name) > 65 AND substr(name, 65, 1) = '/')";   // 64 characters of box, then the name
const OBJECT = /^[A-Za-z0-9._:-]+(\/[A-Za-z0-9._:-]+)*$/;
const raw = (bytes) => new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', ...CORS } });
async function relay(env, request, u) {
  const db = env.DB, method = request.method;
  const box = await boxOf(request.headers.get(PASS_HEADER));
  const mayStart = async () => {
    const sent = request.headers.get(KEY_HEADER), mine = env.OPERATOR_TOKEN ? [await cloudOwnerKey(env.OPERATOR_TOKEN), env.OPERATOR_TOKEN] : [];
    for (const key of [...mine, env.RELAY_KEY]) if (await isOwner(sent, key)) return true;
    return !!box && !!await q(db, 'SELECT 1 AS yes FROM objects WHERE name >= ? AND name < ? LIMIT 1', ...boxRange(box)).first();
  };
  const pair = u.match(/^\/pair\/([0-9a-f]{32})$/);
  if (pair) {
    await q(db, 'DELETE FROM pairs WHERE expires < ?', Date.now()).run();
    if (method === 'PUT') {
      if (!await mayStart()) return fail(403, OWNER_ONLY);
      const body = await read(request, 4096);
      if (!body) return fail(413, 'too large');
      if (flooding(request, 'pair', 30)) return fail(429, 'too many');
      if (await q(db, 'SELECT id FROM pairs WHERE id = ?', pair[1]).first()) return fail(409, 'taken');
      await q(db, 'INSERT INTO pairs (id, value, expires) VALUES (?, ?, ?)', pair[1], body, Date.now() + 10 * 60_000).run();
      return json(201, { kept: true });
    }
    const row = method === 'GET' && await q(db, 'DELETE FROM pairs WHERE id = ? RETURNING value', pair[1]).first();
    return row ? raw(new Uint8Array(row.value)) : fail(404, 'gone');
  }
  if (u === '/o') {
    if (method !== 'GET') return fail(405, 'no route');
    if (!box) return fail(401, NO_PASS);
    return json(200, (await q(db, 'SELECT name FROM objects WHERE name >= ? AND name < ? ORDER BY name', ...boxRange(box)).all()).results.map((r) => r.name.slice(box.length + 1)));
  }
  let name; try { name = decodeURIComponent(u.slice(3)); } catch { return fail(400, 'bad name'); }
  if (name.length > 300 || name.includes('..') || !OBJECT.test(name)) return fail(400, 'bad name');
  if (!box && !(method === 'GET' && isFileName(name))) return fail(401, NO_PASS);
  const key = `${box}/${name}`;
  // a file link: the first thing ever put under that name, so a later put under it cannot take its place
  const had = box ? await q(db, 'SELECT name, size, outside FROM objects WHERE name = ?', key).first()
    : await q(db, "SELECT name, size, outside FROM objects WHERE name = ? OR (substr(name, 65, 1) = '/' AND substr(name, 66) = ?) ORDER BY rowid LIMIT 1", name, name).first();   // not LIKE: D1 refuses a pattern over 50 bytes
  const fetchIt = async () => (had.outside ? (await storeOf(env, had.outside)).store.get(`sync-${await sha(had.name)}`) : take(db, `o:${had.name}`));
  if (method === 'GET') {
    if (!had) return fail(404, 'no such object');
    try { return raw(await fetchIt()); } catch (e) { await mark(db, had.outside, e); return fail(502, 'your extra storage did not give it back'); }
  }
  // the only thing that is ever removed is a content key (a key/ object), and only with the box's keeper (keys/def-ground/box.mjs)
  if (method === 'DELETE' && name.startsWith('key/')) {
    if (await q(db, 'SELECT 1 AS y FROM objects WHERE name >= ? AND name < ? LIMIT 1', ...boxRange(box)).first()) {
      const row = await q(db, 'SELECT pub FROM keepers WHERE box = ?', box).first();
      const no = noRemoving(row && row.pub, claimSent(request.headers.get(KEEPER_PUB_HEADER), request.headers.get(KEEPER_SIG_HEADER), box));
      if (no) return fail(no.status, no.why);
    }
    if (had) {
      if (had.outside) { try { await (await storeOf(env, had.outside)).store.del(`sync-${await sha(had.name)}`); } catch (e) { await mark(db, had.outside, e); return fail(502, 'your extra storage did not remove it'); } }
      await q(db, 'DELETE FROM pieces WHERE owner = ?', `o:${had.name}`).run();
      await q(db, 'DELETE FROM objects WHERE name = ?', had.name).run();
    }
    return json(200, { gone: true });
  }
  if (method !== 'PUT') return fail(405, 'no route');
  if (!await mayStart()) return fail(403, OWNER_ONLY);
  const body = await read(request, LIMITS.relayObject);
  if (!body) return fail(413, 'too large');
  if (had) { const old = await fetchIt(); return old.length === body.length && old.every((x, i) => x === body[i]) ? json(200, { same: true }) : fail(409, 'exists with different bytes'); }
  if (flooding(request, 'relay', LIMITS.relayPosts)) return fail(429, 'too many');
  const used = await q(db, "SELECT COALESCE(SUM(CASE WHEN outside = '' THEN size ELSE 0 END), 0) AS here, COALESCE(SUM(CASE WHEN outside != '' THEN size ELSE 0 END), 0) AS there FROM objects WHERE " + BOXED).first();
  const pub = claimSent(request.headers.get(KEEPER_PUB_HEADER), request.headers.get(KEEPER_SIG_HEADER), box);
  if (pub) await q(db, 'INSERT OR IGNORE INTO keepers (box, pub) VALUES (?, ?)', box, pub).run();
  const kept = await q(db, 'SELECT pub FROM keepers WHERE box = ?', box).first(), share = kept && kept.pub !== pub ? OTHERS_SHARE : 1;   // the rest is for the devices that made the spaces here (limits.mjs)
  let outside = '';
  const owner = await q(db, 'SELECT inbox, ok FROM storage ORDER BY ok DESC LIMIT 1').first();
  if (owner?.ok && used.there + body.length <= LIMITS.outsideBytes * share) {
    try { await (await storeOf(env, owner.inbox)).store.put(`sync-${await sha(key)}`, body); outside = owner.inbox; } catch (e) { await mark(db, owner.inbox, e); }
  }
  if (!outside) {
    if (used.here + body.length > LIMITS.relayBytes * share) return fail(413, 'this cloud is full: add storage under My cloud');
    await put(db, `o:${key}`, body);
  }
  await q(db, 'INSERT INTO objects (name, size, outside) VALUES (?, ?, ?)', key, body.length, outside).run();
  return json(201, { kept: true });
}

/* ---- the owner's own copy of Foldbase: the files of one published version, and no other ---- */
const APP_BASE = 'https://raw.githubusercontent.com/scores-patch-points/Foldbase';
const TYPES = { html: 'text/html; charset=utf-8', mjs: 'text/javascript; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', ico: 'image/x-icon', wasm: 'application/wasm', woff2: 'font/woff2', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8' };
async function appFile(env, u) {
  const commit = String(env.APP_COMMIT);
  if (!/^[0-9a-f]{40}$/.test(commit)) return fail(404, 'no route');
  if (u === '/version.json') return json(200, { sha: commit });
  if (u === '/config.js') return new Response('// this copy needs no settings\n', { headers: { 'Content-Type': TYPES.js } });
  const path = u === '/' ? '/index.html' : u, parts = path.slice(1).split('/');
  if (parts.some((p) => !/^[A-Za-z0-9_.@-]+$/.test(p) || p.startsWith('.')) || ['test', 'deploy', 'mailbox'].includes(parts[0])) return fail(404, 'not found');
  const r = await fetch(`${env.APP_BASE || APP_BASE}/${commit}/app/${parts.join('/')}`);
  if (!r.ok) return fail(r.status === 404 ? 404 : 502, 'that file could not be fetched');
  return new Response(r.body, { headers: { 'Content-Type': TYPES[parts.at(-1).split('.').pop().toLowerCase()] || 'application/octet-stream', 'Cache-Control': parts.at(-1) === 'sw.js' || path === '/index.html' ? 'no-cache' : 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
}

const escapeHtml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const aboutPage = () => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>What this inbox can see</title><body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.5"><h1>A blind inbox</h1><h2>What it records</h2><ul>${ABOUT.records.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul><h2>What could be seen</h2><ul>${ABOUT.couldSee.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul><p><a href="/log">The public log</a>. It shows what is recorded; it cannot prove that nothing else is.</p>`;

export default {
  // a timer, where the account has one: run the automations that asked to run every so often
  async scheduled(_event, env, context) {
    await tidy(env);
    const { results } = await q(env.DB, 'SELECT address FROM automations WHERE every > 0 AND ran + every * 60000 <= ? LIMIT 5', Date.now()).all();
    for (const { address } of results) { const task = runFor(env, address, null); if (context?.waitUntil) context.waitUntil(task); else await task; }
  },
  async fetch(request, env, context) {
    try {
      const url = new URL(request.url), u = url.pathname, method = request.method, db = env.DB;
      if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (!ready.has(db)) ready.set(db, db.batch(SCHEMA.map((s) => db.prepare(s))));
      await ready.get(db);
      let m;
      if (u === '/health') return json(200, { ok: true });
      if (u === '/o' || u.startsWith('/o/') || u.startsWith('/pair/')) return await relay(env, request, u);
      if (u === '/about-inbox' || (u === '/' && !env.APP_COMMIT)) return new Response(aboutPage(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
      if (u === '/about') return json(200, ABOUT);
      if (u === '/log') { await tidy(env); const { results } = await q(db, 'SELECT entry FROM log ORDER BY hour').all(); return json(200, { entries: results.map((r) => JSON.parse(r.entry)) }); }
      if ((m = u.match(/^\/in\/([a-f0-9]{32})$/))) return method === 'POST' ? await arrive(env, request, m[1], context) : fail(405, 'send with POST');
      if ((m = u.match(/^\/f\/([a-f0-9]{32})$/)) && method === 'GET') {
        const page = await take(db, `page:${m[1]}`);
        if (!page) return fail(404, 'this form is closed');
        return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PAGE_CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' } });
      }
      if ((m = u.match(/^\/k\/([a-f0-9]{32})$/))) return method === 'POST' ? await unlockFor(db, request, m[1]) : fail(405, 'send with POST');
      if (u === '/v1/inboxes' && method === 'POST') return await openInbox(db, request, env.OPERATOR_TOKEN || '');
      if ((m = u.match(/^\/v1\/inboxes\/([a-f0-9]{32})\/(.+)$/))) { await tidy(env); return await owner(env, request, m[1], m[2]); }
      if (env.APP_COMMIT && method === 'GET' && !u.startsWith('/v1/')) return await appFile(env, u);
      return fail(404, 'no route');
    } catch {
      return fail(500, 'could not do that');
    }
  },
};
