// Apps made in Foldbase: what a visitor enters is theirs, and the maker reads it only while they let them. Against the real relay, also behind a path and where a put costs work.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { startRelay } from '../relay.mjs';
import * as P from '../portal.mjs';
import * as Node from '../portal-node.mjs';
import * as M from '../maker.mjs';
import { relayOrigin } from '../doc-link.mjs';
import { framePage } from '../apprun.mjs';

const closers = [];
after(async () => { for (const c of closers.reverse()) await c(); });
async function relayOf(opts = {}) { const r = await startRelay({ port: 0, ...opts }); closers.push(() => r.close()); return { url: r.url, held: () => [...r.store.values()].map((b) => Buffer.from(b)), store: r.store }; }
/** the same relay under /relay, as matrix.foldbase.org has it: the address alone answers nothing */
async function behindPath() {
  const inner = await relayOf(), at = new URL(inner.url);
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith('/relay/')) { res.writeHead(403); res.end('Use the join link.'); return; }
    const out = http.request({ host: at.hostname, port: at.port, method: req.method, path: req.url.slice(6), headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    out.on('error', () => res.destroy()); req.pipe(out);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done)); closers.push(() => { server.closeAllConnections(); return new Promise((d) => server.close(d)); });
  return { ...inner, url: `http://127.0.0.1:${server.address().port}/relay` };
}
const secretOf = () => crypto.getRandomValues(new Uint8Array(32));
async function made(relay, page = { name: 'Picnic', html: '<p>hello</p>' }) { const keys = await M.newKeys(relay.url); await M.publish(keys, page); return { keys, frag: new URL(await M.appUrl(keys, 'https://app.example/')).hash }; }
async function visitor(relay, app) { const v = { secret: secretOf(), account: await Node.newAccount() }; v.seat = await Node.newSeat(app); v.account.portals.push(v.seat); v.settle = (o) => Node.settle(relay.url, v.secret, v.account, o); return v; }
const MARK = 'PRIVATE7f3a';
const seen = async (keys) => { const out = []; for (const n of await M.atDoor(keys)) { if (n.id) out.push({ id: n.id, secret: n.secret }); await M.takeNote(keys, n.note); } return [...new Map(out.map((s) => [s.id, s])).values()]; };

for (const [kind, start] of Object.entries({ 'a plain relay': relayOf, 'a relay under a path': behindPath, 'a relay that asks work': () => relayOf({ work: { warnBoxes: 0, warnFill: 0, boxBits: 8 } }) })) {
  test(`${kind}: an app is put out, used, shared, changed, and taken back`, async () => {
    const relay = await start(), { keys, frag } = await made(relay), app = await M.openApp(frag);
    assert.equal(app.html, '<p>hello</p>'); assert.equal(app.relay, relay.url);
    const v = await visitor(relay, app), id = Node.put(v.seat, 'Picnic', { Name: MARK });
    await v.settle();
    assert.deepEqual(await seen(keys), [], 'nothing is told to the maker before the visitor says so');
    assert.ok(!relay.held().some((b) => b.includes(MARK)), 'and the relay holds it locked');

    Node.share(v.seat, true); await v.settle();
    const [s] = await seen(keys); assert.ok(s);
    const first = await M.visit(keys, s); s.node = first.node;
    assert.equal(first.records[0].v.Name, MARK);
    const kept = first.sealed;
    assert.ok(!Buffer.from(kept, 'base64').includes(MARK), 'what the maker keeps is as the visitor sealed it');

    Node.put(v.seat, 'Picnic', { Name: 'changed' }, id); await v.settle();
    const second = await M.visit(keys, s);
    assert.equal(second.records[0].v.Name, 'changed');
    assert.equal(await M.openKept(keys, s, second.grant, kept), null, 'the older copy does not open with the grant there is now');

    const note = await M.write(keys, s, second.grant, { Reply: 'See you there' }); await M.say(keys, s, [note]);
    assert.ok(!JSON.stringify(note).includes('See you') && !relay.held().some((x) => x.includes('See you')), 'neither the log nor the relay holds it in the open');
    await v.settle(); assert.equal(Node.live(v.seat).find((r) => r.by).v.Reply, 'See you there'); Node.drop(v.seat, note.id);

    Node.drop(v.seat, id); await v.settle();
    assert.deepEqual((await M.visit(keys, s)).records, [], 'removed by the visitor, gone for the maker');

    Node.put(v.seat, 'Picnic', { Name: 'again' }); Node.share(v.seat, false); await v.settle();
    assert.equal(await M.visit(keys, s), null, 'taken back');
    assert.equal(Node.live(v.seat).length, 1, 'and still theirs');
    Node.share(v.seat, true); await v.settle();
    assert.equal((await M.visit(keys, s)).records[0].v.Name, 'again', 'and given again, if they like');

    Node.giveUp(v.account, v.seat); await v.settle();
    assert.equal(await M.visit(keys, s), null); assert.equal(v.account.portals.length, 0); assert.equal(v.account.ending.length, 0);
  });
}

