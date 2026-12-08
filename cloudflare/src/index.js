// The eodb relay as a Cloudflare Worker, backed by D1 (strongly consistent SQLite).
// It speaks the same three calls as the local relay: list / get / create-only put.
// Everything it stores is sealed bytes (AES-GCM) from the client; it never reads them.
// Each space has its own box, opened by a pass (app/box.mjs): without one nothing can be listed, read or put, apart from a shared file by its exact
// name and a one-time pairing drop. With the secret RELAY_KEY set, only a request carrying it can start a NEW box; without it anyone may start their own.
import { PASS_HEADER, KEY_HEADER, boxOf, isFileName, isOwner, NO_PASS, OWNER_ONLY } from '../../app/box.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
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
];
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/health') return new Response('ok', { headers: CORS });
    // says what it is, so the app can list its Cloudflare instances by name even on a custom domain; nothing about any space
    if (url.pathname === '/about') return new Response(JSON.stringify({ relay: 'foldbase', runs: 'cloudflare-worker' }), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

    // one-time pairing drop: a few hundred sealed bytes that can be collected once, within ten minutes. Never listed.
    const p = /^\/pair\/([0-9a-f]{32})$/.exec(url.pathname);   // regex-ok: id format
    if (p) {
      const now = Date.now();
      await env.DB.prepare('DELETE FROM pairs WHERE expires < ?').bind(now).run();
      if (request.method === 'PUT') {
        if (!await mayStart(env, request, await boxOf(request.headers.get(PASS_HEADER)))) return new Response(OWNER_ONLY, { status: 403, headers: CORS });
        const body = await request.arrayBuffer();
        if (body.byteLength > PAIR_MAX) return new Response('too large', { status: 413, headers: CORS });
        const r = await env.DB.prepare('INSERT OR IGNORE INTO pairs (id, value, expires) VALUES (?, ?, ?)').bind(p[1], body, now + PAIR_MS).run();
        return r.meta.changes ? new Response('created', { status: 201, headers: CORS }) : new Response('taken', { status: 409, headers: CORS });
      }
      if (request.method === 'GET') {   // delete and return in one statement, so two collectors cannot both get it
        const row = await env.DB.prepare('DELETE FROM pairs WHERE id = ? RETURNING value').bind(p[1]).first();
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
        if (request.method !== 'GET') return say(405, 'method not allowed');
        if (!box) return say(401, NO_PASS);
        const { results } = await env.DB.prepare('SELECT name FROM boxed WHERE box = ? ORDER BY name').bind(box).all();
        return new Response(JSON.stringify(results.map((r) => r.name)), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }

      let name; try { name = decodeURIComponent(object[1]); } catch { return say(400, 'bad name'); }
      if (request.method === 'GET') {
        if (!box && !isFileName(name)) return say(401, NO_PASS);
        const row = box
          ? await env.DB.prepare('SELECT value FROM boxed WHERE box = ? AND name = ?').bind(box, name).first()
          // a file link: the first thing ever put under that name, so a later put under it cannot take its place
          : await env.DB.prepare('SELECT value FROM objects WHERE name = ?').bind(name).first()
            || await env.DB.prepare('SELECT value FROM boxed WHERE name = ? ORDER BY rowid LIMIT 1').bind(name).first();
        return !row || row.value == null ? say(404, 'no such object') : bytes(row.value);
      }
      // the only thing that is ever removed is a content key (a key/ object), by whoever holds the space's pass
      if (request.method === 'DELETE' && name.startsWith('key/')) {
        if (!box) return say(401, NO_PASS);
        await env.DB.prepare('DELETE FROM boxed WHERE box = ? AND name = ?').bind(box, name).run();
        return say(200, 'gone');
      }
      if (request.method === 'PUT') {
        if (!box) return say(401, NO_PASS);
        if (!await mayStart(env, request, box)) return say(403, OWNER_ONLY);
        const body = await request.arrayBuffer();
        if (body.byteLength > MAX) return say(413, 'too large');
        const row = await env.DB.prepare('SELECT value FROM boxed WHERE box = ? AND name = ?').bind(box, name).first();
        if (row && row.value != null) return bytesEqual(row.value, body) ? say(200, 'same') : say(409, 'exists with different bytes');
        await env.DB.prepare('INSERT INTO boxed (box, name, value) VALUES (?, ?, ?)').bind(box, name, body).run();
        return say(201, 'created');
      }
      return say(405, 'method not allowed');
    }

    return new Response('not found', { status: 404, headers: CORS });
  },
};
