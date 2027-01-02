// relay.mjs: a blind object store for a space's encrypted segments. It speaks three calls (list, get, create-only put), keeps bytes in memory (and in a folder, when it has one), and has no idea
// what they are: clients seal everything before it arrives. Each space has its own box here, opened by a pass (box.mjs): without one nothing can be listed,
// read or put, apart from a shared file by its exact name and a one-time pairing drop. Without EODB_DIR nothing persists. CORS is open so any page
// may use it. Any server that offers the same calls can take its place; the share link carries the address, not this code.
//   node app/relay.mjs [port] [host]            EODB_RELAY_KEY=<secret> to take new spaces only from whoever holds it
//   EODB_DIR=<folder> keeps what it holds there too, so that a restart loses nothing (relay-disk.mjs)
//   limits (limits.mjs): EODB_BOX_MB, EODB_MAX_BOXES, EODB_RELAY_MB, EODB_BOX_OBJECTS, EODB_MAX_PAIRS, EODB_IDLE_DAYS; 0 turns one off
// Pairing drops (relay-pairs.mjs): EODB_PAIRS_PER_SOURCE. Who may remove from a box is remembered on disk (relay-claims.mjs): EODB_CLAIMS_FILE, 0 for none.
// With no owner key, starting a box and filling one past its allowance cost the sender some work (relay-work.mjs), so that one flooder cannot fill the relay for everyone. EODB_WORK=0 turns that off.
import http from 'node:http';
import os from 'node:os';
import { PASS_HEADER, KEY_HEADER, KEEPER_PUB_HEADER, KEEPER_SIG_HEADER, POOL_HEADER, poolSent, boxOf, isFileName, isOwner, claimSent, noRemoving, NO_PASS, OWNER_ONLY } from './keys/def-ground/box.mjs';
import { pull as pullFetch } from './pull.mjs';
import { parseAllow, allows, clientAddress } from './gate.mjs';
import { DAY, MB, LANES, DEFAULTS, limits as limitsOf, fromVars, mayPut, expired, isFileObject } from './limits.mjs';
import * as Work from './relay-work.mjs';
import { poolBook } from './relay-pools.mjs';
import { warranted, makeStarts } from './relay-immune.mjs';
import { pairShelf, sourceOf } from './relay-pairs.mjs';
import { claimBook, claimsFileFrom } from './relay-claims.mjs';
import { relayDisk } from './relay-disk.mjs';
import { makeCarryStore, carryAnswer, RECORD, POST_MOST } from './carry-store.mjs';
import { sha256 } from './vendor/pharos/core.mjs';
import { pushHub } from './relay-push.mjs';
import { isMain, helped, failed } from './cli-start.mjs';

const PAIR_MAX = 4096, PAIR_MS = 10 * 60 * 1000;
// each NEW_STEP boxes one source started in a day add a bit to the price of its next one: a household never notices, a flood soon cannot pay (typed gap: hand-set)
const NEW_STEP = 10;

const READ_PAST = 1024 * 1024;   // typed gap: how much past the limit is read before hanging up (the carrier's figure, carrier/carrier.mjs)

/**
 * the relay calls over memory, shared with serve.mjs. handle(req, res, url, send) is false when the address is not one of them.
 * `limits` are limits.mjs's: unset, a quarter of this machine's memory is the most it holds and a box nobody touches for 90 days goes (typed gap: our guesses). `now` is the clock, for tests.
 */
