// A person's own network over WireGuard, the parts that need no administrator: who is in it, what each may say, the pair's secret, where two meet, the meeting point, and what is handed to the administrator's part.
// What would show it wrong: a device speaking for another; a pair connected with half a secret; two ends trying different hubs in one turn; a stranger moving a pair's packets; anything but the closed forms reaching a program.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as W from '../wire.mjs';
import { wireRelay, HANDSHAKES } from '../wire-relay.mjs';
import { newWireKey } from '../wire-end.mjs';
import { runProgram, linux, mac, carry, readPlan, nftText, pfText, STALE_MS } from '../wire-up.mjs';
import { generateKey, signBytes, usePure } from '../../vendor/pharos/identity-pure.mjs';
import { blake2s } from '../../vendor/pharos/vendor/noble-pq/hashes/blake2.js';

usePure();
const enc = (s) => new TextEncoder().encode(s), acct = 'a'.repeat(64), closers = []; after(async () => { for (const c of closers.reverse()) await c(); });
const folder = () => { const d = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'wire-')); closers.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const device = () => { const k = generateKey(), w = newWireKey(); return { pub: k.pub, wg: w, sign: (t) => signBytes(k.priv, enc(t)) }; };
const cardOf = (d, o = {}) => W.makeCard(acct, { device: d.pub, wg: d.wg.pub, at: 1, listen: 51820, lan: [], hub: null, halves: {}, ...o }, d.sign);
const until = async (f, ms = 3000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); } return null; };
/** two behind routers and two hubs */
function family() {
  const [a, b, h1, h2] = [device(), device(), device(), device()], cards = new Map();
  for (const [h, host] of [[h1, '192.0.2.1'], [h2, 'hub.example']]) cards.set(h.pub, cardOf(h, { hub: { host, pairs: W.portsFor([a.pub, b.pub]) } }));
  cards.set(a.pub, cardOf(a, { lan: ['192.168.1.5'] })); cards.set(b.pub, cardOf(b, { lan: ['10.0.0.7', '192.168.1.6'] }));
  const secrets = new Map([a, b, h1, h2].map((d) => [d.pub, newWireKey().pub])); return { a, b, h1, h2, cards, secrets };
}
const planFor = (F, d = F.a, o = {}) => W.plan({ acct, me: d.pub, privateKey: d.wg.priv, cards: F.cards, secrets: F.secrets, open: ['22'], ...o });

