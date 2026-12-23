// What an investigation of sync (10 Dec 2026) measured, kept as tests. The `typed gap` tests fail today and are marked todo, the way the repo marks a known gap: each says what would
// close it, and each turns into an ordinary test the day it passes. The others hold what was checked and found right, or fixed since, so it stays right.
// The two problems that started it: a phone that was not getting a sync, and a file that could be seen on one device but not opened on the other. Measured before the fixes: a file
// that failed once on a flaky network arrived 592 s (receiving) and 593 s (sending) after the network was fine again; a device whose route had dropped caught up 6 to 56 s after it
// returned unless the browser said `online` (then 0.05 s).
// Setup everywhere: a founder A and a joined device B over a real relay (startRelay), passes driven by hand (syncOnce), which is how the existing tests drive sync; only the first gap
// below needs a clock, and it replaces Date.now for the length of that one test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace, sha, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}, stores = mk()) => { const sp = await openSpace({ name: 'Foldbase', ...stores, cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close().catch(() => {}); });
const bytesOf = (length, seed) => { const out = new Uint8Array(length); let x = (seed * 2654435761) >>> 0; for (let i = 0; i < length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; out[i] = x >>> 24; } return out; };   // does not compress
const add = (sp, name, bytes, type = 'application/octet-stream') => { const hash = sha(bytes); sp.blobs.put(hash, bytes, type); const e = sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type, at: 'now' }); return { hash, e }; };
const rounds = async (n, ...sps) => { for (let i = 0; i < n; i++) for (const sp of sps) await sp.syncOnce(); };
const gone = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });   // what a failed fetch throws: the engine reads it as 'nothing answered'
const refusal = (f) => Object.assign(new Error(`relay failed: ${f === true ? 503 : f}`), { status: f === true ? 503 : f });
/** a clock a test can move: Date.now for the length of `fn` */
async function withClock(fn) { const real = Date.now; let t = real(); Date.now = () => t; try { return await fn((ms) => { t += ms; }); } finally { Date.now = real; } }
/** a relay route for one device that counts the sealed bytes it puts and gets, and lets a test fail or hide what it names (fail with `true` = 503, or a status) or go down altogether */
function wire(rule = {}) {
  const stat = { put: 0, get: 0, putNames: [] };
  return { stat, rule, adapters: { relay: (uri, spaceKey) => {
    const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey });
    return {
      list: async () => { if (rule.down) throw gone(); const l = await c.list(); return rule.hide ? l.filter((n) => !rule.hide(n)) : l; },
      get: async (n) => { if (rule.down) throw gone(); if (rule.hide?.(n)) return null; const f = rule.getFail?.(n); if (f) throw refusal(f); const b = await c.get(n); if (b) stat.get += b.length; return b; },
      putNew: async (n, b) => { if (rule.down) throw gone(); const f = rule.putFail?.(n); if (f) throw refusal(f); const r = await c.putNew(n, b); stat.put += b.length; stat.putNames.push(n); return r; },
    };
  } } };
}

test('a file the person opened that failed with a passing error is tried again within a minute of the place working, with nothing touched', () => withClock(async (later) => {
  const r = await relay(), A = await open(), w = wire(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, adapters: w.adapters });
  const { hash } = add(A, 'photo.jpg', bytesOf(300_000, 4), 'image/jpeg'); await rounds(4, A, Bee);
  w.rule.getFail = (n) => n.startsWith('blob/');
  await Bee.fetchFile(hash);                                         // the person opens it once; it fails (503)
  for (const wait of [1_000, 31_000, 121_000]) { later(wait); await Bee.syncOnce(); }   // and it is tried again on its schedule, failing each time
  assert.equal(Bee.blobs.has(hash), false);
  w.rule.getFail = null;                                             // the place is fine again
  later(60_000); await Bee.syncOnce(); await Bee.syncOnce();         // a minute later, nobody touching anything
  assert.equal(Bee.blobs.has(hash), true, 'before the fix this took 592 s');
}));

