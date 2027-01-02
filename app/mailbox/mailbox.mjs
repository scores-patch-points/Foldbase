#!/usr/bin/env node
// PROVENANCE: copied from eodb-clone/facade/mailbox.mjs (sha256 f37639813d65d57453a81e84569932022e679b7298496b78e316dba092d15598) with seven changes, each marked CHANGE below (and, since, the options a helper node sets: CHANGE (13)):
//   (1) the token may come from the MAILBOX_TOKEN environment variable, so it need not appear in the process list; (2) --cors answers browser preflights and
//   adds CORS headers (the page is served from another origin); (3) an upload over the size cap is refused as soon as it passes the cap and the connection
//   is dropped, instead of reading it all; (4) --max-object makes that cap settable (tests); (5) /health reports the real object count; (6) it starts when launched through a symlinked path; (7) --open takes a put with no token for a price in work (relay-work.mjs), short of the part of the quota kept for the token's holders; (8) --winter BYTES is an open mailbox whose quota follows the computer's own room (commons-winter.mjs), BYTES at most; (9) nothing is listed to the public: without the token a sender sees only the box that its pass opens (keys/def-ground/box.mjs), as on a relay, and /health says no more than that the server is up; (10) a sender without the token is held to one space's room, files to half of it and to half of the whole (limits.mjs); (11) --big DIR keeps large files for the token's holders, in DIR, apart from everything else (bulk-store.mjs). Without it no large file is taken from anyone. (12) --guest-days N: what a stranger leaves is a small cache, shredded after N days; off unless given. (14) a token made from the token opens one space's room and nothing else (keys/def-ground/box.mjs spaceToken): that is what a link carries. (15) a sender may leave the mark of a release word with an object, and whoever shows the word has it shredded (keys/def-ground/box.mjs).
// mailbox.mjs: the dumb-pipe carrier — a mailbox server for sealed pharos segments (SYNC.md §4, SYNC-CLOUD.md).
// Contract: list / get / putNew over immutable named objects. Never overwrite. Hold ciphertext only.
// On top of the client's own sealing, objects are encrypted at rest under a carrier master key, and DELETE "shuffles
// the bits" (overwrites with random, fsync, unlink) before removal. Quota-bounded (default 1 TB).
//
//   (token) is the mailbox's own, or one space's: that one sees its own space only, and removes only if it is the maker's
//   PUT    /v1/objects/:name      putNew  (token)   body = the object's bytes (already sealed upstream); 409 if present
//   GET    /v1/objects/:name      get      (open*)  returns the plaintext of the stored object
//   GET    /v1/list?prefix=p      list     (open*)  { objects: [{ name, size }] } under the prefix
//   DELETE /v1/objects/:name      shred    (token)  overwrite-with-random, fsync, unlink
//   GET    /health                up or not; with the token, quota too
//   * a list always needs the token or a box's pass; on a mailbox that is not --open a read by exact name is open (sealed ciphertext), and --private gates it too
import http from 'node:http';
import { parseAllow, allows, clientAddress } from '../gate.mjs';
import * as Work from '../relay-work.mjs';
import { warranted, makeStarts } from '../relay-immune.mjs';
import { LANES, DEFAULTS as ROOM, mayPut, isFileObject, OTHERS_SHARE } from '../limits.mjs';
import { poolBook } from '../relay-pools.mjs';
import { POOL_HEADER, poolSent, PASS_HEADER, STORE_HEADER, KEEPER_ONLY, RELEASE_HEADER, WORD_HEADER, boxOf, releaseMark, spaceOfToken } from '../keys/def-ground/box.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { failed } from '../cli-start.mjs';

const MAX_OBJECT = 64 * 1024 * 1024;      // largest single object (hard cap, per request; --max-object overrides)
const NAME_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const HALF = '~';   // marks a write that is not finished: no name a client may use holds it
const IN_FLIGHT = 256 * 1024 * 1024, CLAIM_HALF = /~[0-9a-f]+$/;   // typed gap: the most held in memory for uploads under way