/** a clinic's app with one patient who lets it read: what each of them holds */
async function clinic() {
  const relay = await relayOf(), { keys, frag } = await made(relay, { name: 'Clinic', html: '<p>records</p>' }), app = await M.openApp(frag), v = await visitor(relay, app);
  Node.put(v.seat, 'About me', { Allergy: 'penicillin' }); Node.share(v.seat, true); await v.settle(); const [s] = await seen(keys); s.node = (await M.visit(keys, s)).node;
  return { relay, keys, app, v, s, now: () => M.visit(keys, s), write: async (x, t = 'Visit') => { const n = await M.write(keys, s, (await M.visit(keys, s)).grant, x, t); await M.say(keys, s, [n]); return n; } };
}
test('what a clinic writes about a patient becomes the patient\u2019s: they can delete it, and then nothing the clinic kept opens it', async () => {
  const { keys, v, s, now, write } = await clinic(), before = await now(), n = await write({ Note: MARK }); const log = [n];
  assert.equal((await M.openNote(before.grant, s, n)).Note, MARK, 'read by the clinic before the patient has opened it, while it is let');
  await v.settle(); let c = await now(); const r = c.records.find((x) => x.id === n.id); assert.equal(r.v.Note, MARK); assert.equal(r.t, 'Visit'); assert.equal(r.ours, true); assert.deepEqual(M.waiting(log, c.has), []); const keptThen = c.sealed;
  Node.drop(v.seat, n.id); await v.settle(); c = await now();
  assert.ok(!c.records.some((x) => x.id === n.id)); assert.equal(await M.openNote(c.grant, s, n), null, 'the clinic\u2019s own log does not open it'); assert.equal(await M.openKept(keys, s, c.grant, keptThen), null, 'nor does the copy it kept of the record');
  await M.say(keys, s, [n]); await v.settle(); assert.ok(!Node.live(v.seat).some((x) => x.id === n.id), 'and it cannot be put back'); assert.deepEqual(M.waiting(log, (await now()).has), []);
  assert.equal(c.records.find((x) => x.t === 'About me').v.Allergy, 'penicillin', 'the rest is as it was');
});
test('and not the other way: a clinic cannot take out, change or hold on to anything in a patient\u2019s record', async () => {
  const { keys, v, s, now, write } = await clinic(), n = await write({ Note: 'first' }); await v.settle();
  await M.say(keys, s, []); await v.settle(); assert.equal(Node.live(v.seat).length, 2, 'taken out of the clinic\u2019s list, it stays in the record');
  const other = { id: n.id, t: 'Visit', v: { Note: 'rewritten' }, at: Date.now() + 1e6 }; other.by = await P.signNote(keys.sign.priv, s.id, other); await M.say(keys, s, [{ to: P.b64(await P.sealTo(s.node.box, `${s.id}|note`, other)) }]); await v.settle();
  assert.equal(v.seat.records[n.id].v.Note, 'first', 'nor is it written over, by the same name');
  const own = Object.keys(v.seat.records).find((id) => !v.seat.records[id].by), over = { id: own, t: 'About me', v: { Allergy: 'none' }, at: Date.now() + 1e6 }; over.by = await P.signNote(keys.sign.priv, s.id, over); await M.say(keys, s, [{ to: P.b64(await P.sealTo(s.node.box, `${s.id}|note`, over)) }]); await v.settle(); assert.equal(v.seat.records[own].v.Allergy, 'penicillin', 'what the patient wrote least of all');
  const c = await now(), late = await M.write(keys, s, c.grant, { Note: 'not opened yet' }); Node.share(v.seat, false); await v.settle(); assert.equal(await now(), null); await M.turnOff(keys); await v.settle(); assert.equal(Node.live(v.seat).length, 2, 'the app gone, the patient has it all');
  Node.share(v.seat, true); await v.settle(); assert.equal(await M.openNote((await now()).grant, s, late), null, 'what was never delivered does not open under a later permission');
});
test('a note is the clinic\u2019s only by its signature, and is for one patient', async () => {
  const { keys, v, s, now, write } = await clinic(), n = await write({ Note: 'true' }); await v.settle();
  v.seat.records = { ...v.seat.records, ffffffffffffffff: { t: 'Visit', v: { Note: 'made up' }, at: 5, by: v.seat.records[n.id].by } }; v.seat.k = P.random(32); await v.settle();
  const c = await now(); assert.equal(c.records.find((r) => r.id === n.id).ours, true); assert.equal(c.records.find((r) => r.v.Note === 'made up').ours, undefined);
  const note = { ...v.seat.records[n.id], id: n.id }; assert.equal(await P.writtenBy(keys.sign.pub, s.id, note), true); assert.equal(await P.writtenBy(keys.sign.pub, 'another seat', note), false);
  Node.put(v.seat, 'Visit', { Note: 'mine now' }, n.id); await v.settle(); assert.equal((await now()).records.find((r) => r.id === n.id).ours, undefined, 'changed by the patient, it is no longer the clinic\u2019s word');
});
test('what was written while the patient was away is there when they come, on whichever device, once', async () => {
  const { relay, keys, v, s, now } = await clinic(), g = (await now()).grant, a = await M.write(keys, s, g, { Note: 'one' }), b = await M.write(keys, s, g, { Note: 'two' }); await M.say(keys, s, [a, b]);
  const second = { secret: v.secret, account: await Node.loadAccount(relay.url, v.secret) }; await Node.settle(relay.url, second.secret, second.account); Node.drop(v.seat, a.id); await v.settle(); await v.settle(); await Node.settle(relay.url, second.secret, second.account);
  for (const x of [v.account, second.account]) assert.deepEqual(Node.live(x.portals[0]).filter((r) => r.by).map((r) => r.v.Note).sort().join(), Node.live(v.seat).filter((r) => r.by).map((r) => r.v.Note).sort().join()); assert.ok(Node.live(v.seat).some((r) => r.v.Note === 'two'));
});
test('a relay that asks work is paid by the visitor and by the maker', async () => {
  const relay = await relayOf({ work: { warnBoxes: 0, warnFill: 0, boxBits: 8 } }), real = globalThis.fetch; let asked = 0;
  globalThis.fetch = async (...a) => { const r = await real(...a); if (r.status === 428) asked++; return r; };
  try { const { frag } = await made(relay), before = asked; assert.ok(before > 0); const v = await visitor(relay, await M.openApp(frag)); Node.put(v.seat, 't', { a: 1 }); await v.settle(); assert.ok(asked > before); } finally { globalThis.fetch = real; }
});