test('a refusal that will not pass by itself keeps the long wait: a file the place says is too large is not asked for again every minute', () => withClock(async (later) => {
  const r = await relay(), A = await open(), w = wire(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, adapters: w.adapters });
  const { hash } = add(A, 'photo.jpg', bytesOf(300_000, 4), 'image/jpeg'); await rounds(4, A, Bee);
  let asked = 0; w.rule.getFail = (n) => { if (!n.startsWith('blob/')) return false; asked++; return 413; };
  await Bee.fetchFile(hash); const first = asked;
  later(31_000); await Bee.syncOnce(); later(121_000); await Bee.syncOnce(); const before = asked;
  later(60_000); await Bee.syncOnce(); await Bee.syncOnce();
  assert.ok(first >= 1 && before > first, 'it was tried again on the long schedule');
  assert.equal(asked, before, 'and not within the next minute');
}));

test('a file this device is sending, whose upload failed with a passing error, reaches the relay soon after the place works, with nothing touched', () => withClock(async (later) => {
  const w = wire(), r = await relay(), A = await open({ adapters: w.adapters }); await A.share({ routes: [`relay:${r.url}`] }); await A.syncOnce();
  w.rule.putFail = (n) => n.startsWith('blob/');
  add(A, 'from-the-phone.jpg', bytesOf(300_000, 6), 'image/jpeg');
  await A.syncOnce(); for (const wait of [1_000, 6_000]) { later(wait); await A.syncOnce(); }   // three attempts, three failures
  assert.ok(!w.stat.putNames.some((n) => n.startsWith('blob/')), 'nothing reached the relay while it failed');
  assert.ok(A.fileProblems().some((x) => x.to === 'send'), 'and the sender is told: it is listed as a problem');
  w.rule.putFail = null; later(20_000); await A.syncOnce();                                     // twenty seconds after the place works
  assert.ok(w.stat.putNames.some((n) => n.startsWith('blob/')), 'before the fix this took 593 s');
}));

test('coming back online tries a file again at once, even one that was waiting out a long refusal', () => withClock(async (later) => {
  const w = wire(), r = await relay(), A = await open({ adapters: w.adapters }); await A.share({ routes: [`relay:${r.url}`] }); await A.syncOnce();
  w.rule.putFail = (n) => n.startsWith('blob/') && 413;
  add(A, 'big.bin', bytesOf(300_000, 8)); await A.syncOnce(); later(31_000); await A.syncOnce();
  w.rule.putFail = null; await A.syncOnce();
  assert.ok(!w.stat.putNames.some((n) => n.startsWith('blob/')), 'still waiting');
  await A.networkBack();                                             // what the page does on the browser's online event
  assert.ok(w.stat.putNames.some((n) => n.startsWith('blob/')), 'networkBack ends the wait');
}));

test('a place that answers a listing again after failing one ends the waits kept for it', () => withClock(async (later) => {
  const w = wire(), r = await relay(), A = await open({ adapters: w.adapters, syncMs: 2500 }); await A.share({ routes: [`relay:${r.url}`] }); await A.syncOnce();   // the pass interval is the route's own back-off base
  w.rule.putFail = (n) => n.startsWith('blob/') && 413;
  add(A, 'big.bin', bytesOf(300_000, 9)); await A.syncOnce(); later(31_000); await A.syncOnce();
  w.rule.putFail = null;
  w.rule.down = true; await A.syncOnce().catch(() => {}); w.rule.down = false;   // the connection drops for one pass and comes back
  later(10_000); await A.syncOnce();                                   // the route's own back-off (a few seconds) is over, the listing works, and the refusal's wait is not what holds the file
  assert.ok(w.stat.putNames.some((n) => n.startsWith('blob/')), 'the place answered again, so the file went without waiting out the refusal');
}));