function validName(name) {
  if (!name || name.length > 512 || name.startsWith('.') || name.includes('..') || name.includes('//')) return false;
  return NAME_RE.test(name);
}
const constEq = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
};

// ---- encryption at rest ------------------------------------------------------------------------------------------------
function loadKey(opts, datadir) {
  if (opts.keyFile) return Buffer.from(fs.readFileSync(opts.keyFile, 'utf8').trim(), 'hex');
  if (process.env.MAILBOX_KEY) return Buffer.from(process.env.MAILBOX_KEY.trim(), 'hex');
  const f = path.join(datadir, 'master.key');
  if (fs.existsSync(f)) return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
  const k = crypto.randomBytes(32);
  fs.mkdirSync(datadir, { recursive: true });
  fs.writeFileSync(f, k.toString('hex'), { mode: 0o600 });
  return k;
}
function seal(key, name, plain, release = null) {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(Buffer.from(name));                                  // bind ciphertext to its name: it cannot be moved
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return JSON.stringify({ ...(release ? { r: release } : {}), v: 1, nonce: nonce.toString('hex'), ct: ct.toString('hex'), tag: c.getAuthTag().toString('hex') });
}
// CHANGE (15): the mark of the word that lets this object go is the first thing in its file, so that a wrong word costs one short read
function markOf(full) {
  const b = Buffer.alloc(72), fd = fs.openSync(full, 'r'); try { fs.readSync(fd, b, 0, 72, 0); } finally { fs.closeSync(fd); }
  const m = /^\{"r":"([0-9a-f]{64})"/.exec(b.toString('latin1')); return m ? m[1] : null;   // regex-ok: this file's own format
}
function open(key, name, blob) {
  const b = JSON.parse(blob);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(b.nonce, 'hex'));
  d.setAAD(Buffer.from(name));
  d.setAuthTag(Buffer.from(b.tag, 'hex'));
  return Buffer.concat([d.update(Buffer.from(b.ct, 'hex')), d.final()]);
}

// ---- storage walking ---------------------------------------------------------------------------------------------------
function walk(dir, rel = '', out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, p, out);
    else if (!e.name.includes(HALF)) out.push({ name: p, size: fs.statSync(full).size, full });
  }
  return out;
}
// shuffle the bits: overwrite the stored ciphertext with random bytes, sync, then remove (best-effort on SSD/COW, see note)
function shred(full) {
  const size = fs.statSync(full).size;
  const fd = fs.openSync(full, 'r+');
  const buf = crypto.randomBytes(1024 * 1024);
  let at = 0;
  while (at < size) { const n = Math.min(buf.length, size - at); fs.writeSync(fd, buf, 0, n, at); at += n; }
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.unlinkSync(full);
}