test('without a connection nothing is lost, and it is settled later', async () => {
  const relay = await relayOf(), { keys, frag } = await made(relay), v = await visitor(relay, await M.openApp(frag));
  Node.put(v.seat, 't', { a: 1 }); Node.share(v.seat, true);
  await assert.rejects(v.settle({ fetcher: async () => { throw new Error('down'); } }), (e) => e.code === 'offline');
  assert.equal(Node.live(v.seat).length, 1);
  await v.settle(); const [s] = await seen(keys);
  assert.equal((await M.visit(keys, s)).records.length, 1);
  // the connection goes in the middle of taking it back: wherever it stops, the next time finishes it
  for (let cut = 0; cut < 6; cut++) {
    Node.share(v.seat, false); let n = 0;
    await v.settle({ fetcher: (...a) => { if (n++ >= cut) throw new Error('down'); return fetch(...a); } }).catch(() => {});
    await v.settle(); assert.equal(await M.visit(keys, s), null, `cut after ${cut}`);
    Node.share(v.seat, true); await v.settle(); assert.equal((await M.visit(keys, s)).records.length, 1);
  }
});

test('two devices of one visitor become one, and a removal on one is a removal on both', async () => {
  const relay = await relayOf(), { keys, frag } = await made(relay), v = await visitor(relay, await M.openApp(frag));
  const a = Node.put(v.seat, 't', { n: 'a' }); Node.share(v.seat, true); await v.settle();
  const other = await Node.loadAccount(relay.url, v.secret), seat2 = Node.seatOf(other, v.seat.app);
  Node.put(seat2, 't', { n: 'b' }); Node.drop(seat2, a); await Node.settle(relay.url, v.secret, other);
  Node.put(v.seat, 't', { n: 'c' }); await v.settle(); await Node.settle(relay.url, v.secret, other);
  for (const s of [v.seat, seat2]) assert.deepEqual(Node.live(s).map((r) => r.v.n).sort(), ['b', 'c']);
  const [s] = await seen(keys);
  assert.deepEqual((await M.visit(keys, s)).records.map((r) => r.v.n).sort(), ['b', 'c']);
  // a device that has only just signed in, and has put nothing there itself, can still take it back
  const third = await Node.loadAccount(relay.url, v.secret), seat3 = Node.seatOf(third, v.seat.app); assert.equal(seat3.out, undefined);
  Node.share(seat3, false); await Node.settle(relay.url, v.secret, third); assert.equal(await M.visit(keys, s), null, 'taken back by the third device');
  await Node.settle(relay.url, v.secret, other); Node.share(seat2, true); await Node.settle(relay.url, v.secret, other); assert.ok(await M.visit(keys, s));
  Node.share(seat2, false); await Node.settle(relay.url, v.secret, other); await v.settle();
  assert.equal(v.seat.shared, false); assert.equal(await M.visit(keys, s), null);
});