test('a card is its own device\u2019s word, for one account; anything changed in it and nothing was said', () => {
  const a = device(), b = device(), c = cardOf(a, { lan: ['192.168.1.5'] });
  assert.ok(W.readCard(acct, a.pub, c)); assert.ok(W.readCard(acct, a.pub, JSON.parse(JSON.stringify(c))));
  assert.equal(W.readCard('b'.repeat(64), a.pub, c), null); assert.equal(W.readCard(acct, b.pub, { ...c, device: b.pub }), null); assert.equal(W.readCard(acct, b.pub, c), null);
  for (const o of [{ wg: b.wg.pub }, { at: 2 }, { lan: ['192.168.1.6'] }, { listen: 1 }, { hub: { host: 'x.example', pairs: {} } }, { halves: { x: 1 } }]) assert.equal(W.readCard(acct, a.pub, { ...c, ...o }), null, JSON.stringify(o));
  for (const o of [{ lan: ['8.8.8.8'] }, { lan: ['10.0.0.1\nPostUp = x'] }, { wg: 'x' }, { hub: { host: '-x', pairs: {} } }, { hub: { host: 'a b', pairs: {} } }, { listen: 0 }]) assert.equal(W.readCard(acct, a.pub, cardOf(a, o)), null, `signed and still refused: ${JSON.stringify(o)}`);
  for (const junk of [null, 1, 'x', [], {}]) assert.equal(W.readCard(acct, a.pub, junk), null);
});
test('an address comes from the key: the same everywhere, another in another account, all in one private network', () => {
  const [a, b] = [device(), device()], x = W.addressOf(acct, a.pub); assert.ok(W.isAddress(x)); assert.equal(x, W.addressOf(acct, a.pub)); assert.notEqual(x, W.addressOf(acct, b.pub));
  assert.equal(x.slice(0, 14), W.addressOf(acct, b.pub).slice(0, 14)); assert.notEqual(x.slice(0, 14), W.addressOf('b'.repeat(64), a.pub).slice(0, 14)); assert.equal(W.netOf(acct).slice(0, 14), x.slice(0, 14));
});
test('the pair\u2019s secret is the same from both ends and needs both halves; a half sent for another pair is refused', () => {
  const [a, b, c] = [device().pub, device().pub, device().pub], ha = W.newHalf(), hb = W.newHalf(), s = W.pairSecret(acct, a, ha, b, hb);
  assert.ok(W.isKey(s)); assert.equal(s, W.pairSecret(acct, b, hb, a, ha)); assert.notEqual(s, W.pairSecret(acct, a, W.newHalf(), b, hb)); assert.notEqual(s, W.pairSecret(acct, a, ha, b, W.newHalf()));
  const t = W.halfText(acct, a, b, ha); assert.equal(W.halfFrom(t, acct, a, b), ha); assert.equal(W.halfFrom(t, acct, b, a), null); assert.equal(W.halfFrom(t, acct, a, c), null); assert.equal(W.halfFrom(t, 'b'.repeat(64), a, b), null); assert.equal(W.halfFrom('junk', acct, a, b), null);
});
test('a device with no secret yet is not connected, and two that say one key are both left out', () => {
  const F = family(); F.secrets.delete(F.b.pub); assert.ok(!planFor(F).peers.some((p) => p.device === F.b.pub)); assert.equal(planFor(F).peers.length, 2);
  F.cards.set(F.h2.pub, cardOf(F.h2, { wg: F.h1.wg.pub })); assert.deepEqual(planFor(F).peers, []); assert.equal(W.planProblem(planFor(F)), null);
});
test('both ends try the same hub in the same turn, every hub gets its turn, and a hub is reached where it is', () => {
  const F = family(), ab = W.meetings(F.a.pub, F.b.pub, F.cards), ba = W.meetings(F.b.pub, F.a.pub, F.cards); assert.equal(ab.length, 3); assert.equal(ba.length, 3);
  const seen = new Set(); for (let i = 0; i < 12; i++) { const now = i * W.SLOT_MS + 5, x = W.tryAt(ab, now), y = W.tryAt(ba, now); if (i % 3) { assert.equal(x, y); seen.add(x); } else { assert.match(x, /^(10|192)\./); assert.equal(y, '192.168.1.5:51820'); } }
  assert.equal(seen.size, 2); assert.deepEqual(W.meetings(F.a.pub, F.h1.pub, F.cards), [['192.0.2.1:51820']]); assert.deepEqual(W.meetings(F.h1.pub, F.a.pub, F.cards), []); assert.equal(W.tryAt([], 1), null); assert.equal(W.tryAt([[]], 1), null);
});
test('a hub\u2019s ports: one for each pair, kept when a device joins, free again when one leaves, never more than there are', () => {
  const [a, b, c, d] = Array.from({ length: 4 }, () => device().pub), was = W.portsFor([a, b, c]); assert.equal(new Set(Object.values(was)).size, 3);
  const more = W.portsFor([a, b, c, d], was); assert.equal(new Set(Object.values(more)).size, 6); for (const k of Object.keys(was)) assert.equal(more[k], was[k]);
  assert.deepEqual(Object.keys(W.portsFor([a, b], more)), [W.pairOf(b, a)]); assert.equal(Object.keys(W.portsFor(Array.from({ length: 40 }, (_, i) => String(i)))).length, W.MOST_PAIRS);
});
test('only the closed forms are a plan, and nothing in one can add a line to WireGuard\u2019s settings', () => {
  const p = planFor(family()); assert.equal(W.planProblem(p), null);
  const bad = (f) => { const q = structuredClone(p); f(q); assert.ok(W.planProblem(q), f.toString()); };
  for (const f of [(q) => { q.privateKey += '\nPostUp = id'; }, (q) => { q.open = ['22; id']; }, (q) => { q.open = ['99999']; }, (q) => { q.peers[0].secret = 'x'; }, (q) => { q.peers[0].address = '::/0'; }, (q) => { q.peers[0].address = q.address; }, (q) => { q.peers[0].turns = [['-x:1']]; }, (q) => { q.peers[0].turns = [['h.example:0']]; },
    (q) => { q.peers[0].address = W.addressOf('b'.repeat(64), q.peers[0].device); }, (q) => { q.net = '::/0'; }, (q) => { q.peers[1].key = q.peers[0].key; }, (q) => { q.listen = '1'; }, (q) => { q.v = 2; }, (q) => { q.on = 1; }, (q) => { q.peers = {}; }]) bad(f);
  const lines = W.confText(p).split('\n').filter(Boolean); assert.ok(lines.every((l) => /^(\[(Interface|Peer)\]|(PrivateKey|PublicKey|PresharedKey) = [A-Za-z0-9+/]{43}=|ListenPort = \d+|AllowedIPs = [0-9a-f:]+\/128|PersistentKeepalive = \d+)$/.test(l)), lines.join('\n'));
});

