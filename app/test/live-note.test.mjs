// A live note by a relay's socket (live-note.mjs, relay-push.mjs): who hears it, who cannot make one, and that nothing of it stays or can be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { liveNotes } from '../live-note.mjs';
import { pushHub } from '../relay-push.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), spaces = [], relays = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, syncMs: 200, ...extra }); spaces.push(s); return s; };
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(30); } return false; };

test('three people with only a relay between them hear each other; somebody in another Foldbase on the same relay hears nothing; the relay keeps nothing and reads nothing', async () => {
  const r = await startRelay({ port: 0 }), route = [`relay:${r.url}`], kept = () => JSON.stringify([...(r.boxes || new Map())].map(([k, v]) => [k, v.size])); relays.push(r);
  const seen = [], real = globalThis.WebSocket; globalThis.WebSocket = class extends real { constructor(u) { super(u); this.addEventListener('message', (e) => seen.push(String(e.data))); } };
  try {
    const A = await open(); A.append('ws+', { id: 'w', name: 'W' }); const link = await A.share({ routes: route }), L = [A, await open({ join: link }), await open({ join: link })], X = await open(); X.append('ws+', { id: 'w', name: 'X' }); await X.share({ routes: route });
    assert.ok(await until(() => [...L, X].every((s) => s.live.relays() === 1)), 'every socket is open'); await until(() => L.every((s) => s.devices().length >= 3));
    const got = [...L, X].map(() => []); [...L, X].forEach((s, i) => s.live.on((m) => got[i].push(m))); const before = kept();
    L[1].live.send({ k: 'doc', doc: 'd1', s: 'in', name: 'Bea-secret-word' }); assert.ok(await until(() => got[0].length && got[2].length)); await sleep(200);
    assert.deepEqual([got[0][0].note.name, got[2][0].note.name, got[0][0].peer], ['Bea-secret-word', 'Bea-secret-word', L[1].nodeId.slice(2)]); assert.equal(got[1].length, 0, 'not back to the one who said it'); assert.equal(got[3].length, 0, 'another Foldbase');
    assert.equal(kept(), before); const wire = seen.filter((x) => x[0] === 'L'); assert.ok(wire.length >= 2 && !wire.some((x) => x.includes('Bea') || Buffer.from(x.slice(1), 'base64').toString('latin1').includes('Bea')));
  } finally { globalThis.WebSocket = real; }
});

const key = await N.importKey('11'.repeat(32)), who = () => I.generate ? I.generate() : I.keyPair(), hexId = (p) => p.slice(0, 8);
const end = (k, tab, members, extra = {}) => liveNotes({ pub: k.pub, tab, sealer: N.liveSealer(key), sign: (b) => I.signBytes(k.priv, b), verify: (p, b, s) => I.verifyBytes(p, b, s), member: (p) => (members.includes(p) ? hexId(p) : null), ...extra });
test('nobody speaks as another, a stranger is not heard, an old note does not count twice, a changed one not at all, and every note is one size', async () => {
  const make = Object.values(I).find((f) => typeof f === 'function' && /^(newIdentity|generate|makeKey|keypair|newKey|create)/i.test(f.name)); assert.ok(make, Object.keys(I).join()); const a = await make(), b = await make(), m = await make(), all = [a.pub, b.pub];
  let t = 1e12; const A = end(a, 't1', all, { now: () => t }), B1 = end(b, 't1', all, { now: () => t }), one = await A.pack({ k: 'doc', doc: 'x' }), two = await A.pack({ k: 'doc', doc: 'x'.repeat(200) });
  assert.equal(one.length, two.length); assert.ok(one.length <= 1000, String(one.length)); assert.equal(await A.pack({ x: 'y'.repeat(900) }), null);
  assert.deepEqual(await B1.open(one), { peer: hexId(a.pub), tab: 't1', note: { k: 'doc', doc: 'x' } }); assert.equal(await B1.open(one), null, 'played again');
  assert.ok(await B1.open(two)); assert.equal(await B1.open(one), null); const bad = Buffer.from(await A.pack({ k: 'doc' }), 'base64'); bad[bad.length - 5] ^= 1; assert.equal(await B1.open(bad.toString('base64')), null);
  assert.equal(await B1.open(await end(m, 't1', all, { now: () => t }).pack({ k: 'doc' })), null, 'a stranger with the key');
  const liar = liveNotes({ pub: a.pub, tab: 't9', sealer: N.liveSealer(key), sign: (x) => I.signBytes(m.priv, x), verify: () => true, member: () => 'x', now: () => t }); assert.equal(await B1.open(await liar.pack({ k: 'doc' })), null, 'speaking as Ada');
  const late = await A.pack({ k: 'doc' }); t += 11 * 60 * 1000; assert.equal(await end(b, 't2', all, { now: () => t }).open(late), null, 'an old one'); assert.equal(await B1.open('L!!'), null);
});
test('one who sends too fast is cut to size, and one who sends something else than a note is not passed on', async () => {
  const r = await startRelay({ port: 0 }); relays.push(r); const { passFor } = await import('../keys/def-ground/box.mjs'), url = r.url.replace('http', 'ws') + '/watch', pass = await passFor('22'.repeat(32), r.url);
  const sock = async () => { const w = new WebSocket(url), got = []; await new Promise((y) => { w.onopen = y; }); w.onmessage = (e) => got.push(e.data); w.send(JSON.stringify({ pass })); assert.ok(await until(() => got.includes('ok'))); return { w, got }; };
  const a = await sock(), b = await sock(); a.w.send('L<script>'); for (let i = 0; i < 200; i++) a.w.send('LAAAA'); await sleep(300); const n = b.got.filter((x) => x === 'LAAAA').length; assert.ok(n >= 25 && n <= 40, String(n)); assert.ok(!b.got.some((x) => x.includes('<'))); assert.equal(a.w.readyState, 1); a.w.close(); b.w.close();
  assert.ok(pushHub);
});
