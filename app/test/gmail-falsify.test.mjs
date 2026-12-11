// "Keep it in your Gmail and open it safely on another device": every part of that sentence, attacked. Two real devices (the engine, not a stand-in for it), one stand-in
// for Gmail's calls (test/mail-standins.mjs), and someone who holds the mailbox but not the link. Real Gmail has never been tried: what Google itself does with a message
// inserted into a label (that it skips the inbox, that it stays out of the label list) is read from its documentation, not measured.
//
// WHAT HOLDS (these tests pass and must keep passing)
//   - Nothing in the mailbox is readable: no word of any entry, file name, file byte or profile; random-looking bytes; a fresh nonce each time; one subject for every message.
//   - A second device reads and writes through Gmail alone, and both end up with the same state.
//   - Someone who holds the mailbox can change nothing a device reads: a changed byte, a piece served under another piece's name, junk, or a forged entry from a read-only device
//     is never accepted. Each costs at most the piece it touched.
//   - A different Gmail account with the same link finds nothing: the names kept there are salted with the account.
//   - Every call Foldbase makes to Gmail stays inside its own label; nothing searches the mailbox.
//   - A piece deleted from the mailbox, or changed in it, is put back by the device that wrote it.
//   - The NEWEST piece deleted from the mailbox while its head is left is told by a device that never read it (the writer's signed head: witness.mjs, witness-head.test.mjs).
// WHAT DOES NOT HOLD (typed gaps, recorded as `todo` tests: they fail today, and the day they pass the gap is closed)
//   - None open here now. What is left of the newest-piece gap is a limit, pinned in the same test below: whoever deletes the head WITH the piece leaves nothing to tell (detection, not a guarantee).
// (A piece CHANGED in the mailbox used to be a gap too: the writer took the listed name to be held. It now checks its own pieces again and sends back one that no longer opens. The newest piece was the other.)
// WHAT IS SEEN, NOT HIDDEN (pinned so the wizard's words stay honest): how big each change is, how many there are, and when they were made.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { gmailCarrier, SCOPE, LABEL } from '../gmail.mjs';
import { readShard } from '../mailstore.mjs';
import { isEnvelope, HEAD } from '../envelope.mjs';
import * as Rec from '../recovery.mjs';
import { COPY } from '../network-ui.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as S from './mail-standins.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const ID = '123-abc.apps.googleusercontent.com', opened = [], servers = [];
// `autosync: false` stops the engine waking itself on a change, but `share()` still starts the pass timer (every `syncMs`, 2.5 s by default) and each tick also tidies the mailbox. Two tests here ("a piece deleted", "a piece CHANGED")
// say what a fresh device sees BEFORE the writer has had a pass, so a tick that lands while the fresh device is still reading puts the piece back first. Measured 10 Dec 2026 with a 250 ms mailbox, on the code before the
// Witness and after it alike: both tests failed ("5, expected 4"); with none they passed. On a loaded machine the same thing happened on some whole-file runs. So the writers here are driven by hand, as
// test/sync-gaps.test.mjs drives its own (`syncMs` of an hour: the timer never fires within a test).
const HAND = 3_600_000;
after(() => { for (const s of opened) s.close(); for (const s of servers) { s.closeAllConnections(); s.close(); } });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const unb = (raw) => Buffer.from(raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1');

/** a founder with a mailbox of its own; `joiner(wrap)` opens a fresh second device that knows only the link and reaches the mailbox through `wrap(carrier)` */
async function world({ shard = 4000, g = S.gmail() } = {}) {
  const api = (g._api ||= await listen(g.server)), carrier = () => gmailCarrier(ID, { token: () => 'ok', api, fresh: 0, shard });
  const open = async (x) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: HAND, ...x }); opened.push(s); return s; };
  const A = await open({ adapters: { gmail: carrier } }), link = await A.share({ routes: [`gmail:${ID}`] });
  const joiner = (wrap, via = carrier) => open({ join: link, adapters: { gmail: () => (wrap ? wrap(via()) : via()) } });
  return { g, A, link, carrier, joiner, open, api };
}
const sync = async (...spaces) => { for (let i = 0; i < 3; i++) for (const s of spaces) await s.syncOnce(); };
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();
const pairs = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => `${e.body.id}=${e.body.name}`).sort();
async function built(n = 5, o) { const w = await world(o); for (let i = 1; i <= n; i++) { w.A.append('ws+', { id: `r${i}`, name: `REAL-${i}` }); await w.A.settle(); await w.A.syncOnce(); } return w; }
const pieces = async (w) => (await w.carrier().list()).filter((n) => !n.startsWith('blob/'));   // the objects, by the names the mailbox keeps
const dangling = (sp) => core.status(sp._handle).dangling;
const entropy = (b) => { const c = new Array(256).fill(0); for (const x of b) c[x]++; return -c.reduce((s, n) => (n ? s + (n / b.length) * Math.log2(n / b.length) : s), 0); };
/** everything in a mailbox, as the one who can open the account would see it: every header and every attachment */
async function everything(g) { let headers = '', body = []; const shards = []; for (const m of g.messages) { const raw = unb(m.raw); headers += raw.slice(0, raw.indexOf('Content-Transfer-Encoding')); const s = await readShard(raw); if (s) { body.push(Buffer.from(s.bytes)); shards.push(s); } } const byName = new Map(); for (const s of shards) { if (!byName.has(s.name)) byName.set(s.name, []); byName.get(s.name)[s.index] = Buffer.from(s.bytes); } return { headers, bytes: Buffer.concat(body), objects: [...byName.values()].map((p) => Buffer.concat(p.filter(Boolean))) }; }