test('the page syncs when it is brought back to the foreground, and not when it goes away', () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const from = page.indexOf("window.addEventListener('online'"), to = page.indexOf('\n', page.indexOf("document.addEventListener('visibilitychange'", from));
  assert.ok(from > 0 && to > from, 'the listeners were found');
  const handlers = {}, calls = []; const document = { visibilityState: 'visible', addEventListener: (t, f) => { handlers[`document.${t}`] = f; } };
  const ENGINE = { networkBack: () => { calls.push(1); return Promise.resolve(); } };   // in the page, ENGINE is a global and window.ENGINE is the same object
  const ctx = vm.createContext({ document, ENGINE, forageRoutes: () => {}, window: { ENGINE, addEventListener: (t, f) => { handlers[`window.${t}`] = f; } } });
  vm.runInContext(page.slice(from, to), ctx);
  handlers['window.online'](); assert.equal(calls.length, 1, 'online still does');
  document.visibilityState = 'hidden'; handlers['document.visibilitychange'](); assert.equal(calls.length, 1, 'going away does not');
  document.visibilityState = 'visible'; handlers['document.visibilitychange'](); assert.equal(calls.length, 2, 'coming back does');
});

test('typed gap: editing one byte of a large file sends the whole file again', { todo: 'a new version is a new file with a new hash, and its pieces are named from that hash, so no unchanged piece is recognised (engine.mjs piece names, net.mjs putFile); measured 5,002,971 bytes sent for a 1-byte change to a 5,000,000-byte file' }, async () => {
  const r = await relay(), wa = wire(), A = await open({ adapters: wa.adapters }); await A.share({ routes: [`relay:${r.url}`] });
  const v1 = bytesOf(2_000_000, 7), f1 = add(A, 'data.bin', v1); await rounds(3, A);
  const before = wa.stat.put;
  const v2 = v1.slice(); v2[1_000_000] ^= 1; const h2 = sha(v2); A.blobs.put(h2, v2, 'application/octet-stream');
  A.append('file+', { ws: 'w1', hash: h2, name: 'data.bin', size: v2.length, type: 'application/octet-stream', at: 'now', prev: f1.e.id }); A.append('retract', { of: f1.e.id });
  await rounds(3, A);
  const sent = wa.stat.put - before;
  assert.ok(sent < v2.length / 2, `a one-byte edit sent ${sent} bytes of a ${v2.length}-byte file`);
});

test('a file listed here whose bytes are not here is drawn as not here, in words, and a file that is here (or a document) is not', () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const from = page.indexOf('function drow(x){'), to = page.indexOf("</div>';}", from) + "</div>';}".length;
  assert.ok(from > 0 && to > from, 'the row function was found');
  const row = (held, entry = { t: 'file', hash: 'h1', name: 'a.txt', size: 3, ws: 'w1' }, state = { state: 'listed' }) => {
    const BLOBS = new Map(held ? [['h1', { bytes: new Uint8Array(3) }]] : []);
    const ctx = vm.createContext({ BLOBS, D: { ws: [] }, ic: () => '', iconFor: () => '', fileKind: () => 'binary', esc: (s) => String(s), fmtSize: (n) => `${n} B`, moveBtn: () => '', fileStateOf: () => state });
    vm.runInContext(`${page.slice(from, to)}; globalThis.out = drow(${JSON.stringify(entry)});`, ctx);
    return ctx.out;
  };
  assert.notEqual(row(true), row(false), 'the row of a file that is here and the row of one that is not must differ');
  assert.match(row(false), /not on this device/); assert.match(row(false), /class="drow away"/);
  assert.doesNotMatch(row(true), /not on this device|away/, 'a file that is here is drawn as before');
  assert.doesNotMatch(row(false, { t: 'note', id: 'n1', name: 'a note', ws: 'w1' }), /not on this device|away/, 'a document has no bytes to be missing');
  assert.match(row(false), /3 B/, 'and the size is still shown');
});