export function relayCalls({ maxBytes = 8 * 1024 * 1024, ownerKey = '', pullOptions = {}, limits: given = {}, now = Date.now, work = null, carry = false, pairWork = true, pairsPerSource, trustProxy = false, claimsFile = '', pull = true, onlyBoxes = null, dir = '' } = {}) {
  const disk = dir ? relayDisk(dir) : null, bytesOf = (v) => (disk ? disk.read(v) : v);   // with a folder, memory holds only where each object lies
  const carried = carry ? makeCarryStore({ now }) : null;   // the common carry (carry-store.mjs): for anyone, so only when the relay is told to (EODB_CARRY=1)
  const L = limitsOf(given, { ...DEFAULTS, totalBytes: Math.floor(os.totalmem() / 4), idleMs: 90 * DAY });   // typed gap: hand-set. What one PERSON may hold (poolBytes) is off: it is for a place that gives room to others (deploy/relay/relay.service sets 300 MB on ours). A relay of somebody's own has no such limit
  const W = work && !ownerKey ? Work.settings(work) : null;   // a relay whose owner says who may start a box asks nobody for work
  const boxes = new Map();   // box -> Map(name -> bytes)
  const starts = makeStarts(now);   // who started boxes lately, in memory only: what the immune response reads
  const use = new Map();     // box -> { bytes, last }: what it holds and when it was last touched
  const files = new Map();   // file object name -> the first bytes put under it, for a reader who has only a file link
  const hidden = new Map();  // box -> the file objects an erase left there for their links: not listed, not read with a pass
  const fileBox = new Map(); // file object name -> the box that put it, so a box that goes takes its file links with it
  const pins = claimBook(claimsFile);   // box -> the public half of the claim that first named a keeper for it (box.mjs): from then on nothing of the box is removed without a matching signature. With a `claimsFile` it outlives a restart (relay-claims.mjs)
  const pools = poolBook(claimsFile ? `${claimsFile}.pools` : '');   // box -> the person's pool it is counted in (relay-pools.mjs)
  const poolUse = (pool) => pools.boxes(pool).reduce((n, b) => n + (use.get(b)?.bytes || 0), 0);
  const pairs = pairShelf({ limit: L.pairs, perSource: pairsPerSource, work: pairWork && !ownerKey, now });   // one-time pairing drops: collected once, within ten minutes, never listed (relay-pairs.mjs)
  const push = pushHub();   // devices holding a socket open to be told "something new" (relay-push.mjs)
  let total = 0, swept = 0;  // bytes held by every box
  const touch = (box) => { const u = use.get(box); if (u) { u.last = now(); disk?.touch(box, u.last); } };
  const forget = (box) => {
    const m = boxes.get(box); if (!m) return;
    for (const n of m.keys()) if (fileBox.get(n) === box) { files.delete(n); fileBox.delete(n); }
    total -= use.get(box)?.bytes || 0; boxes.delete(box); use.delete(box); hidden.delete(box); disk?.drop(box);
  };
  for (const k of disk?.load() || []) {
    let bytes = 0; for (const [n, v] of k.objects) { bytes += v.length; if (isFileName(n) && !files.has(n)) { files.set(n, v); fileBox.set(n, k.box); } }
    boxes.set(k.box, k.objects); use.set(k.box, { bytes, last: k.last }); if (k.hidden.size) hidden.set(k.box, k.hidden); total += bytes;
  }
  /** let go of boxes nobody has touched for longer than this relay keeps one (at most once a minute unless `force`) */
  const sweep = (force) => { const t = now(); if (!force && t - swept < 60_000) return; swept = t; for (const [box, u] of [...use]) if (expired(L, u.last, t)) forget(box); };
  const read = (req, max, send, then) => {
    const chunks = []; let n = 0, dead = false;
    // what is past the limit is read and dropped, up to READ_PAST more, so that the sender hears the refusal: hanging up at once can lose it, and a sender that hears nothing cannot know to send less
    req.on('data', (c) => { n += c.length; if (n > max + READ_PAST) return req.destroy(); if (dead) return; if (n > max) { dead = true; chunks.length = 0; send(413, 'too large'); } else chunks.push(c); });
    req.on('end', () => { if (!dead) then(Buffer.concat(chunks)); });
  };
  async function answer(req, res, drop, name, send, keepFiles = false, asked = '') {
    const box = await boxOf(req.headers[PASS_HEADER]), owner = await isOwner(req.headers[KEY_HEADER], ownerKey);
    const refuse = (code, why) => { req.resume(); send(code, why); };
    sweep(false);
    if (box) touch(box);
    const mayStart = () => (onlyBoxes ? onlyBoxes.has(box) : !ownerKey || owner || boxes.has(box));   // `onlyBoxes`: a set of the only boxes taken here (reach.mjs), so that no key that starts one ever travels
    res.setHeader('cache-control', 'no-store');
    if (drop) {
      pairs.sweep();
      if (req.method === 'GET') { const v = pairs.take(drop); return v ? send(200, v.body, 'application/octet-stream') : send(404, 'gone'); }
      if (req.method !== 'PUT') return refuse(405, 'method not allowed');
      if (!mayStart()) return refuse(403, OWNER_ONLY);
      // decided before any of it is read, from what the sender says it will send
      const said = Number(req.headers['content-length']), bits = pairs.price();
      if (bits && !Work.paysFor(req.headers[Work.WORK_HEADER], { box: 'pair', name: drop, size: said, bits, now: now() })) return refuse(428, Work.ask(bits, now()));
      return read(req, PAIR_MAX, send, (body) => {
        if (bits && body.length !== said) return send(400, 'that is not the size it was said to be');
        if (pairs.has(drop)) return send(409, 'taken');
        pairs.put(drop, body, { source: sourceOf(req, { trustProxy }), bits, until: now() + PAIR_MS }); send(201, 'created');
      });
    }
    if (name === null) {
      // the device that made the space can have the relay forget it: with that box's keeper it erases the box and the file links made from it (box.mjs). A device that is still using this relay
      // puts its copy back on its next sync, so erasing is for leaving it (the engine's removeRoute does both). The relay can only be asked: it cannot prove it forgot, and what it held was sealed.
      if (req.method === 'DELETE') {
        if (!box) return refuse(401, NO_PASS);
        // the claim is asked even of an empty box (after a restart every box is one), and it outlives the erase: the box stays its maker's
        const no = noRemoving(pins.get(box), claimSent(req.headers[KEEPER_PUB_HEADER], req.headers[KEEPER_SIG_HEADER], box)); if (no) return refuse(no.status, no.why);
        if (keepFiles) {   // everything goes but the file objects, which stay readable by their exact names (a file link) and no other way; they still count against the box
          const m = boxes.get(box), keep = new Set([...(m?.keys() || [])].filter(isFileName));
          for (const [n, v] of m || []) if (!keep.has(n)) { m.delete(n); use.get(box).bytes -= v.length; total -= v.length; }
          if (keep.size) { hidden.set(box, keep); disk?.rewrite(box, m, keep); } else forget(box);
          return send(200, 'erased');
        }
        forget(box); return send(200, 'erased');
      }
      if (req.method !== 'GET') return refuse(405, 'method not allowed');
      if (asked === 'pool') {   // what a person has used, told to whoever proves the pool, and to nobody else
        const pool = box && poolSent(req.headers[POOL_HEADER], box); return pool ? send(200, JSON.stringify({ used: poolUse(pool), most: L.poolBytes, files: Math.floor(L.poolBytes * LANES.fileShare) }), 'application/json') : refuse(401, NO_PASS);
      }
      return box ? send(200, JSON.stringify([...(boxes.get(box)?.keys() || [])].filter((n) => !hidden.get(box)?.has(n))), 'application/json') : refuse(401, NO_PASS);
    }
    if (req.method === 'GET') {
      if (!box && !isFileName(name)) return refuse(401, NO_PASS);
      const b = box ? (hidden.get(box)?.has(name) ? undefined : boxes.get(box)?.get(name)) : files.get(name);
      return b ? send(200, bytesOf(b), 'application/octet-stream') : send(404, 'no such object');
    }
    // besides a whole box, the only thing that is ever removed is a content key (a key/ object), with the same keeper: everything else stays as it was put
    if (req.method === 'DELETE' && name.startsWith('key/')) {
      if (!box) return refuse(401, NO_PASS);
      if (boxes.has(box)) { const no = noRemoving(pins.get(box), claimSent(req.headers[KEEPER_PUB_HEADER], req.headers[KEEPER_SIG_HEADER], box)); if (no) return refuse(no.status, no.why); }
      const gone = boxes.get(box)?.get(name);
      if (gone) { boxes.get(box).delete(name); use.get(box).bytes -= gone.length; total -= gone.length; disk?.rewrite(box, boxes.get(box), hidden.get(box)); push.notify(box); }
      return send(200, 'gone');
    }
    if (req.method !== 'PUT') return refuse(405, 'method not allowed');
    if (!box) return refuse(401, NO_PASS);
    if (!mayStart()) return refuse(403, OWNER_ONLY);
    let size = null;
    if (W) {   // decided from what the sender says it will send, before any of it is read
      size = Number(req.headers['content-length']);
      if (!Number.isSafeInteger(size) || size < 0) return refuse(411, 'this relay needs to be told how large a put is');
      if (size > maxBytes) return refuse(413, 'too large');
      if (!boxes.get(box)?.has(name)) {
        const isNew = !boxes.has(box); if (isNew) sweep(true);
        const known = sourceOf(req, { trustProxy }), source = known || clientAddress(req, { trustProxy }), lately = starts.lately(source), wanted = warranted(W, { box, lately, fill: Work.fillOf(L, { total, boxes: boxes.size }) });
        const bits = wanted ? Work.askFor(Work.price(W, L, { size, isNew, used: use.get(box)?.bytes || 0, total, boxes: boxes.size }) + (isNew && known ? Math.floor(lately / NEW_STEP) : 0)) : 0;
        if (bits && !Work.paysFor(req.headers[Work.WORK_HEADER], { box, name, size, bits, now: now() })) return refuse(428, Work.ask(bits, now()));
        const full = Work.room(W, L, { size, total, paid: bits > 0 }); if (full) return refuse(full.status, full.why);
        if (isNew) starts.started(source);
      }
    }
    read(req, maxBytes, send, (body) => {
      if (size !== null && body.length !== size) return send(400, 'that is not the size it was said to be');
      const have = boxes.get(box)?.get(name);
      if (have && hidden.get(box)?.delete(name)) disk?.rewrite(box, boxes.get(box), hidden.get(box));   // put again by a holder of the pass: listed again
      if (have) return Buffer.compare(bytesOf(have), body) === 0 ? send(200, 'same') : send(409, 'exists with different bytes');   // the same object again is no put: never refused for room
      const isNew = !boxes.has(box);
      if (isNew) sweep(true);   // make room before saying no
      const pub = claimSent(req.headers[KEEPER_PUB_HEADER], req.headers[KEEPER_SIG_HEADER], box);
      // a box joins the pool it is first put into from, and after that only its keeper moves it: nobody else can have it counted as theirs, or take it out of a person's count
      const said = poolSent(req.headers[POOL_HEADER], box), keeps = !pins.has(box) || pins.get(box) === pub, pool = said && (keeps || !pools.of(box)) ? said : pools.of(box);
      const no = mayPut(L, { size: body.length, use: { bytes: use.get(box)?.bytes || 0, objects: boxes.get(box)?.size || 0 }, isNew, boxes: boxes.size, total, file: isFileObject(name), others: pins.has(box) && pins.get(box) !== pub, pool: pool ? poolUse(pool) + (pools.of(box) === pool ? 0 : use.get(box)?.bytes || 0) : null });
      if (no) return send(no.status, no.why);
      let kept = body; try { if (disk) kept = disk.put(box, name, body); } catch (e) { console.warn(`could not be kept on disk: ${e.message}`); return send(507, 'this relay has no room'); }   // before anything says it is kept
      if (pub && !pins.has(box)) pins.set(box, pub);
      if (pool) pools.set(box, pool);
      const mine = boxes.get(box) || new Map(); mine.set(name, kept); boxes.set(box, mine);
      use.set(box, { bytes: (use.get(box)?.bytes || 0) + body.length, last: now() }); total += body.length;
      if (isFileName(name) && !files.has(name)) { files.set(name, kept); fileBox.set(name, box); }
      send(201, 'created');
      push.notify(box);
    });
  }
  return {
    boxes, files, limits: L, push, sweep: () => sweep(true), get total() { return total; },
    /** everything held, by name, whichever box it is in: for tests that check what a relay can see */
    get store() { const all = new Map(); for (const b of boxes.values()) for (const [n, v] of b) if (!all.has(n)) all.set(n, bytesOf(v)); return all; },
    /** everything held, to give to the next run of this server, and taking it over (serve.mjs): the objects are sealed; the claims are on disk already (relay-claims.mjs) */
    held: () => (disk ? { boxes: new Map(), use: new Map(), hidden: new Map(), fileBox: new Map(), pairs: pairs.all() } : total || pairs.size ? { boxes, use, hidden, fileBox, pairs: pairs.all() } : null),
    hold(was) {
      for (const [box, m] of was.boxes) { const mine = new Map([...m].map(([n, v]) => [n, Buffer.from(v)])); boxes.set(box, mine); use.set(box, was.use.get(box)); total += was.use.get(box).bytes; if (was.hidden.has(box)) hidden.set(box, was.hidden.get(box)); }
      for (const [n, box] of was.fileBox) if (boxes.get(box)?.has(n)) { files.set(n, boxes.get(box).get(n)); fileBox.set(n, box); }
      for (const [id, v] of was.pairs) pairs.put(id, Buffer.from(v.body), v);
    },
    handle(req, res, u, send) {
      if (u.pathname === '/carry') {
        if (!carried) { send(404, 'not found'); return true; }
        const answerWith = (body) => { const r = carryAnswer(carried, req.method, u, body, clientAddress(req, { trustProxy })); send(r.status, Buffer.from(r.body), 'application/octet-stream'); };
        if (req.method !== 'POST') { answerWith(null); return true; }
        read(req, POST_MOST * RECORD, send, (body) => {
          if (W) {   // every post costs a little work: what stands between one sender and everyone's room
            const bits = W.unitBits, name = Buffer.from(sha256(body)).toString('hex');
            if (bits && !Work.paysFor(u.searchParams.get('w'), { box: 'carry', name, size: body.length, bits, now: now() })) return send(428, Work.ask(bits, now()));
          }
          answerWith(body);
        });
        return true;
      }
      // /pull?u=<link>: fetch a shared link FOR the caller, from a short list of named platforms only (pull.mjs), so the platform sees this relay and not the person
      if (u.pathname === '/pull') {
        if (!pull) { send(404, 'not found'); return true; }
        if (req.method !== 'GET') { send(405, 'method not allowed'); return true; }
        pullFetch(u.searchParams.get('u') || '', pullOptions).then((r) => (r.ok ? send(200, Buffer.from(r.bytes), 'application/octet-stream') : send(r.status, r.why))).catch(() => { if (!res.headersSent) send(500, 'could not do that'); });
        return true;
      }
      const drop = /^\/pair\/([0-9a-f]{32})$/.exec(u.pathname), object = /^\/o(?:\/(.+))?$/.exec(u.pathname);   // regex-ok: path
      if (!drop && !object) return false;
      let name = null; try { if (object && object[1] !== undefined) name = decodeURIComponent(object[1]); } catch { send(400, 'bad name'); return true; }
      answer(req, res, drop && drop[1], name, send, u.searchParams.get('files') === 'keep', u.searchParams.get('for') || '').catch(() => { if (!res.headersSent) send(500, 'could not do that'); });
      return true;
    },
  };
}