test('nothing in the mailbox is readable: no word of an entry, a file name, a file or a profile, random-looking bytes, a fresh nonce, one subject', async () => {
  const { g, A } = await world(), M = ['MARK-WS-ONE', 'MARK-NOTE-TWO', 'MARK-PERSON-THREE', 'MARK-FILENAME-FOUR', 'MARK-FILEBYTES-FIVE'];
  A.append('ws+', { id: 'w1', name: M[0] }); A.append('doc+', { id: 'd1', ws: 'w1', title: M[1], text: `${M[1]} ${'A'.repeat(5000)}` }); A.setProfile({ username: M[2] });
  const file = new Uint8Array(30000).map((_, i) => i % 97); file.set(new TextEncoder().encode(M[4]), 100); const h = A.sha(file); A.blobs.put(h, file, 'text/plain'); A.append('file+', { ws: 'w1', hash: h, name: M[3], size: file.length, type: 'text/plain' });
  await A.settle(); await A.blobs.settled(); await sync(A);
  const all = await everything(g), seen = all.headers + all.bytes.toString('latin1') + g.plain();
  assert.ok(g.messages.length > 3, 'something was written');
  for (const m of M) { assert.ok(!seen.includes(m), `${m} is not in the mailbox`); assert.ok(!seen.includes(Buffer.from(m).toString('base64').slice(0, 12)), `${m} is not in it even as base64`); }
  assert.ok(entropy(all.bytes) > 7.95, `the attachments look random: ${entropy(all.bytes).toFixed(3)} bits a byte`);
  // Each object opens with a public header (`FBE2`, the key's id, the wrap: envelope.mjs HEAD), which is the same in every object of one key BY DESIGN. Counted over the whole of what is stored, a block that fell on that id repeated
  // whenever two objects started at the right offset (1 in 16 each): rare with 4 objects, likelier with the head beside each piece (8). So the blocks are counted in what each object seals, and the header is not part of that.
  const seenBlocks = new Set(); let repeats = 0, counted = 0; for (const o of all.objects) for (let i = HEAD; i + 16 <= o.length; i += 16) { const k = o.subarray(i, i + 16).toString('hex'); counted++; if (seenBlocks.has(k)) repeats++; seenBlocks.add(k); }
  assert.ok(counted > 400, `control: there are blocks to compare (${counted}): the 5,000 letters are sealed in there`); assert.equal(repeats, 0, 'five thousand letters A in the entry, and no 16-byte block repeats in what is stored');
  assert.ok(all.objects.length >= 3 && all.objects.every((o) => isEnvelope(o)), 'every stored object is in the envelope: a content key of its own');
  for (const [what, from, to] of [['wrap IV', 20, 32], ['wrapped content key', 32, 80], ['payload IV', 80, 92]]) { const f = all.objects.map((b) => b.subarray(from, to).toString('hex')); assert.equal(new Set(f).size, f.length, `no two stored objects share a ${what}`); }
  assert.deepEqual([...new Set(all.headers.match(/Subject: [^\r]*/g).map((s) => s.replace(/\d+/g, 'N')))], ['Subject: Foldbase locked data: DO NOT DELETE (piece N of N)'], 'one subject, whatever was written');
  assert.ok(g.messages.every((m) => m.folder === 'Label_1'), 'one label, and nowhere else');
});

