// ipfs-circle: only devices of a shared space are given to the IPFS program, what they say is taken only in plain form, and nothing of it is written in the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circle, cleanSelf, cleanPeople } from '../ipfs-circle.mjs';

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