export function startRelay({ port = 0, host = '127.0.0.1', socket = '', maxBytes, ownerKey, allowFrom = '', trustProxy = false, pullOptions, limits, now, work, carry, pairWork, pairsPerSource, claimsFile, pull, onlyBoxes, dir } = {}) {
  const calls = relayCalls({ maxBytes, ownerKey, pullOptions, limits, now, work, carry, pairWork, pairsPerSource, trustProxy, claimsFile, pull, onlyBoxes, dir }), gate = Array.isArray(allowFrom) ? allowFrom : parseAllow(allowFrom);
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS', 'access-control-allow-headers': '*', 'access-control-max-age': '600' };
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'text/plain') => { res.writeHead(code, { ...cors, 'content-type': type }); res.end(body); };
    if (!allows(gate, clientAddress(req, { trustProxy }))) return send(403, 'This relay answers only on its own network.');   // before anything is looked at: not even a preflight
    if (req.method === 'OPTIONS') return send(204, '');
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET' && u.pathname === '/health') return send(200, 'ok');
    if (!calls.handle(req, res, u, send)) send(404, 'not found');
  });
  calls.push.attach(server, { gate, trustProxy });
  return new Promise((resolve, reject) => server.once('error', reject).listen(...(socket ? [socket] : [port, host]), () => (server.off('error', reject), resolve({ server, files: calls.files, boxes: calls.boxes, limits: calls.limits, sweep: calls.sweep, push: calls.push, get store() { return calls.store; }, url: socket ? '' : `http://${host}:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) }))));
}

if (isMain(import.meta.url)) {
  helped('usage: node relay.mjs [port 8853] [host 127.0.0.1]   (EODB_RELAY_KEY, EODB_ALLOW_FROM and the limits are read from the environment)');
  const ownerKey = process.env.EODB_RELAY_KEY || '';
  const work = ownerKey || process.env.EODB_WORK === '0' ? null : Work.fromVars(process.env, 'EODB_');
  const r = await startRelay({ port: Number(process.argv[2] || 8853), host: process.argv[3] || '127.0.0.1', ownerKey, allowFrom: process.env.EODB_ALLOW_FROM || '', trustProxy: process.env.EODB_TRUST_PROXY === '1', limits: fromVars(process.env, 'EODB_'), work, ...(process.env.EODB_CARRY ? { carry: process.env.EODB_CARRY === '1' } : {}), pairWork: process.env.EODB_WORK !== '0', pairsPerSource: process.env.EODB_PAIRS_PER_SOURCE, claimsFile: claimsFileFrom(process.env, process.argv[2] || 8853), dir: process.env.EODB_DIR || '' }).catch(failed('relay'));
  const mb = (n) => (n ? `${Math.round(n / 1048576)} MB` : 'no limit'), L = r.limits;
  console.log(`blind relay listening on ${r.url} (${process.env.EODB_DIR ? 'objects kept on disk too' : 'objects in memory only'}; stores sealed bytes, never reads them${ownerKey ? '; new spaces only with the owner key' : ''}${work ? '; new spaces and large puts cost the sender some work' : ''}${process.env.EODB_ALLOW_FROM ? '; answers only ' + process.env.EODB_ALLOW_FROM : ''}; one space up to ${mb(L.boxBytes)}, ${L.boxes || 'any number of'} spaces, ${mb(L.totalBytes)} in all${L.idleMs ? `, a space nobody touches for ${Math.round(L.idleMs / 86400000)} days goes` : ''})`);
}