test('what the mailbox DOES show is pinned: the size of each change follows the size of what was written', async () => {
  const { g, A } = await world({ shard: 1 << 20 }), rows = [];
  for (const n of [50, 400, 1500, 6000, 12000, 20000, 3000, 800, 15000, 200]) {
    const before = g.messages.length; A.append('ws+', { id: `x${n}`, name: 'n'.repeat(n) }); await A.settle(); await A.syncOnce();
    let len = 0; for (const m of g.messages.slice(before)) { const s = await readShard(unb(m.raw)); if (s) len += s.bytes.length; } rows.push([n, len]);
  }
  const mean = (i) => rows.reduce((s, r) => s + r[i], 0) / rows.length, [mx, my] = [mean(0), mean(1)];
  const r = rows.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / Math.sqrt(rows.reduce((s, p) => s + (p[0] - mx) ** 2, 0) * rows.reduce((s, p) => s + (p[1] - my) ** 2, 0));
  assert.ok(r > 0.99, `whoever opens the mailbox can read how big each change was (correlation ${r.toFixed(3)}); the wizard says nothing can be READ, not that nothing can be counted`);
});

test('a second device reads and writes through Gmail alone, and both end up the same', async () => {
  const w = await built(2), B2 = await w.joiner(null); await sync(B2);
  assert.deepEqual(names(B2), ['REAL-1', 'REAL-2'], 'a fresh device that knows only the link and the account reads everything');
  B2.append('ws+', { id: 'fromB', name: 'FROM-B' }); w.A.append('ws+', { id: 'fromA', name: 'FROM-A' }); await sync(w.A, B2, w.A, B2);
  assert.deepEqual(names(w.A), ['FROM-A', 'FROM-B', 'REAL-1', 'REAL-2']); assert.deepEqual(names(B2), names(w.A));
});

test('a changed byte in a stored piece is never accepted: it costs only that piece', async () => {
  const w = await built(), real = pairs(await (async () => { const j = await w.joiner(null); await sync(j); return j; })()), all = await pieces(w); assert.equal(real.length, 5);
  let costly = 0;
  for (const target of all) {
    const evil = (c) => ({ ...c, get: async (n) => { const b = await c.get(n); if (n !== target || !b) return b; const x = new Uint8Array(b); x[x.length >> 1] ^= 1; return x; } });
    let j; try { j = await w.joiner(evil); } catch (e) { assert.match(e.code, /NOT_PUBLISHED|NOT_VERIFIED|NO_ROUTE/, 'the only way to fail is to say so'); costly++; continue; }
    await sync(j); const got = pairs(j); assert.ok(got.every((x) => real.includes(x)), `nothing changed or invented: ${got.filter((x) => !real.includes(x))}`); if (got.length < real.length) costly++;
  }
  assert.ok(costly > 0, 'the attack does cost the piece it touches (this is not a free pass)');
});