export async function serve(opts = {}) {
  const datadir = path.resolve(opts.datadir || './mailbox');
  const objectsDir = path.join(datadir, 'objects');
  fs.mkdirSync(objectsDir, { recursive: true });
  const key = loadKey(opts, datadir);
  const token = opts.token || process.env.MAILBOX_TOKEN || null;                     // CHANGE (1)
  const cors = !!opts.cors, maxObject = opts.maxObject || MAX_OBJECT;                 // CHANGE (2), (4)
  const CORS = cors ? { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': `Authorization, Content-Type, ${Work.WORK_HEADER}, ${PASS_HEADER}, ${STORE_HEADER}, ${RELEASE_HEADER}, ${WORD_HEADER}, ${POOL_HEADER}`, 'Access-Control-Max-Age': '600' } : {};
  const private_ = !!opts.private;
  const W = opts.open || opts.winter ? Work.settings(opts.work || {}) : null;   // CHANGE (7): a mailbox nobody owns
  const starts = makeStarts();
  // what an earlier run was writing when it stopped is not an object: cleared away
  for (const f of fs.readdirSync(objectsDir, { recursive: true })) if (CLAIM_HALF.test(String(f))) fs.rmSync(path.join(objectsDir, String(f)), { force: true });
  // CHANGE (13): for a helper node (helper/helper.mjs), each off unless asked. `cost(size)`: what a stored object counts against the quota. `fullStatus`: what a full store answers.
  // `inFlight`: the most held for uploads under way. `admit(req, res)`: false when it has answered itself. `onServer(server)`: the server, to set its own limits on.
  const cost = opts.cost || ((n) => n), fullStatus = opts.fullStatus || 413, inFlight = opts.inFlight || IN_FLIGHT;
  let used = walk(objectsDir).reduce((n, o) => n + cost(o.size), 0), flying = 0;
  const coming = new Map();   // box -> bytes being uploaded now, counted with what it holds
  // what each box holds, so that a box above the usual pays more (commons-member.mjs). The line is worked out again at most once a minute.
  const Member = W ? await import('../commons-member.mjs') : null, held = new Map(), heldObjects = new Map();   // CHANGE (10): how many objects each box holds, too
  if (W) for (const o of walk(path.join(objectsDir, 'box'))) { const b = o.name.split('/')[0]; held.set(b, (held.get(b) || 0) + o.size); heldObjects.set(b, (heldObjects.get(b) || 0) + 1); }
  // CHANGE (16): what one person may hold here, all their spaces together (relay-pools.mjs). Off unless given (`poolBytes`), and never for whoever holds the token: it is their own place. In stored bytes, which are twice what was sent
  const pools = W && opts.poolBytes ? poolBook(path.join(datadir, 'pools')) : null, poolUse = (pool) => pools.boxes(pool).reduce((n, b) => n + (held.get(b) || 0) + 2 * (coming.get(b) || 0), 0);
  let line = null, lineAt = 0;
  // CHANGE (12): strangers get a small cache for a short time, not a store. A box the owner has not vouched for is a guest's: it holds at most
  // `guestBox` bytes, all guests together at most `guestTotal`, and what is older than `guestDays` is shredded. All off unless given.
  const G = W && opts.guestDays ? { ms: opts.guestDays * 86_400_000, box: opts.guestBox || 50_000_000, total: opts.guestTotal || 2_000_000_000 } : null;
  const isGuest = (box) => !fs.existsSync(path.join(datadir, 'vouch', box));
  const guestBytes = () => [...held].reduce((n, [b, v]) => n + (isGuest(b) ? v : 0), 0) + [...coming].reduce((n, [b, v]) => n + (b && isGuest(b) ? v : 0), 0);
  const expire = () => {
    const root = path.join(objectsDir, 'box'); if (!fs.existsSync(root)) return;
    const before = (opts.now ? opts.now() : Date.now()) - G.ms;
    for (const box of fs.readdirSync(root)) {
      if (!isGuest(box)) continue;
      for (const o of walk(path.join(root, box))) {
        const full = path.join(root, box, o.name); let st; try { st = fs.statSync(full); } catch { continue; }
        if (st.mtimeMs > before) continue;
        used -= cost(st.size); held.set(box, Math.max(0, (held.get(box) || 0) - st.size)); heldObjects.set(box, Math.max(0, (heldObjects.get(box) || 0) - 1)); shred(full);
      }
      if (!held.get(box)) { held.delete(box); heldObjects.delete(box); }
    }
  };
  let sweeping = null;
  if (G) { expire(); sweeping = setInterval(expire, opts.guestEveryMs || 3_600_000); sweeping.unref?.(); }
  const usual = () => { if (Date.now() - lineAt >= (opts.lineMs ?? 60_000)) { line = Member.lineOf([...held.values()]); lineAt = Date.now(); } return line; };
  const Back = W ? (await import('../commons-reciprocity.mjs')).reciprocity({ datadir, usual, ...(opts.send ? { send: opts.send } : {}), ...(opts.roundMs ? { everyMs: opts.roundMs } : {}) }) : null;
  const vouches = path.join(datadir, 'vouch');   // the boxes this store's owner says it is theirs for
  // CHANGE (8): loaded only when asked for, so that a mailbox installed on its own still starts
  const store = opts.winter ? (await import('../commons-winter.mjs')).winter({ datadir, ceiling: opts.winter, held: () => used, ...(opts.everyMs ? { everyMs: opts.everyMs } : {}), ...(opts.statfs ? { statfs: opts.statfs } : {}) }) : null;
  const Big = opts.big ? (await import('../bulk-store.mjs')).bigCalls({ dir: opts.big, ...(opts.keepFree === undefined ? {} : { keepFree: opts.keepFree }), ...(opts.statfs ? { statfs: opts.statfs } : {}) }) : null;   // CHANGE (11)
  const quotaNow = () => (store ? store.quota() : opts.quota || 1_000_000_000_000);   // 1 TB

  const send = (res, code, obj, ct = 'application/json') => { const b = Buffer.isBuffer(obj) ? obj : Buffer.from(JSON.stringify(obj)); res.writeHead(code, { 'Content-Type': ct, 'Content-Length': b.length, 'Cache-Control': 'no-store', ...CORS }); res.end(b); };
  const fail = (res, code, message) => send(res, code, { error: { code, message } });
  const authed = (req) => !!token && constEq(req.headers.authorization, `Bearer ${token}`);

  const gate = parseAllow(opts.allowFrom || process.env.MAILBOX_ALLOW_FROM || '');   // only these addresses (your VPN's range): anything else is refused before it is looked at
  const server = http.createServer(async (req, res) => {
    try {
      if (!allows(gate, clientAddress(req, { trustProxy: !!opts.trustProxy }))) { res.writeHead(403, cors ? CORS : {}); return res.end('This mailbox answers only on its own network.'); }
      const space = await spaceOfToken(String(req.headers.authorization || '').replace(/^Bearer /, ''), token);   // CHANGE (14)
      if (opts.admit && !opts.admit(req, res, !!space)) return;   // CHANGE (10)
      if (cors && req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }   // CHANGE (2): the browser's preflight
      const u = (req.url || '').split('?')[0];
      const q = new URL(req.url || '/', 'http://x').searchParams;
      const m = u.match(/^\/v1\/objects\/(.+)$/);
      const name = m ? m[1] : null;

      const quota = quotaNow();
      const mine = authed(req);
      if (u === '/health' && !mine) return send(res, 200, { ok: true });
      if (u === '/health') return send(res, 200, { ok: true, ...(store ? { winter: store.state().state } : {}), quota, used, free: Math.max(0, quota - used), objects: walk(objectsDir).length, keyFile: path.join(datadir, 'master.key') });
      if (u === '/') return send(res, 200, { routes: ['PUT /v1/objects/:name', 'GET /v1/objects/:name', 'GET /v1/list?prefix=', 'DELETE /v1/objects/:name', 'GET /health'], ...(W ? { release: 1 } : {}) });

      const v = u.match(/^\/v1\/vouch\/([0-9a-f]{64})$/);   // regex-ok: a box id
      if (v) {
        const at = path.join(vouches, v[1]);
        if (req.method === 'GET') return fs.existsSync(at) ? send(res, 200, { vouched: true }) : fail(res, 404, 'not vouched for');
        if (req.method === 'PUT') { req.resume(); if (!mine) return fail(res, 401, 'token required'); fs.mkdirSync(vouches, { recursive: true }); fs.writeFileSync(at, ''); return send(res, 201, { vouched: true }); }
        return fail(res, 405, 'method not allowed');
      }

      if (u === '/v1/big' || u.startsWith('/v1/big/')) {   // CHANGE (11)
        if (!mine || !Big) { req.resume(); return mine ? fail(res, 404, 'this place does not keep large files') : fail(res, 401, 'token required'); }
        return await Big(req, res, u, { send, fail });
      }

      if (u === '/v1/pool') {   // CHANGE (16): told to whoever proves the pool, and to nobody else
        const box = pools && req.method === 'GET' ? await boxOf(req.headers[PASS_HEADER]) : null, pool = box && poolSent(req.headers[POOL_HEADER], box);
        return !pools ? fail(res, 404, 'nobody is counted here') : pool ? send(res, 200, { used: poolUse(pool) / 2, most: opts.poolBytes, files: Math.floor(opts.poolBytes * LANES.fileShare) }) : fail(res, 401, 'pass and pool required');
      }
      if (u === '/v1/list') {
        const box = mine || space || !W ? null : await boxOf(req.headers[PASS_HEADER]);   // CHANGE (9)
        if (!mine && !space && !box) return fail(res, 401, 'token or pass required');
        const prefix = q.get('prefix') || '';
        const objs = walk(space ? path.join(objectsDir, 'space', space.id) : box ? path.join(objectsDir, 'box', box) : objectsDir).filter((o) => o.name.startsWith(prefix) && (space || box || !/^(box|space)\//.test(o.name))).map((o) => ({ name: o.name, size: o.size }));
        return send(res, 200, { objects: objs });
      }

      if (name !== null) {
        if (!validName(name)) return fail(res, 400, 'bad object name');
        if (/^(box|space)(\/|$)/.test(name)) return fail(res, 400, 'bad object name');
        const box = mine || space || !W ? null : await boxOf(req.headers[PASS_HEADER]);   // CHANGE (9): a sender with a pass is inside its own box and nowhere else
        if (W && !mine && !space && !box) { req.resume(); return fail(res, 401, 'token or pass required'); }
        const kept = space ? `space/${space.id}/${name}` : box ? `box/${box}/${name}` : name, full = path.join(objectsDir, kept);

        if (req.method === 'GET') {
          if (private_ && !mine && !space) return fail(res, 401, 'token required');
          if (!fs.existsSync(full)) return fail(res, 404, 'no such object');
          let plain;
          try { plain = open(key, kept, fs.readFileSync(full, 'utf8')); } catch { return fail(res, 500, 'object failed to decrypt (wrong key or tampered)'); }
          return send(res, 200, plain, 'application/octet-stream');
        }

        if (req.method === 'PUT') {
          const owner = mine || !!space, room = space && space.may !== 'keep' ? quota * OTHERS_SHARE : quota;   // the last of the room is for the makers
          if (!owner && !W) return fail(res, 401, 'token required');
          if (fs.existsSync(full)) return fail(res, 409, 'object already exists (immutable: never overwrite)');
          if (store && used >= quota) { req.resume(); return fail(res, 507, 'no room to take more just now'); }
          let declared = null, pool = null;
          if (!owner) {   // CHANGE (7): no token: the put is paid for, by its size and by how full the mailbox is, and cannot take the reserve
            declared = Number(req.headers['content-length']);
            const no = (code, message) => { req.resume(); fail(res, code, message); };
            if (!Number.isSafeInteger(declared) || declared < 0) return no(411, 'length required');
            if (declared > maxObject) return no(413, `object over ${maxObject} bytes`);
            // CHANGE (10): what one space may hold here. A stored object is written in hex, so it takes twice its size, and is counted so
            pool = pools && (pools.of(box) || poolSent(req.headers[POOL_HEADER], box));
            const full_ = mayPut({ ...ROOM, ...(opts.limits || {}), boxBytes: ROOM.boxBytes * 2, totalBytes: quota, poolBytes: pools ? opts.poolBytes * 2 : 0 }, { size: declared * 2, use: { bytes: (held.get(box) || 0) + 2 * (coming.get(box) || 0), objects: heldObjects.get(box) || 0 }, isNew: false, boxes: 0, total: used, file: isFileObject(name), pool: pool ? poolUse(pool) + (pools.of(box) === pool ? 0 : held.get(box) || 0) : null });
            if (full_) return no(full_.status, full_.why);
            const L = { totalBytes: quota, boxes: 0 }, source = clientAddress(req, { trustProxy: !!opts.trustProxy }), isNew = !held.has(box);
            const bits = warranted(W, { box, lately: starts.lately(source), fill: quota ? used / quota : 1 }) ? Work.askFor(Math.max(1, Work.price(W, L, { size: declared, isNew: !held.has(box), used: W.freeBytes, total: used })) + Member.extraBits(usual(), (held.get(box) || 0) + (coming.get(box) || 0) + declared - Back.given(box))) : 0;
            if (bits && !Work.paysFor(req.headers[Work.WORK_HEADER], { box, name, size: declared, bits, now: Date.now() })) { req.resume(); return send(res, 428, Buffer.from(Work.ask(bits, Date.now()))); }
            if (Work.room(W, L, { size: declared, total: used, paid: bits > 0 })) return no(413, 'quota exceeded');
            if (isNew) starts.started(source);
          }
          if (pool) pools.set(box, pool);
          if (G && !owner && box && isGuest(box)) {
            const mine_ = (held.get(box) || 0) + (coming.get(box) || 0);
            if (mine_ + declared > G.box || guestBytes() + declared > G.total) { req.resume(); return fail(res, 507, 'no room to take more just now'); }
          }
          const taking = declared ?? Math.min(maxObject, Number(req.headers['content-length']) || maxObject);
          if (flying + taking > inFlight) { req.resume(); return fail(res, 503, 'busy: try again'); }
          flying += taking; if (box) coming.set(box, (coming.get(box) || 0) + taking);
          res.on('close', () => { flying -= taking; if (box) coming.set(box, coming.get(box) - taking); if (box && !coming.get(box)) coming.delete(box); });
          const chunks = []; let size = 0, over = false;
          req.on('data', (c) => {
            if (over) return; size += c.length;
            if (size > maxObject) { over = true; chunks.length = 0; fail(res, 413, `object over ${maxObject} bytes`); res.on('finish', () => req.destroy()); return; }   // CHANGE (3): stop reading
            chunks.push(c);
          });
          req.on('end', () => {
            try {
              if (over) return;
              const plain = Buffer.concat(chunks);
              if (declared !== null && plain.length !== declared) return fail(res, 400, 'that is not the size it was said to be');
              const mark = box && req.headers[RELEASE_HEADER], blob = seal(key, kept, plain, /^[0-9a-f]{64}$/.test(mark || '') ? mark : null);   // regex-ok: mark format
              if (used + cost(blob.length) > room) return fail(res, fullStatus, 'quota exceeded');
              fs.mkdirSync(path.dirname(full), { recursive: true });
              // written whole under another name, then given its own: a crash or a full disk leaves no broken object behind
              const half = `${full}${HALF}${crypto.randomBytes(6).toString('hex')}`;
              try {
                const fd = fs.openSync(half, 'wx'); try { fs.writeFileSync(fd, blob); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
                try { fs.linkSync(half, full); } catch (e) { if (e.code === 'EEXIST') return fail(res, 409, 'object already exists (immutable: never overwrite)'); throw e; }
              } finally { fs.rmSync(half, { force: true }); }
              used += cost(blob.length);
              if (box) { held.set(box, (held.get(box) || 0) + blob.length); heldObjects.set(box, (heldObjects.get(box) || 0) + 1); }
              if (box && req.headers[STORE_HEADER]) Back.claim(box, req.headers[STORE_HEADER]);   // only once something paid for has been kept
              send(res, 201, { name, size: plain.length, stored: blob.length });
            } catch (e) { fail(res, 500, String(e.message || e)); }
          });
          req.on('error', (e) => fail(res, 500, String(e.message || e)));
          return;
        }

        if (req.method === 'DELETE') {
          if (box && req.headers[WORD_HEADER]) {   // CHANGE (15): a sender's own object, let go by whoever holds its word
            const mark = await releaseMark(req.headers[WORD_HEADER]);
            if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return fail(res, 404, 'no such object');
            if (!mark || !constEq(markOf(full), mark)) return fail(res, 403, 'that word does not let this object go');
            const size = fs.statSync(full).size;
            shred(full); used -= cost(size); held.set(box, Math.max(0, (held.get(box) || 0) - size)); heldObjects.set(box, Math.max(0, (heldObjects.get(box) || 0) - 1));
            if (!held.get(box)) { held.delete(box); heldObjects.delete(box); }
            return send(res, 200, { name, shredded: true });
          }
          if (!mine && !space) return fail(res, 401, 'token required');
          if (space && space.may !== 'keep') return fail(res, 403, KEEPER_ONLY);
          if (!fs.existsSync(full)) return fail(res, 404, 'no such object');
          used -= cost(fs.statSync(full).size);
          shred(full);
          return send(res, 200, { name, shredded: true });
        }
        return fail(res, 405, `no route ${req.method} ${u}`);
      }
      return fail(res, 404, 'no route');
    } catch (e) { fail(res, 500, String(e.message || e)); }
  });
  opts.onServer?.(server);   // CHANGE (13)
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port || 0, opts.host || '127.0.0.1', () => resolve({ port: server.address().port, close: () => new Promise((r) => { clearInterval(sweeping); store?.stop(); Back?.stop(); server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); }) }));
  });
}