test('a file row says where a missing file stands: arriving, stuck and why, or listed only; a file that is here, and a document, say nothing more', () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const from = page.indexOf('function drow(x){'), to = page.indexOf("</div>';}", from) + "</div>';}".length;
  const row = (held, state, entry = { t: 'file', hash: 'h1', name: 'a.txt', size: 3, ws: 'w1' }) => {
    const BLOBS = new Map(held ? [['h1', { bytes: new Uint8Array(3) }]] : []);
    const ctx = vm.createContext({ BLOBS, D: { ws: [] }, ic: () => '', iconFor: () => '', fileKind: () => 'binary', esc: (s) => String(s), fmtSize: (n) => `${n} B`, moveBtn: () => '', fileStateOf: () => state });
    vm.runInContext(`${page.slice(from, to)}; globalThis.out = drow(${JSON.stringify(entry)});`, ctx);
    return ctx.out;
  };
  assert.match(row(false, { state: 'arriving' }), /<span class="pill arr">Arriving<\/span>/);
  const stuck = row(false, { state: 'stuck', where: 'Dropbox', why: 'the place refused it (503)' });
  assert.match(stuck, /<span class="pill stk">Stuck<\/span>/); assert.match(stuck, /not downloaded from Dropbox: the place refused it \(503\)/, 'and the reason is on the row, not only in a banner');
  const noPlace = row(false, { state: 'stuck', why: 'this device is not connected to any place that could have it' });
  assert.match(noPlace, /not connected to any place/); assert.doesNotMatch(noPlace, /not downloaded from/, 'a reason with no named place is not worded as if one had failed');
  const listed = row(false, { state: 'listed' });
  assert.match(listed, /<span class="pill">Listed only<\/span>/); assert.doesNotMatch(listed, /dwhy/, 'listed only has no failure to explain');
  assert.doesNotMatch(row(true, { state: 'stuck', why: 'x' }), /pill|dwhy/, 'a file that is here has no state to show, whatever the engine last said about it');
  assert.doesNotMatch(row(false, { state: 'stuck', why: 'x' }, { t: 'note', id: 'n1', name: 'a note', ws: 'w1' }), /pill|dwhy/, 'a document has no bytes to wait for');
  assert.doesNotMatch(row(false, { state: 'arriving' }), /\d of \d/, 'no piece count is shown: the engine takes a file whole and does not know one');
});

test('the engine says where each file it does not hold stands: listed, arriving, stuck with the place and why, and it is gone from the list once the bytes are here', async () => {
  const r = await relay(), A = await open(), w = wire(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, adapters: w.adapters });
  const { hash } = add(A, 'photo.jpg', bytesOf(300_000, 7), 'image/jpeg'); await rounds(4, A, Bee);
  assert.deepEqual(Bee.fileStates()[hash], { state: 'listed' }, 'listed in the log, and this device was not asked to take it');
  w.rule.getFail = (n) => n.startsWith('blob/');
  await Bee.fetchFile(hash);                                            // opening it asks for it; the place refuses
  const s = Bee.fileStates()[hash]; assert.equal(s.state, 'stuck'); assert.ok(s.where && /503/.test(s.why), `a place and a reason, got ${JSON.stringify(s)}`);   // regex-ok: our own status wording
  const B2 = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, adapters: wire().adapters }); await rounds(3, A, B2);
  B2.keepAt(hash, [B2.nodeId]);                                         // kept on this device: it will be taken, and nothing has been tried yet
  assert.deepEqual(B2.fileStates()[hash], { state: 'arriving' }, 'asked for and not refused: on its way');
  await rounds(3, A, B2);
  assert.equal(B2.blobs.has(hash), true); assert.equal(B2.fileStates()[hash], undefined, 'once the bytes are here the file is ready and is not in the list');
});