test('a valid piece served under another piece\'s name is never accepted', async () => {
  const w = await built(), j0 = await w.joiner(null); await sync(j0); const real = pairs(j0), all = await pieces(w);
  for (const [i, a] of all.entries()) {
    const b = all[(i + 1) % all.length], swap = (c) => ({ ...c, get: async (n) => (n === b ? c.get(a) : c.get(n)) });
    let j; try { j = await w.joiner(swap); } catch (e) { continue; }
    await sync(j); assert.ok(pairs(j).every((x) => real.includes(x)), 'what was read is a part of what was written, never something else');
  }
});

test('junk written into the label by someone with no key changes nothing', async () => {
  const w = await built(3), c = w.carrier(); for (let i = 0; i < 40; i++) await c.putNew(`w9/${String(i).padStart(6, '0')}-1-deadbeef.seg`, crypto.getRandomValues(new Uint8Array(500 + (i % 7) * 300)));
  const j = await w.joiner(null); await sync(j); assert.deepEqual(names(j), ['REAL-1', 'REAL-2', 'REAL-3']);
});

test('a read-only device that holds the key and the mailbox cannot put a forged entry in front of anyone', async () => {
  const w = await built(2), mirror = await w.A.mirrorLink({ routes: [`gmail:${ID}`] }), M = await w.open({ join: mirror, adapters: { gmail: w.carrier } }); await sync(M);
  assert.throws(() => M.append('ws+', { id: 'f1', name: 'FORGED-direct' }), (e) => e.code === 'READ_ONLY');
  core.weave(M._handle, { cell: 'INS·Figure', kind: 'ws', addr: 'ws:forged1', body: { id: 'forged1', name: 'FORGED-BY-MIRROR' } }); await sync(M, w.A); const fresh = await w.joiner(null); await sync(fresh);
  assert.ok(![...names(w.A), ...names(fresh)].some((x) => x.startsWith('FORGED')), 'neither the founder nor a new device ever shows it');
});

test('the same link with a different Gmail finds nothing: what is kept there is named for the account', async () => {
  const w = await built(3), other = S.gmail({ email: 'someone-else@example.invalid' }), api2 = await listen(other.server);
  await assert.rejects(() => w.joiner(null, () => gmailCarrier(ID, { token: () => 'ok', api: api2, fresh: 0, shard: 4000 })), (e) => e.code === 'NOT_PUBLISHED', 'an empty mailbox is not the space');
  assert.ok(other.messages.length === 0, 'and nothing of the space was written into it');
});

test('every call Foldbase makes to Gmail stays in its own label: it never searches, never lists the inbox, never touches a message it did not list', async () => {
  const g = S.gmail(), seen = [], handler = g.server.listeners('request')[0]; g.server.removeAllListeners('request');
  g.server.on('request', (req, res) => { const u = new URL(req.url, 'http://x'); seen.push({ m: req.method, p: u.pathname.replace('/gmail/v1/users/me', '').replace(/\/messages\/\w+/, '/messages/<id>'), q: [...u.searchParams.keys()].sort().join(',') }); handler(req, res); });
  const w = await world({ g }); for (let i = 0; i < 3; i++) { w.A.append('ws+', { id: `q${i}`, name: `n${i}` }); await w.A.settle(); await w.A.syncOnce(); }
  const j = await w.joiner(null); await sync(j, w.A); await w.carrier().del((await w.carrier().list())[0]);
  const shapes = [...new Set(seen.map((x) => `${x.m} ${x.p}${x.q ? `?${x.q}` : ''}`))].sort();
  const allowed = ['GET /labels', 'POST /labels', 'GET /profile', 'POST /messages?internalDateSource', 'GET /messages/<id>?format', 'POST /messages/<id>/trash', 'GET /threads?labelIds,maxResults', 'GET /threads?labelIds,maxResults,pageToken'];
  assert.deepEqual(shapes.filter((s) => !allowed.includes(s)), [], 'no call outside the few that each name a label or a message it listed');
  assert.ok(seen.filter((x) => x.p === '/threads').every((x) => x.q.startsWith('labelIds')), 'every listing names the label');
  assert.ok(!seen.some((x) => x.q.split(',').includes('q')), 'no search of the mailbox');
  assert.ok(g.messages.every((m) => m.folder === 'Label_1') && LABEL === 'Foldbase (locked)');
  assert.equal(SCOPE, 'https://www.googleapis.com/auth/gmail.modify', 'but the permission Google is asked for is the broad one, because Gmail has no narrower one');
  assert.match(COPY.places.gmail.careful, /read and change the mail in that Gmail/, 'so the wizard says so before anyone signs in');
  assert.match(COPY.places.gmail.careful, /they can delete it/, 'and says what whoever gets into that Gmail CAN do');
});