async function main(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); const nxt = argv[i + 1]; if (nxt === undefined || nxt.startsWith('--')) flags[k] = true; else { flags[k] = nxt; i++; } continue; }
  }
  if (flags.help || argv.includes('-h')) { console.log('usage: node mailbox.mjs --datadir /mnt/mailbox [--token T] [--open] [--quota BYTES] [--pool BYTES] [--winter BYTES] [--big DIR] [--guest-days N [--guest-box BYTES] [--guest-total BYTES]] [--key-file F | MAILBOX_KEY=hex] [--port N] [--private] [--cors] [--max-object BYTES]  (token may also come from MAILBOX_TOKEN)\n  default quota 1 TB; reads are open (sealed ciphertext) unless --private; --open takes puts with no token for a price in work; --winter is an open mailbox that takes pieces while this computer has room, BYTES at most; --big keeps large files for whoever has the token, in DIR, as much as the disk holds; --guest-days shreds what strangers left after N days, and --guest-box and --guest-total cap one and all of them.'); return; }
  const s = await serve({ datadir: flags.datadir, token: flags.token, guestDays: Number(flags['guest-days']) || 0, guestBox: Number(flags['guest-box']) || 0, guestTotal: Number(flags['guest-total']) || 0, open: !!flags.open, poolBytes: Number(flags.pool) || 0, winter: flags.winter ? Number(flags.winter) : undefined, big: typeof flags.big === 'string' ? path.resolve(flags.big) : undefined, quota: flags.quota ? Number(flags.quota) : undefined, keyFile: flags['key-file'], private: !!flags.private, cors: !!flags.cors || !!flags.winter, allowFrom: typeof flags['allow-from'] === 'string' ? flags['allow-from'] : undefined, trustProxy: !!flags['trust-proxy'], maxObject: flags['max-object'] ? Number(flags['max-object']) : undefined, port: flags.port ? Number(flags.port) : 0 });
  process.stdout.write(JSON.stringify({ listening: `127.0.0.1:${s.port}`, datadir: flags.datadir || './mailbox', note: 'expose through nginx or Caddy; this server binds loopback' }) + '\n');
  const stop = async () => { await s.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  await new Promise(() => {});
}
// CHANGE (6): compare REAL paths. Started through a symlink (a symlinked /opt, macOS /var, a linked install folder) the original comparison was false and the process exited without a word.
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) main(process.argv.slice(2)).catch(failed('mailbox'));
