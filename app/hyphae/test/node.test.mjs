// node.mjs falsifiers: each role promises durability, serving, sleep and wakefulness; unknown roles have no promises (no silent default).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, promises } from '../node.mjs';

test('1. a box holds and serves and never sleeps; a device sleeps and wakes; a relay holds nothing', () => {
  assert.deepEqual(promises('box'), { durable: true, serving: true, maySleep: false, wakable: false });
  assert.deepEqual(promises('device'), { durable: 'local', serving: false, maySleep: true, wakable: true });
  assert.deepEqual(promises('relay'), { durable: 'ttl', serving: true, maySleep: false, wakable: false });
  assert.deepEqual(promises('bridge'), { durable: false, serving: true, maySleep: 'maybe', wakable: true });
  assert.deepEqual(promises('rendezvous'), { durable: 'policy', serving: true, maySleep: false, wakable: false });
});

test('2. no role, no promises: an unknown name is null, not a quiet default', () => {
  assert.equal(promises('server'), null);
  assert.equal(promises(''), null);
  assert.equal(promises(null), null);
  assert.deepEqual(Object.keys(ROLES).sort(), ['box', 'bridge', 'device', 'relay', 'rendezvous']);
});