test('a piece deleted from the mailbox shows as missing to a fresh device, and its writer puts it back at its next full listing', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew;
  try {
    const g = S.gmail(), w = await world({ g }), marks = [0];
    for (let i = 1; i <= 5; i++) { w.A.append('ws+', { id: `h${i}`, name: `HEAL-${i}` }); await w.A.settle(); await w.A.syncOnce(); marks.push(g.messages.length); }
    g.messages.splice(marks[2], marks[3] - marks[2]);   // the third change, gone
    const j1 = await w.joiner(null); await sync(j1);
    assert.equal(names(j1).length, 4); assert.ok(dangling(j1) > 0, 'a later change cites the lost one, so the gap is there to be seen'); assert.ok(j1.networkSummary().missing > 0, 'and the network window is told');
    await sync(w.A); const j2 = await w.joiner(null); await sync(j2); assert.equal(names(j2).length, 4, 'the writer\'s own listing is up to ten minutes old: it has not noticed yet');
    skew += 11 * 60 * 1000; await sync(w.A); const j3 = await w.joiner(null); await sync(j3);
    assert.equal(names(j3).length, 5, 'after its next full listing the writer puts the piece back'); assert.equal(dangling(j3), 0); assert.equal(j3.networkSummary().missing, 0);
  } finally { Date.now = realNow; }
});

/** a mailbox holder changes one stored piece (the checksum is plain text, so it is rewritten to match). Gmail cannot edit a message, so it is replaced: the old one goes, a new one with a new id takes its place. `inPlace` edits the same message instead (no mailbox allows it; a place with no way to say may as well). */
async function change(g, index, { inPlace = false } = {}) {
  const target = g.messages[index], shard = await readShard(unb(target.raw)), { shardMessage } = await import('../mailstore.mjs'), bytes = new Uint8Array(shard.bytes); bytes[bytes.length >> 1] ^= 1;
  const part = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const raw = Buffer.from(shardMessage({ ...shard, bytes, part, whole: shard.count === 1 ? part : shard.whole })).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  if (inPlace) target.raw = raw; else { g.messages.splice(index, 1); g.messages.push({ ...target, id: `changed-${Math.random().toString(36).slice(2, 8)}`, raw }); }
}

test('a piece CHANGED in the mailbox is put back by its writer, as a deleted one is: the mailbox says its messages are not the ones written, so the writer reads it again and sends it under a new name', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew;
  try {
    const g = S.gmail(), w = await world({ g }), marks = [0];
    for (let i = 1; i <= 5; i++) { w.A.append('ws+', { id: `h${i}`, name: `HEAL-${i}` }); await w.A.settle(); await w.A.syncOnce(); marks.push(g.messages.length); }
    await change(g, marks[2]);   // the third change
    const before = await w.joiner(null); await sync(before); assert.equal(names(before).length, 4, 'until the writer notices, a fresh device is one short');
    skew += 11 * 60 * 1000; await sync(w.A); assert.ok(w.A.report().repaired >= 1, 'the writer found a piece of its own that no longer opens');
    const j = await w.joiner(null); await sync(j); assert.equal(names(j).length, 5, 'and a fresh device sees all five again');
  } finally { Date.now = realNow; }
});