/* ---- the meeting point ---- */
/** the start (1) or answer (2) of a handshake made out to `key`: what a hub looks at, and the rest filler */
function shake(type, key) { const [n, at] = type === 1 ? [148, 116] : [92, 60], m = new Uint8Array(n); crypto.getRandomValues(m); m.set([type, 0, 0, 0]); m.set(blake2s(m.subarray(0, at), { key: W.labelOf(key), dkLen: 16 }), at); return m; }
const data = (n = 48) => { const m = new Uint8Array(n); m[0] = 4; return m; };
const sock = async () => { const s = dgram.createSocket('udp4'), got = []; s.on('message', (m) => got.push(m)); await new Promise((r) => s.bind(0, '127.0.0.1', r)); closers.push(() => s.close()); return { got, send: (m, port) => new Promise((r) => s.send(m, port, '127.0.0.1', r)) }; };
const freePort = async () => { const s = dgram.createSocket('udp4'); await new Promise((r) => s.bind(0, '127.0.0.1', r)); const { port } = s.address(); await new Promise((r) => s.close(r)); return port; };

test('WireGuard\u2019s own check, against a value worked out by another program (Python\u2019s hashlib)', () => {
  const key = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=', m = new Uint8Array(148); m[0] = 1; for (let i = 0; i < 112; i++) m[4 + i] = (i * 7) % 256;
  assert.equal(Buffer.from(W.labelOf(key)).toString('hex'), '4fb2527ac956001553dc1ad9b55171b7d9daa3de1cdbcd71451830170c7e6cac'); assert.equal(W.madeOutTo(m, W.labelOf(key)), false);
  m.set(Buffer.from('de53fbae57962fb7f7f2dea79f2e4f59', 'hex'), 116); assert.equal(W.madeOutTo(m, W.labelOf(key)), true); assert.equal(W.madeOutTo(m, W.labelOf(newWireKey().pub)), false);
});
test('two ends meet at a hub, each way; a stranger can neither speak nor listen, nor move them', async () => {
  const [a, b, x] = [newWireKey().pub, newWireKey().pub, newWireKey().pub], port = await freePort(), R = wireRelay({ host: '127.0.0.1' }); closers.push(() => R.close()); await R.set([{ port, keys: [a, b] }]);
  const A = await sock(), B = await sock(), S = await sock();
  await A.send(shake(1, b), port); await B.send(shake(1, a), port); assert.ok(await until(() => A.got.length === 1), 'the second to come is passed on'); assert.equal(B.got.length, 0);
  const answer = shake(2, b); await A.send(answer, port); assert.ok(await until(() => B.got.length === 1)); assert.deepEqual(new Uint8Array(B.got[0]), answer, 'as it was sent');
  await B.send(data(900), port); await A.send(data(500), port); assert.ok(await until(() => A.got.length === 2 && B.got.length === 2)); assert.equal(A.got[1].length, 900);
  for (const m of [data(), shake(1, x), shake(2, x), new Uint8Array(148), new Uint8Array(0), new Uint8Array(2000).fill(1), Uint8Array.from([3, ...new Uint8Array(63)])]) await S.send(m, port);
  await A.send(data(64), port); assert.ok(await until(() => B.got.length === 3)); assert.equal(B.got[2].length, 64); assert.equal(A.got.length, 2); assert.equal(S.got.length, 0); assert.equal(R.state()[0].ends, 2);
});
test('an end that moves is followed after its next handshake; a pair put out is closed; a flood of handshakes is cut', async () => {
  const [a, b] = [newWireKey().pub, newWireKey().pub], port = await freePort(), R = wireRelay({ host: '127.0.0.1', clock: () => 1000 }); closers.push(() => R.close()); await R.set([{ port, keys: [a, b] }]);
  const A = await sock(), B = await sock(), A2 = await sock(); await A.send(shake(1, b), port); await B.send(shake(1, a), port); assert.ok(await until(() => A.got.length));
  await A2.send(shake(1, b), port); assert.ok(await until(() => B.got.length)); await B.send(data(), port); assert.ok(await until(() => A2.got.length)); assert.equal(A.got.length, 1);
  for (let i = 0; i < 60; i++) await A2.send(shake(1, b), port); await A2.send(data(99), port); assert.ok(await until(() => B.got.some((m) => m.length === 99))); assert.ok(B.got.filter((m) => m[0] === 1).length <= HANDSHAKES);
  await R.set([]); assert.deepEqual(R.state(), []); const n = B.got.length; await A2.send(data(), port); await new Promise((r) => setTimeout(r, 50)); assert.equal(B.got.length, n);
});

