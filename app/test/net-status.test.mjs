// desktop/net-status.cjs: only foldbase-touching traffic counts, firewall/VPN are best-effort facts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const net = require('../../desktop/net-status.cjs');

test('foldbase-touching = sealed bytes to a provider; plaintext web never counts', () => {
  assert.equal(net.kindFor('sync.example.com', true), 'foldbase-sync');
  assert.equal(net.kindFor('relay.example', true), 'foldbase-sync');
  assert.equal(net.kindFor('example.com', true), 'foldbase-sync');
  assert.equal(net.kindFor('example.com', false), 'web');
});

test('counters split in/out foldbase vs web, and count blocks', () => {
  const log = net.createNetLog(10);
  log.log({ dir: 'out', kind: 'foldbase-sync', bytes: 100, verdict: 'allow' });
  log.log({ dir: 'in', kind: 'foldbase-sync', bytes: 50, verdict: 'allow' });
  log.log({ dir: 'out', kind: 'web', bytes: 10, verdict: 'deny' });
  assert.deepEqual(
    [log.counters.outFoldbase, log.counters.inFoldbase, log.counters.outWeb, log.counters.blocked],
    [1, 1, 0, 1]
  );
  assert.equal(log.counters.bytesIn, 50);
  assert.equal(log.counters.bytesOut, 100); // blocked bytes never left
  assert.equal(log.tail(2).length, 2);
});

test('firewall output parses, VPN is interface presence only', () => {
  assert.equal(net.parseFirewallOutput('Firewall is enabled.').state, 'on');
  assert.equal(net.parseFirewallOutput('Firewall is disabled.').state, 'off');
  assert.equal(net.parseFirewallOutput('').state, 'unknown');
  assert.equal(net.vpnStatus({ lo0: [], utun3: [{ address: '10.2.0.2' }] }).active, true);
  assert.equal(net.vpnStatus({ utun0: [{ address: 'fe80::1' }], utun1: [] }).active, false, 'macOS\'s own');
  assert.equal(net.vpnStatus({ lo0: [], en0: [] }).active, false);
});