test('the writer in these worlds makes no pass of its own, so a slow mailbox cannot let it put back a deleted or changed piece before a fresh device has read', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const g = S.gmail(), w = await world({ g }); w.A.append('ws+', { id: 'q1', name: 'QUIET-1' }); await w.A.settle(); await w.A.syncOnce();
  const last = w.A.report().share.last, wrote = g.messages.length;
  await wait(2800);   // longer than the engine's own pass interval (2.5 s), which starts when the space is shared
  assert.equal(w.A.report().share.last, last, 'no pass ran on its own'); assert.equal(g.messages.length, wrote, 'and nothing was written');
  // the same two scenarios as the tests above, with a mailbox that answers as one over the internet does (250 ms a call): a fresh device still reads it as it stood when the piece went
  const five = async () => { const x = await world({ g: S.gmail() }), marks = [0]; for (let i = 1; i <= 5; i++) { x.A.append('ws+', { id: `s${i}`, name: `SLOW-${i}` }); await x.A.settle(); await x.A.syncOnce(); marks.push(x.g.messages.length); } return { x, marks }; };
  const d = await five(); d.x.g.messages.splice(d.marks[2], d.marks[3] - d.marks[2]); d.x.g.latency.ms = 250;
  const j1 = await d.x.joiner(null); await sync(j1); assert.equal(names(j1).length, 4, 'a deleted piece: one short, until the writer has a pass');
  const c = await five(); await change(c.x.g, c.marks[2]); c.x.g.latency.ms = 250;
  const j2 = await c.x.joiner(null); await sync(j2); assert.equal(names(j2).length, 4, 'a changed piece: one short, until the writer has a pass');
});

test('a place that cannot say whether a piece changed: the writer reads its own pieces again, one a minute, and sends back the one that no longer opens (and a place that can say is not read at all while nothing changes)', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew;
  try {
    const g = S.gmail(), w = await world({ g }), marks = [0], reads = { n: 0 };
    const mute = (c) => { const { version, ...rest } = c; return { ...rest, get: async (n) => { reads.n++; return c.get(n); } }; };   // a carrier with no version, that counts what is read from it
    const A = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: HAND, adapters: { gmail: () => mute(w.carrier()) } }); opened.push(A);
    const link = await A.share({ routes: [`gmail:${ID}`] });
    for (let i = 1; i <= 5; i++) { A.append('ws+', { id: `h${i}`, name: `HEAL-${i}` }); await A.settle(); await A.syncOnce(); marks.push(g.messages.length); }
    await change(g, marks[2], { inPlace: true });
    const open = (x) => openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: HAND, adapters: { gmail: w.carrier }, ...x });
    const j0 = await open({ join: link }); opened.push(j0); await sync(j0); assert.equal(names(j0).length, 4);
    for (let i = 0; i < 12; i++) { skew += 61 * 1000; await A.syncOnce(); }   // twelve minutes, a pass each: one of its pieces is read again at each
    assert.ok(A.report().repaired >= 1, 'it found the changed one'); const j = await open({ join: link }); opened.push(j); await sync(j); assert.equal(names(j).length, 5);
    reads.n = 0; for (let i = 0; i < 3; i++) await A.syncOnce(); assert.ok(reads.n <= 3 + 3, `at most one read a minute-pass, not all of its pieces each time (${reads.n})`);
  } finally { Date.now = realNow; }
});

test('a place that CAN say what changed is not read to find out: with nothing changed, the writer reads none of its own pieces however many passes it makes', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew;
  try {
    const g = S.gmail(), w = await world({ g }), reads = { n: 0 }, count = (c) => ({ ...c, get: async (n) => { reads.n++; return c.get(n); } });
    const A = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: HAND, adapters: { gmail: () => count(w.carrier()) } }); opened.push(A); await A.share({ routes: [`gmail:${ID}`] });
    for (let i = 1; i <= 4; i++) { A.append('ws+', { id: `q${i}`, name: `QUIET-${i}` }); await A.settle(); await A.syncOnce(); }
    reads.n = 0; for (let i = 0; i < 10; i++) { skew += 2 * 60 * 1000; await A.syncOnce(); }
    assert.equal(reads.n, 0, 'twenty minutes of passes, and not one of its own pieces was read: the mailbox said none had changed'); assert.equal(A.report().repaired, 0);
  } finally { Date.now = realNow; }
});