/* ---- the administrator's part, with the programs stood in for ---- */
function stand({ refuse = () => null } = {}) {
  const said = [], rows = new Map(), run = async (cmd, args, input = '') => { said.push({ cmd, args, input }); const no = refuse(cmd, args); if (no) throw new Error(no); if (cmd === 'sh') return 'pf enabled\nToken : 77\n'; if (cmd === 'wg' && args[0] === 'show') return `priv\tpub\t51820\toff\n${[...rows].map(([k, r]) => [k, '(secret)', r.by || '(none)', 'x/128', r.shaken || 0, r.rx || 0, 0, 25].join('\t')).join('\n')}\n`; return ''; };
  return { said, rows, run, line: (c, a0) => said.filter((s) => s.cmd === c && (!a0 || s.args.includes(a0))) };
}
const leave = (dir, p) => { const f = path.join(dir, 'plan.json'); fs.writeFileSync(f, JSON.stringify(p), { mode: 0o600 }); return f; };

test('the filter comes before the card, only what was named is let in, and with no filter there is no tunnel', async () => {
  const p = planFor(family(), undefined, { open: ['22', '53/udp'] }), S = stand(); await linux(S.run).up(p);
  const at = (f) => S.said.findIndex(f), filter = at((s) => s.cmd === 'nft' && s.args[0] === '-f'), card = at((s) => s.args.includes('add') && s.args.includes('link')); assert.ok(filter >= 0 && filter < card);
  const t = nftText('hyphae0', p.open); assert.match(t, /tcp dport \{ 22 \} accept/); assert.match(t, /udp dport \{ 53 \} accept/); assert.match(t, /iifname "hyphae0" drop\n {2}\}\n {2}chain on/); assert.doesNotMatch(nftText('hyphae0', []), /dport/);
  const pf = pfText('utun9', ['22']); assert.match(pf, /port \{ 22 \}/); assert.match(pf.trim(), /block drop quick on utun9 all$/);
  assert.ok(!S.said.some((s) => s.args.join(' ').includes(p.privateKey) || s.args.join(' ').includes(p.peers[0].secret)), 'no key among a program\u2019s words, which others can see');
  const N = stand({ refuse: (c, a) => (c === 'nft' && a[0] === '-f' ? 'no' : null) }); await assert.rejects(linux(N.run).up(p)); assert.equal(N.line('ip', 'add').length, 0);
});
test('macOS: the filter first, the card named by its program, and no tunnel when either fails', async () => {
  const dir = folder(), nameFile = path.join(dir, 'name'), p = planFor(family()), kid = () => { const h = {}; return { exitCode: null, on: (n, f) => { h[n] = f; }, once: (n, f) => { h[n] = f; }, kill() { this.exitCode = 0; h.exit?.(); } }; };
  const S = stand(), m = mac(S.run, { nameFile, start: () => { fs.writeFileSync(nameFile, 'utun7\n'); return kid(); } }); assert.equal(await m.up(p), 'utun7');
  assert.ok(S.said.findIndex((s) => s.cmd === 'pfctl' && s.args.includes('-f')) < S.said.findIndex((s) => s.cmd === 'ifconfig')); await m.down(); assert.equal(m.alive(), false); assert.ok(S.line('pfctl', '-X').length);
  await assert.rejects(mac(stand().run, { nameFile, wait: 100, start: kid }).up(p), /no network card/);
  const N = stand({ refuse: (c, a) => (c === 'pfctl' && a.includes('-f') ? 'no' : null) }); await assert.rejects(mac(N.run, { nameFile, start: () => { fs.writeFileSync(nameFile, 'utun7'); return kid(); } }).up(p)); assert.equal(N.line('ifconfig').length, 0);
});
test('a plan is not taken when it is open to others, a link, broken, off, or its node has stopped', () => {
  const dir = folder(), p = planFor(family()), f = leave(dir, p); assert.ok(readPlan(f).plan); assert.match(readPlan(f, Date.now() + STALE_MS + 1000).why, /not running/);
  fs.chmodSync(f, 0o644); assert.match(readPlan(f).why, /read by others/); fs.chmodSync(f, 0o600); fs.symlinkSync(f, path.join(dir, 'l')); assert.ok(!readPlan(path.join(dir, 'l')).plan); assert.ok(!readPlan(path.join(dir, 'none')).plan);
  for (const t of ['', '{', 'null', JSON.stringify({ v: 1, on: false }), JSON.stringify({ ...p, address: '::' })]) { fs.writeFileSync(f, t); assert.ok(!readPlan(f).plan, t); }
});
test('it tries the next place while nothing is heard, leaves a working one alone, drops a device put out, and goes down with the plan', async () => {
  const F = family(), dir = folder(), p = planFor(F), f = leave(dir, p), S = stand(), clock = { t: Math.floor(Date.now() / 90_000) * 90_000 }, facts = []; for (const q of p.peers) S.rows.set(q.key, {});
  const it = carry({ file: f, system: linux(S.run), run: S.run, clock: () => clock.t, lookMs: 1e9, tell: (x) => facts.push(x) }); closers.push(() => it.stop()); await it.look();
  const b = p.peers.find((q) => q.device === F.b.pub).key, tries = () => S.said.filter((s) => s.cmd === 'wg' && s.args[0] === 'set' && s.args.includes(b) && s.args.includes('endpoint')).map((s) => s.args.at(-1));
  assert.equal(tries().length, 1); await it.look(); assert.equal(tries().length, 1, 'once a turn'); clock.t += W.SLOT_MS; await it.look(); clock.t += W.SLOT_MS; await it.look(); assert.equal(new Set(tries()).size, 3);
  S.rows.set(b, { by: '192.0.2.1:51821', shaken: 5, rx: 100 }); await it.look(); clock.t += W.SLOT_MS; await it.look(); assert.equal(tries().length, 3); assert.equal(facts.at(-1).devices.find((d) => d.device === F.b.pub).met, true);
  assert.ok(!JSON.stringify(facts).includes(p.privateKey) && !JSON.stringify(facts).includes(p.peers[0].secret));
  clock.t += W.QUIET_MS; await it.look(); assert.equal(tries().length, 4, 'gone quiet: it looks again');
  F.secrets.delete(F.b.pub); leave(dir, planFor(F)); await it.look(); assert.ok(!S.line('wg', 'syncconf').at(-1).input.includes(b)); assert.equal(S.line('ip', 'add').filter((s) => s.args.includes('link')).length, 1, 'the others keep their tunnel');
  leave(dir, { v: 1, on: false }); const n = S.line('ip', 'delete').length; await it.look(); assert.equal(facts.at(-1).up, false); assert.equal(S.line('ip', 'delete').length, n + 1);
});
test('a tunnel left by one that crashed is taken down at the start, even when the plan is off', async () => {
  const f = leave(folder(), { v: 1, on: false }), S = stand(), it = carry({ file: f, system: linux(S.run), run: S.run, lookMs: 1e9 }); closers.push(() => it.stop()); await it.look();
  assert.ok(S.said.some((s) => s.cmd === 'ip' && s.args.join(' ') === 'link delete dev hyphae0')); assert.equal(S.line('ip', 'add').length, 0);
});
test('a program that opens its input by name gets it (on Linux it did not), its words are left as they are, and its failure is told', async () => {
  assert.equal(await runProgram('cat', ['/dev/stdin'], 'keys\n'), 'keys\n'); assert.equal(await runProgram('cat', ['/dev/stdin'], 'x'.repeat(300_000)), 'x'.repeat(300_000));
  await assert.rejects(runProgram('ls', ['/dev/stdin', '/no $(echo such) thing'], 'secret'), (e) => e.message.includes('$(echo such)') && !e.message.includes('secret'));
});