test('a file this device will take that no place has is stuck and says so, not arriving', async () => {
  const r = await relay(), A = await open(), w = wire(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, adapters: w.adapters });
  const { hash } = add(A, 'photo.jpg', bytesOf(300_000, 8), 'image/jpeg'); await rounds(4, A, Bee);
  w.rule.hide = (n) => n.startsWith('blob/');                           // the place does not list it: nobody has put it there
  await Bee.fetchFile(hash);
  const s = Bee.fileStates()[hash]; assert.equal(s.state, 'stuck'); assert.match(s.why, /no place/);
  w.rule.down = true; await Bee.syncOnce().catch(() => {});
  assert.equal(Bee.fileStates()[hash].state, 'stuck', 'and a place that cannot be reached is stuck too');
});

test('Home lists a file whose bytes are not here as not here, the way it lists a video with where it is kept', () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const from = page.indexOf('function homeItems(){'), end = ".sort((a,b)=>(b.ts||0)-(a.ts||0));}", to = page.indexOf(end, from) + end.length;
  assert.ok(from > 0 && to > from, 'the Home builder was found');
  const KINDS = [['note', 'Notes', 'notes'], ['doc', 'Documents', 'docs'], ['sheet', 'Spreadsheets', 'sheets'], ['table', 'Tables', 'tables'], ['file', 'Files', 'files'], ['video', 'Videos', 'videos']];
  const items = (held) => {
    const BLOBS = new Map(held.map((h) => [h, { bytes: new Uint8Array(1) }]));
    const ctx = vm.createContext({ BLOBS, KINDS, D: { docs: [{ id: 'd1', title: 'A doc', kind: 'doc', eid: 'e0' }], tb: [], files: [{ hash: 'h1', name: 'here.txt', eid: 'e1', ws: 'w1' }, { hash: 'h2', name: 'away.txt', eid: 'e2', ws: 'w1' }] }, lastTouched: () => new Map(), shownName: (n) => n, videos: () => [], shows: () => true });
    vm.runInContext(`${page.slice(from, to)}; globalThis.out = homeItems();`, ctx);
    return ctx.out;
  };
  const got = items(['h1']), by = Object.fromEntries(got.map((x) => [x.name, x]));
  assert.equal(by['away.txt'].extra, 'not on this device'); assert.equal(by['here.txt'].extra, undefined, 'a file that is here has nothing to add');
  assert.equal(by['A doc'].extra, undefined, 'a document has no bytes to be missing');
  assert.equal(items(['h1', 'h2']).find((x) => x.name === 'away.txt').extra, undefined, 'and once its bytes arrive it is listed as any other');
});

test('a change that arrives before the one it cites is kept and counted as missing, and is whole once the earlier one comes', async () => {
  const wa = wire(), wb = wire(), r = await relay(), A = await open({ adapters: wa.adapters }), link = await A.share({ routes: [`relay:${r.url}`] }), Bee = await open({ join: link, adapters: wb.adapters });
  await rounds(3, A, Bee);
  const seen = new Set(wa.stat.putNames);
  A.append('ws+', { id: 'wx', name: 'one' }); await A.syncOnce();
  const first = wa.stat.putNames.filter((n) => !seen.has(n)), mid = new Set(wa.stat.putNames);
  A.append('ws=', { id: 'wx', name: 'two' }); await A.syncOnce();
  assert.ok(first.length >= 1 && wa.stat.putNames.length > mid.size, 'the two changes are in two objects');
  const hidden = new Set(first); wb.rule.hide = (n) => hidden.has(n);
  await rounds(3, Bee);
  assert.deepEqual(Bee.view().filter((e) => e.op === 'ws+' || e.op === 'ws=').map((e) => e.op), ['ws='], 'the rename is held, not dropped');
  assert.equal(Bee.networkSummary().missing, 1, 'and the missing entry is counted');
  hidden.clear(); await rounds(3, Bee);
  assert.deepEqual(Bee.view().filter((e) => e.op === 'ws+' || e.op === 'ws=').map((e) => e.op), ['ws+', 'ws=']);
  assert.equal(Bee.networkSummary().missing, 0);
});