test('only the maker changes an app, and turning it off takes nothing from a visitor', async () => {
  const relay = await relayOf(), { keys, frag } = await made(relay), app = await M.openApp(frag), v = await visitor(relay, app);
  Node.put(v.seat, 't', { a: 1 }); await v.settle();
  await M.publish(keys, { name: 'Picnic', html: '<p>new</p>' }); assert.equal((await M.openApp(frag)).html, '<p>new</p>');
  // somebody with the link and a signature of their own, over the same name
  const print = P.hex(P.unb64u(app.link).subarray(32, 64)), at = await P.nameFor('app', print);
  const evil = await P.newSignKeys(), read = P.hex(P.unb64u(app.link).subarray(0, 32));
  const forged = await P.signed(evil.priv, at, await P.lockWith(read, at, { v: 1, name: 'x', html: 'evil', sign: evil.pub, box: app.box, door: app.door }));
  await assert.rejects(M.openApp(frag, { fetcher: async () => new Response(forged) }), (e) => e.code === 'forged');
  const keptSign = await P.signed(evil.priv, at, await P.lockWith(read, at, { v: 1, name: 'x', html: 'evil', sign: keys.sign.pub, box: app.box, door: app.door }));
  await assert.rejects(M.openApp(frag, { fetcher: async () => new Response(keptSign) }), (e) => e.code === 'forged');
  await M.turnOff(keys); await assert.rejects(M.openApp(frag), (e) => e.code === 'off');
  await v.settle(); assert.equal(Node.live(v.seat).length, 1);
});

test('a visitor cannot take another\u2019s note from the door, and two apps cannot tell that one person uses both', async () => {
  const relay = await relayOf(), one = await made(relay), two = await made(relay), app = await M.openApp(one.frag), v = await visitor(relay, app);
  Node.put(v.seat, 't', { a: 1 }); Node.share(v.seat, true);
  const second = await Node.newSeat(await M.openApp(two.frag)); Node.put(second, 't', { a: 1 }); Node.share(second, true); v.account.portals.push(second);
  await v.settle();
  const stranger = { ...one.keys, keep: (await M.newKeys(relay.url)).keep }, note = (await M.atDoor(one.keys))[0].note;
  await M.takeNote(stranger, note).catch(() => {});
  assert.equal((await M.atDoor(one.keys)).length, 1, 'still there for the maker');
  const [a] = await seen(one.keys), [b] = await seen(two.keys), A = await M.visit(one.keys, a), B = await M.visit(two.keys, b);
  const words = (x) => JSON.stringify(x).match(/[\w+/=-]{20,}/g), shared = words([a, A.node, A.grant]).filter((w) => words([b, B.node, B.grant]).includes(w));   // regex-ok: keys and ids
  assert.deepEqual(shared, []);
});