test('the NEWEST piece deleted from the mailbox is told by a device that never read it, because the writer\'s head names it; and it is not told when the head was deleted with it (the limit)', async () => {
  const g = S.gmail(), w = await world({ g }); for (let i = 1; i <= 4; i++) { w.A.append('ws+', { id: `t${i}`, name: `TAIL-${i}` }); await w.A.settle(); await w.A.syncOnce(); }
  const before = g.messages.length; w.A.append('ws+', { id: 't5', name: 'TAIL-5' }); await w.A.settle(); await w.A.syncOnce();   // the writer is never heard from again
  const added = g.messages.slice(before), owner = []; for (const m of added) owner.push((await readShard(unb(m.raw))).name);
  const objects = [...new Set(owner)]; assert.equal(objects.length, 2, 'the last pass put two objects: the new piece, and after it the head that names it, in a lane of its own');
  const all = await w.joiner(null); await sync(all); assert.equal(names(all).length, 5, 'control: with both there, a new device reads all five changes'); assert.deepEqual(all.witness().lost, [], 'and says nothing is gone'); assert.ok(all.witness().heads[w.A.writer] >= 1, 'it did read the head');
  const nameOf = new Map(added.map((m, i) => [m.id, owner[i]]));   // by the message's own id, not its place: dropping one object moves the places of the rest
  const drop = (name) => { let n = 0; for (let i = g.messages.length - 1; i >= 0; i--) if (nameOf.get(g.messages[i].id) === name) { g.messages.splice(i, 1); n++; } return n; };   // every message of the object of that name (what a fresh device wrote after is not in `nameOf`)
  const parts = (name) => owner.filter((n) => n === name).length;
  assert.equal(drop(objects[0]), parts(objects[0]), 'the piece is gone from the mailbox, every message of it'); assert.ok(parts(objects[1]) >= 1, 'and its head is not');
  const j = await w.joiner(null); await sync(j); assert.equal(names(j).length, 4, 'a fresh device sees a history one change shorter');
  const t = j.witness(); assert.equal(t.judged, true, `it asked the only place and was answered (${t.why})`); assert.deepEqual(t.lost.map((x) => [x.writer, x.from]), [[w.A.writer, 'head']], 'and says that writer\'s newest piece is gone, told by its head, not by having read it');
  assert.ok(j.networkSummary().missing > 0, 'the network window\'s own counter sees it too: the head\'s frontier cites what went with the piece');
  assert.equal(drop(objects[1]), parts(objects[1]), 'now the head is gone as well');
  const k = await w.joiner(null); await sync(k); assert.equal(names(k).length, 4, 'control: the same shorter history'); assert.deepEqual(k.witness().lost, [], 'and nothing to go by: whoever deletes the head with the piece leaves no trace for a device that never read either (detection, not a guarantee)');
});

test('the copy kept in the mailbox for another device (the recovery entry) holds no link in the clear, refuses a changed byte, and refuses an entry that claims almost no key stretching', async () => {
  const g = S.gmail(), api = await listen(g.server), c = gmailCarrier(ID, { token: () => 'ok', api, fresh: 0 }), link = `https://example.invalid/#SECRETLINK-${'x'.repeat(60)}`;
  const name = await Rec.save(c, link, 'correct horse battery staple'), bytes = await c.get(name);
  assert.ok(!g.plain().includes('SECRETLINK')); assert.equal(await Rec.unwrapLink(bytes, 'correct horse battery staple'), link);
  const t0 = Date.now(); await assert.rejects(() => Rec.unwrapLink(bytes, 'password')); assert.ok(Date.now() - t0 > 20, 'each guess costs real work: someone who holds the mailbox can try passphrases offline, and this is the price of each');
  const flipped = new Uint8Array(bytes); flipped[flipped.length - 1] ^= 1; await assert.rejects(() => Rec.unwrapLink(flipped, 'correct horse battery staple'));
  const cheap = await Rec.wrapLink(link, 'a', { iterations: 1 }); await assert.rejects(() => Rec.unwrapLink(cheap, 'a'), 'an entry planted with one round of stretching is refused, so the cost cannot be lowered by the one who planted it');
});