test('a file is never held half-way: when a read fails part-way the device does not have the file', async () => {
  const wb = wire(), r = await relay(), A = await open(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, adapters: wb.adapters });
  const { hash } = add(A, 'big.bin', bytesOf(4_000_000, 3)); await rounds(4, A, Bee);
  const seen = new Set(); wb.rule.getFail = (n) => { if (!n.startsWith('blob/')) return false; seen.add(n); return seen.size > 2; };   // two objects answer, the rest fail
  assert.equal(await Bee.fetchFile(hash), false);
  assert.equal(Bee.blobs.has(hash), false);
  assert.match(Bee.fileTrail(hash).asked[0].said, /error 503/, 'and the reason is given');
  assert.ok(Bee.fileProblems().length >= 1, 'and it is listed as a problem');
});

test('a one-block edit of a document sends about one percent of what the first send did', async () => {
  const wa = wire(), r = await relay(), A = await open({ adapters: wa.adapters }); await A.share({ routes: [`relay:${r.url}`] });
  const line = (i) => `Line ${i}: ` + 'the quick brown fox jumps over the lazy dog '.repeat(2);
  A.append('doc+', { id: 'd1', ws: 'w1', title: 'Notes', kind: 'doc' });
  let prev = null; for (let i = 0; i < 200; i++) { A.append('blk+', { doc: 'd1', id: `b${i}`, x: line(i), t: 'p', done: false, bn: null, h: null, after: prev }); prev = `b${i}`; }
  await rounds(3, A); const first = wa.stat.put;
  A.append('blk=', { doc: 'd1', id: 'b100', x: line(100).replace('quick', 'slow'), t: 'p', done: false, bn: null, h: null }); await rounds(3, A);
  const edit = wa.stat.put - first;
  assert.ok(edit > 0 && edit < first * 0.05, `the edit sent ${edit} bytes against ${first} for the first send`);
});

test('a file link opens the version it was made for and nothing later: the later version is on the relay, and only its own key opens it', async () => {
  const r = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] });
  const v1 = bytesOf(30_000, 11), f1 = add(A, 'plan.bin', v1); await A.syncOnce();
  const pinned = await A.shareFile(f1.hash, { name: 'plan.bin' });
  assert.equal((await N.fetchSharedFile(pinned)).bytes.length, v1.length);
  const v2 = v1.slice(); v2[15_000] ^= 1; const h2 = sha(v2); A.blobs.put(h2, v2, 'application/octet-stream');
  A.append('file+', { ws: 'w1', hash: h2, name: 'plan.bin', size: v2.length, type: 'application/octet-stream', at: 'now', prev: f1.e.id }); A.append('retract', { of: f1.e.id });
  await rounds(2, A);
  const s = N.parseFileShare(pinned), key = parseJoin(link).key, pass = N.sealedBlobNames(Object.assign(N.httpCarrier(s.routes[0], { spaceKey: key }), { routeUri: r.url }), N.nameSealer(key));   // the pass is given too, and the relay's own names, so only the key stands in the way
  const n2 = await A.blobName(h2);
  assert.ok((await pass.list()).includes(n2), 'the later version is on the relay');
  assert.equal(await N.getFile(pass, await N.importKey(s.key), n2), null, 'the link\'s key does not open it');
  assert.ok(await N.getFile(pass, await N.importKey(N.parseFileShare(await A.shareFile(h2)).key), n2), 'its own key does');
});

test('a device that was closed while a file was shared has the listing and the bytes within three passes of opening again, with nothing new from the sender', async () => {
  const r = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), stores = mk();
  let Bee = await open({ join: link }, stores); await rounds(3, A, Bee); Bee.close();
  const { hash } = add(A, 'while-away.bin', bytesOf(50_000, 2)); await rounds(2, A);
  Bee = await open({ tab: 'again', holdEverything: true }, stores); await rounds(3, Bee);
  assert.ok(Bee.view().some((e) => e.op === 'file+' && e.body.hash === hash));
  assert.equal(Bee.blobs.has(hash), true);
});