test('the log: what goes out is what the owner wrote; the publishing of others is not', () => {
  const owns = (e) => e.agent === 'me', E = (op, body, agent = 'me') => ({ op, body, agent });
  const entries = [E('madeapp=', { id: 'a', name: 'A', html: 'x', live: true }), E('madeapp=', { id: 'a', name: 'B', html: 'evil', live: true }, 'guest'), E('madeapp=', { id: 'a', name: 'A2', html: 'draft' }), E('pdata=', { id: 'a:s', app: 'a', who: 'seal', sealed: 'z', at: 1 }), E('pdata=', { id: 'a:g', app: 'a', who: 'seal', sealed: 'z', at: 1 }, 'guest')];
  const f = M.foldApps(entries, { owns });
  assert.equal(f.apps.get('a').name, 'A2'); assert.equal(f.apps.get('a').live.name, 'A'); assert.deepEqual([...f.seats.get('a').keys()], ['a:s']);
  assert.equal(M.foldApps([...entries, E('madeapp=', { id: 'a', off: true }, 'guest')], { owns }).apps.get('a').live, null, 'anybody may turn it off');
});

test('a stranger\u2019s input comes in only as plain values, and so many', () => {
  const big = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`r${i}`, { t: 't', at: i, v: { a: 1 } }]));
  assert.equal(M.recordsIn({ records: big }).length, 5000);
  const [r] = M.recordsIn({ records: { a: { t: 't', at: 1, v: { s: 'x'.repeat(30000), o: { deep: 1 }, f: { name: 'a.png', data: 'javascript:alert(1)' }, n: null } } } });
  assert.equal(r.v.s.length, 20000); assert.equal(typeof r.v.o, 'string'); assert.equal(typeof r.v.f, 'string'); assert.equal(r.v.n, '');
  for (const bad of [null, {}, { records: 3 }, { records: { a: null, b: { v: 2 } } }]) assert.deepEqual(M.recordsIn(bad), []);
});

test('a template\u2019s words are words', () => {
  const html = M.pageFor({ title: '<script>1</script>', line: '"><img src=x>', send: '</button>', color: 'red;}', fields: [{ n: '"><b>', t: 'choice', of: ['</select>'] }] });
  for (const no of ['<script>1', '<img', 'red;}', '<b>', '</select></option>']) assert.ok(!html.includes(no), no);
  for (const t of M.TEMPLATES) { const h = M.pageFor(t.spec); for (const f of t.spec.fields) assert.ok(h.includes(`name="${f.n}"`), `${t.id}: ${f.n}`); }
  assert.equal(M.inkOn('#ffffff'), '#000000'); assert.equal(M.inkOn('#102030'), '#ffffff');
});

test('the frame page is the one apprun.mjs makes now (node tools/use-frame.mjs)', () => assert.equal(fs.readFileSync(new URL('../use-frame.html', import.meta.url), 'utf8'), framePage() + '\n'));

test('what the maker fills in about a person has named questions, each once; it goes with the app in the log and never to the page', () => {
  const rec = M.TEMPLATES.find((t) => t.about), owns = () => true, about = { name: ' ', fields: [{ n: 'A ', t: 'text' }, { n: 'A', t: 'long' }, { n: '', t: 'text' }] };
  assert.deepEqual(M.aboutOf({ about }), { name: 'Note', fields: [{ n: 'A', t: 'text' }] }); for (const no of [{}, { about: null }, { about: { fields: 'x' } }]) assert.equal(M.aboutOf(no), null);
  const app = { id: 'a', name: 'x', spec: rec.spec, about: rec.about }; assert.deepEqual(M.foldApps([{ op: 'madeapp=', body: app }], { owns }).apps.get('a').about, rec.about); assert.ok(!M.htmlOf(app).includes(rec.about.fields[0].n));
});

test('a relay keeps its path', () => {
  for (const [given, want] of [['https://matrix.foldbase.org/relay', 'https://matrix.foldbase.org/relay'], ['https://matrix.foldbase.org/relay/', 'https://matrix.foldbase.org/relay'], ['https://r.example/', 'https://r.example'], ['https://r.example', 'https://r.example'], ['http://127.0.0.1:81/a/b', 'http://127.0.0.1:81/a/b']]) assert.equal(relayOrigin(given), want);
});
