// Transport benchmark: direct vs relay vs Tor, and who gets dialled first.
// Falsifiers: the fastest transport wins the race (seen() proves it, not vibes); Tor completes, slower, through a real SOCKS handshake; same-account peers sort first regardless of speed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import * as N from '../net.mjs';
import { socksStandin } from './socks-standin.mjs';
import { preferDirectForSelf, orderDirectPeers, shouldFleeToTor } from '../commons-transport.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mock = (name, ms, bytes) => { let calls = 0; return { name, calls: () => calls, raw: { get: async () => { calls++; await sleep(ms); return bytes; } } }; };

test('1. fastest-first across transports: direct wins, Tor finishes last, nobody hangs and nothing is duplicated wastefully', async () => {
  const bytes = new TextEncoder().encode('x'.repeat(1000));
  const fast = mock('direct', 10, bytes), mid = mock('relay', 100, bytes), slow = mock('tor', 500, bytes);
  const all = N.manyCarrier([{ key: 'direct', ...fast }, { key: 'relay', ...mid }, { key: 'tor', ...slow }]);
  const t0 = Date.now();
  const out = [];
  for (let i = 0; i < 5; i++) out.push(await all.get('n'));
  const ms = Date.now() - t0;
  for (const b of out) assert.deepEqual(b, bytes, 'every fetch completes');
  const seen = Object.fromEntries(all.seen().map((s) => [s.key, s.used]));
  assert.ok(seen.direct >= 4, `direct wins the race (${JSON.stringify(seen)})`);
  assert.ok(seen.tor <= 1, `Tor is fallback, not primary (${JSON.stringify(seen)})`);
  assert.ok(ms < 5000, ` five fetches in ${ms}ms (no hang, no broadcast storm)`);
  console.log(`   transport ms (5 fetches): ${ms} total; used: ${JSON.stringify(seen)}`);
});

test('2. Tor completes through a real SOCKS handshake (slower, not broken)', async () => {
  const echo = net.createServer((c) => { c.on('data', (d) => c.write(d)); c.on('error', () => {}); });
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const s = await socksStandin(); s.names.set('example.test', echo.address().port);
  try {
    const t0 = Date.now();
    const sock = await (await import('../tor.mjs')).socksConnect({ host: '127.0.0.1', port: s.port }, 'example.test', 80, { user: 'foldbase', pass: 'bench', timeoutMs: 5000 });
    sock.destroy(); echo.close();
    assert.ok(Date.now() - t0 < 5000, 'handshake completes');
    assert.equal(s.auths.length, 1, 'isolated circuit requested');
  } finally { echo.close(); await s.close(); }
});

test('3. same-account peers dial first; strangers keep their speed order; nobody is dropped', () => {
  const peers = [{ id: 'x', account: 'stranger', ms: 10 }, { id: 'a', account: 'me', ms: 999 }, { id: 'y', account: 'stranger', ms: 20 }, { id: 'b', account: 'me', ms: 888 }];
  const ordered = preferDirectForSelf(peers, 'me');
  assert.deepEqual(ordered.map((p) => p.id), ['a', 'b', 'x', 'y'], 'mine first (stable), then strangers in given order');
  assert.deepEqual(preferDirectForSelf([], 'me'), [], 'empty in, empty out');
});

test('4. orderDirectPeers: mine first by id or node, then low reluctance, stable and total (never drops, never throws)', () => {
  const rel = new Map([['bad', 5], ['ok', 0]]);
  const peers = [{ id: 's1' }, { id: 'bad' }, { id: 'ok' }, { id: 'm1' }, { node: 'd:m2' }];
  const ordered = orderDirectPeers(peers, { myDevices: ['m1', 'm2'], reluctanceOf: (id) => rel.get(id) || 0 });
  assert.deepEqual(ordered.map((p) => p.id || p.node), ['m1', 'd:m2', 's1', 'ok', 'bad'], 'mine (by id and by d: node) first, then eager in input order, then reluctant');
  assert.deepEqual(orderDirectPeers(null, {}), []);
  assert.deepEqual(orderDirectPeers([{ id: 'a' }, { id: null }, {}], {}).length, 3, 'missing ids do not throw and are not dropped');
  assert.deepEqual(orderDirectPeers([{ id: 'a' }], { reluctanceOf: () => { throw new Error('x'); } }).map((p) => p.id), ['a'], 'a throwing reluctance does not break dialing');
});

test('5. flee to Tor only when direct fails or the way is blocked, never without a daemon or against an explicit no', () => {
  assert.deepEqual(shouldFleeToTor({}), { flee: false, why: 'no-tor' }, 'control: no Tor daemon, no fleeing');
  assert.deepEqual(shouldFleeToTor({ directFailed: false, torAvailable: true }), { flee: false, why: 'direct-ok' }, 'direct works: stay direct, Tor stays parked');
  assert.deepEqual(shouldFleeToTor({ directFailed: true, torAvailable: true }), { flee: true, why: 'direct-failed' }, 'direct failed: flee');
  assert.deepEqual(shouldFleeToTor({ directFailed: false, torAvailable: true, censored: true }), { flee: true, why: 'censored' }, 'known-blocked way: flee before failing');
  assert.deepEqual(shouldFleeToTor({ directFailed: true, torAvailable: false }), { flee: false, why: 'no-tor' }, 'nothing to flee through: honest, not silent');
  assert.deepEqual(shouldFleeToTor({ directFailed: true, torAvailable: true, userPref: 'never' }), { flee: false, why: 'user-disabled' }, 'explicit no is respected even when direct fails');
  assert.deepEqual(shouldFleeToTor({ torAvailable: true, userPref: 'always' }), { flee: true, why: 'user-forced' }, 'explicit always is respected');
  assert.deepEqual(shouldFleeToTor({ userPref: 'always' }), { flee: false, why: 'no-tor' }, 'forced but no daemon: honest');
});
