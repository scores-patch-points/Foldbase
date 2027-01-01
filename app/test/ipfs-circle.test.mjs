// ipfs-circle: only devices of a shared space are given to the IPFS program, what they say is taken only in plain form, and nothing of it is written in the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circle, cleanSelf, cleanPeople, sealSelf, openSelf } from '../ipfs-circle.mjs';
import { generateKey, signBytes, verifyBytes, usePure } from '../vendor/pharos/identity-pure.mjs';
usePure();

const P = (c) => `12D3KooW${c.repeat(44)}`, dev = (c) => c.repeat(64);
/** two or more devices and the live lines between them; `in_`: who is in the space */
function room(...names) {
  const in_ = new Set(names), ears = new Map(), log = [];
  const space = (me) => ({ log, members: () => [...in_].map((n) => ({ pub: dev(n), id: dev(n).slice(0, 8), self: n === me })), append: (...a) => log.push(a),
    live: { send: (note) => { let n = 0; for (const [who, f] of ears) if (who !== me) { f({ peer: dev(me).slice(0, 8), tab: 't', note: JSON.parse(JSON.stringify(note)) }); n++; } return n; }, on: (f) => { ears.set(me, f); return () => ears.delete(me); } } });
  const program = (c, at) => { const p = { people: [], asked: 0, ask: async (l) => { p.asked++; if (l) p.people = l; return { peer: P(c), at, people: p.people }; } }; return p; };
  return { in_, log, space, program, ears };
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

test('two devices of a space learn each other, one who leaves is given to the program no more, and the log holds nothing of it', async () => {
  const r = room('a', 'b'), pa = r.program('A', ['/ip4/192.168.1.2/tcp/4001/p2p/' + P('A'), '/ip4/127.0.0.1/tcp/4001']), pb = r.program('B', ['/ip4/9.9.9.9/udp/4001/quic-v1']), A = circle(r.space('a'), pa.ask), B = circle(r.space('b'), pb.ask);
  await A.tick(); await B.tick(); await settle();
  assert.deepEqual(pa.people, [{ dev: dev('b'), peer: P('B'), at: ['/ip4/9.9.9.9/udp/4001/quic-v1'] }]); assert.deepEqual(pb.people, [{ dev: dev('a'), peer: P('A'), at: ['/ip4/192.168.1.2/tcp/4001'] }]); assert.deepEqual(r.log, []);
  const n = pa.asked; await settle(); assert.equal(pa.asked, n, 'they do not go on answering each other');
  r.in_.delete('b'); await A.tick(); assert.deepEqual(pa.people, []); A.stop(); B.stop();
});
test('one who is not in the space is not taken, whatever they say; and what was kept is there again after a restart', async () => {
  const r = room('a', 'b'), pa = r.program('A', []); pa.people = [{ dev: dev('b'), peer: P('B'), at: ['/ip4/9.9.9.9/tcp/1'] }, { dev: dev('c'), peer: P('C'), at: [] }]; const A = circle(r.space('a'), pa.ask);
  r.space('d').live.send({ k: 'ipfs', peer: P('D'), at: [], dev: dev('b') }); await A.tick(); await settle(); assert.deepEqual(pa.people.map((p) => p.peer), [P('B')]);
});
test('a program that does not answer is said, and asked again at the next round', async () => {
  const r = room('a', 'b'); let down = true; const p = r.program('A', []), A = circle(r.space('a'), async (l) => (down ? { error: 'IPFS: no' } : p.ask(l))); await assert.rejects(A.tick(), /IPFS: no/); down = false; await A.tick();
});
test('only a plain identity and plain addresses elsewhere are taken', () => {
  for (const x of [null, 1, {}, { peer: 'x y' }, { peer: '../' + P('A') }]) assert.equal(cleanSelf(x), null);
  const bad = ['/dns4/evil.example/tcp/1', '/ip4/127.0.0.1/tcp/5001', '/ip4/0.0.0.0/tcp/1', '/ip6/::1/tcp/1', '/ip6/fe80::1/tcp/1', '/unix/tmp/x', '/ip4/1.2.3.4/tcp/1/http', '/ip4/1.2.3.4/tcp/4/p2p/X/p2p-circuit/p2p/Y', 7, null, '/ip4/224.0.0.1/tcp/1'];
  assert.deepEqual(cleanSelf({ peer: P('A'), at: [...bad.slice(0, 7), ...bad.slice(8), '/ip4/10.0.0.2/tcp/9', '/ip6/2a01:4f8::1/udp/9/quic-v1', '/ip4/10.0.0.2/tcp/9'] }).at, ['/ip4/10.0.0.2/tcp/9', '/ip6/2a01:4f8::1/udp/9/quic-v1']);
  assert.equal(cleanSelf({ peer: P('A'), at: Array.from({ length: 50 }, (_, i) => `/ip4/10.0.0.${i}/tcp/1`) }).at.length, 8);
  assert.deepEqual(cleanPeople([{ dev: 'no', peer: P('A') }, { peer: P('A') }, 'x']), []); assert.deepEqual(cleanPeople('x'), []);
});

/** devices with no live line, and a relay that keeps a drop until it is taken */
function apart(n) {
  const K = Array.from({ length: n }, () => generateKey()), shelf = new Map(), in_ = new Set(K.map((k) => k.pub)), enc = (t) => new TextEncoder().encode(t), log = [];
  const space = (k) => ({ log, members: () => [...in_].map((pub) => ({ pub, id: pub.slice(0, 8), self: pub === k.pub })), live: { send: () => 0, on: () => () => {} }, append: (...a) => log.push(a), signStatement: (t) => signBytes(k.priv, enc(t)),
    videoAuth: () => ({ pub: k.pub, space: 'the space', counts: (p) => in_.has(p), verify: (p, t, sig) => { try { return verifyBytes(p, enc(t), sig); } catch { return false; } } }),
    signal: (label) => ({ put: async (b) => { if (shelf.has(label)) throw new Error('409'); shelf.set(label, b); }, take: async () => { const b = shelf.get(label) || null; shelf.delete(label); return b; } }) });
  return { K, shelf, in_, space, log };
}
test('two people with no live line between their devices learn each other by a drop, and it is not left or asked for at every round', async () => {
  const r = apart(2), [a, b] = r.K; let t = 1e12; const now = () => t, prog = (c) => { const p = { people: [], ask: async (l) => { if (l) p.people = l; return { peer: P(c), at: ['/ip4/9.9.9.9/tcp/4001'], people: p.people }; } }; return p; }, pa = prog('A'), pb = prog('B'), A = circle(r.space(a), pa.ask, { now }), B = circle(r.space(b), pb.ask, { now });
  await A.tick(); await B.tick(); assert.deepEqual(pb.people.map((p) => p.peer), [P('A')]); t += 60_000; await A.tick(); assert.deepEqual(pa.people, [], 'not asked again so soon'); t += 4 * 60_000; await A.tick(); assert.deepEqual(pa.people.map((p) => p.peer), [P('B')]); assert.deepEqual(r.log, []);
  const n = r.shelf.size; r.shelf.clear(); t += 5 * 60_000; await A.tick(); assert.equal(r.shelf.size, 0, `one that was heard is left alone for a while (${n})`);
});
test('a drop forged by another holder of the space key, meant for another device, from another space, or old, is not taken', async () => {
  const r = apart(3), [a, b, c] = r.K, me = { peer: P('A'), at: [] }, good = await sealSelf(r.space(a), b.pub, me); assert.equal((await openSelf(r.space(b), a.pub, good)).peer, P('A'));
  assert.equal(await openSelf(r.space(b), a.pub, await sealSelf(r.space(c), b.pub, me)), null); assert.equal(await openSelf(r.space(c), a.pub, good), null); assert.equal(await openSelf(r.space(b), a.pub, good, Date.now() + 3600_000), null);
  const sp = r.space(b), other = { ...sp, videoAuth: () => ({ ...sp.videoAuth(), space: 'another' }) }; assert.equal(await openSelf(other, a.pub, good), null); assert.equal(await openSelf(sp, a.pub, new TextEncoder().encode('{}')), null);
  const bent = JSON.parse(new TextDecoder().decode(good)); bent.body = bent.body.replace(P('A'), P('Z')); assert.equal(await openSelf(sp, a.pub, new TextEncoder().encode(JSON.stringify(bent))), null); r.in_.delete(a.pub); assert.equal(await openSelf(sp, a.pub, good), null, 'nor from one who was taken out');
});

test('with the real engine and a real relay: a person and the one they let in learn each other with no straight connection on, and it is in nobody\'s log', { timeout: 60000 }, async () => {
  const fs = await import('node:fs'), { openSpace } = await import('../engine.mjs'), { startRelay } = await import('../relay.mjs'), B = await import('../vendor/pharos/browser-store.mjs');
  const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), rl = await startRelay({ port: 0 }), open = (o) => openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, iterations: 1000, ...o });
  const a = await open({ passphrase: 'pw' }), link = await a.share({ routes: [`relay:${rl.url}`] }); await a.settle(); const b = await open({ join: link, passphrase: 'pw2' });
  try {
    for (let i = 0; i < 3; i++) for (const s of [a, b]) await s.syncOnce(); assert.equal(a.directOn, false);
    let t = Date.now(); const now = () => t, prog = (c) => { const p = { people: [], ask: async (l) => { if (l) p.people = l; return { peer: P(c), at: ['/ip4/9.9.9.9/tcp/4001'], people: p.people }; } }; return p; }, pa = prog('A'), pb = prog('B'), A = circle(a, pa.ask, { now }), C = circle(b, pb.ask, { now });
    await A.tick(); await C.tick(); t += 5 * 60_000; await A.tick(); assert.deepEqual([pa.people, pb.people].map((l) => l.map((p) => p.peer)), [[P('B')], [P('A')]]); assert.equal(pa.people[0].dev, b.devicePub);
    assert.equal(JSON.stringify([...a.view(), ...b.view()]).includes('9.9.9.9'), false); assert.throws(() => a.signStatement(`foldbase-ipfs/1\n${'a'.repeat(64)}\n${b.devicePub}`));
  } finally { a.close(); b.close(); await rl.close(); }
});