test('a courier that holds no key can carry a network between two places only if the places name things alike: the same address, yes; two Google accounts, no', async () => {
  const copy = async (from, to) => { let n = 0; for (const name of await from.list()) { const b = await from.get(name); if (b) { await to.putNew(name, b); n++; } } return n; };
  const w = await built(4), other = S.gmail({ email: 'second-account@example.invalid' }), apiO = await listen(other.server), mkO = () => gmailCarrier(ID, { token: () => 'ok', api: apiO, fresh: 0, shard: 4000 });
  assert.equal(await copy(w.carrier(), mkO()), 10, 'every piece, copied as it is, by something that cannot open any of them: the five pieces, and the five heads that name them (each pass that wrote put one beside its piece)');
  await assert.rejects(() => w.joiner(null, mkO), (e) => e.code === 'NOT_PUBLISHED', 'a member who can reach only the second account finds nothing: the names there are for that account');
  const A = S.gmail({ email: 'same@example.invalid' }), Bm = S.gmail({ email: 'same@example.invalid' }), w2 = await world({ g: A }), apiB = await listen(Bm.server), mkB = () => gmailCarrier(ID, { token: () => 'ok', api: apiB, fresh: 0, shard: 4000 });
  for (let i = 1; i <= 4; i++) { w2.A.append('ws+', { id: `c${i}`, name: `COURIER-${i}` }); await w2.A.settle(); await w2.A.syncOnce(); }
  await copy(w2.carrier(), mkB()); const j = await w2.joiner(null, mkB); await sync(j);
  assert.deepEqual(names(j), ['COURIER-1', 'COURIER-2', 'COURIER-3', 'COURIER-4'], 'the same address on both sides: the copy reads whole');
});

test('one Gmail login shared by several teams: each team reads only its own space, any one of them can delete everyone\u2019s data, and it comes back only where the writer\u2019s device is still there', async () => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew;
  try {
    const g = S.gmail({ email: 'company@example.invalid' }), T1 = await world({ g }), T2 = await world({ g });
    for (let i = 1; i <= 4; i++) { T1.A.append('ws+', { id: `a${i}`, name: `TEAM1-${i}` }); await T1.A.settle(); await T1.A.syncOnce(); T2.A.append('ws+', { id: `b${i}`, name: `TEAM2-${i}` }); await T2.A.settle(); await T2.A.syncOnce(); }
    const a = await T1.joiner(null), b = await T2.joiner(null); await sync(a, b);
    assert.deepEqual(names(a), ['TEAM1-1', 'TEAM1-2', 'TEAM1-3', 'TEAM1-4']); assert.deepEqual(names(b), ['TEAM2-1', 'TEAM2-2', 'TEAM2-3', 'TEAM2-4'], 'two spaces, one mailbox, and neither sees the other');
    await T1.A.tidy({ force: true }); const b2 = await T2.joiner(null); await sync(b2); assert.equal(names(b2).length, 4, 'one team packing the loose messages leaves the other\u2019s readable');
    g.messages.splice(0, g.messages.length);   // a colleague on the same login tidies the mailbox by hand
    await assert.rejects(() => T1.joiner(null), (e) => e.code === 'NOT_PUBLISHED', 'every new device of every team now finds nothing');
    skew += 11 * 60 * 1000; await sync(T1.A, T2.A);
    const a2 = await T1.joiner(null), b3 = await T2.joiner(null); await sync(a2, b3); assert.equal(names(a2).length, 4); assert.equal(names(b3).length, 4, 'back, because both writers\' devices were still on');
  } finally { Date.now = realNow; }
});
