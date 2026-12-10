// A network's ID and a node's ID: readable, stable, the same for everyone in the network, and different for the same device in another network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { networkId, nodeId, ids, isId, group } from '../network-id.mjs';

const key = (n) => crypto.createHash('sha256').update('test-key-' + n).digest('hex');
// an independent way to the same answer: the first 40 bits of the SHA-256, five at a time, through Crockford's alphabet
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const reference = (text) => { const top = BigInt('0x' + crypto.createHash('sha256').update(text).digest('hex').slice(0, 10)); let s = ''; for (let i = 7; i >= 0; i--) s += ALPHA[Number((top >> BigInt(i * 5)) & 31n)]; return `${s.slice(0, 4)}-${s.slice(4)}`; };

test('an ID is the first 40 bits of a SHA-256 of the keys, in Crockford base32, as XXXX-XXXX (checked against a second implementation)', () => {
  for (let i = 0; i < 25; i++) {
    const root = key('root' + i), dev = key('dev' + i);
    assert.equal(networkId(root), reference(`eodb-network-id/1|${root}`)); assert.equal(nodeId(root, dev), reference(`eodb-node-id/1|${root}|${dev}`));
    assert.ok(isId(networkId(root)) && isId(nodeId(root, dev)));
  }
  assert.equal(group('ABCD1234'), 'ABCD-1234');
});

test('the letters that get confused are never used, so an ID can be read aloud and copied by hand', () => {
  const seen = new Set(); for (let i = 0; i < 400; i++) for (const c of networkId(key('x' + i)).replace('-', '')) seen.add(c);
  for (const bad of 'ILOU') assert.ok(!seen.has(bad), bad); assert.ok(seen.size > 25, 'the whole alphabet gets used');
  for (const s of ['abcd-efgh', 'ABCD1234', 'ABCI-1234', 'ABCD-123', 'ABCD-12345', '', null, undefined]) assert.equal(isId(s), false, String(s));
});

test('everyone in a network sees the same network ID, and each device has its own node ID that others can work out from its key', () => {
  const root = key('net'), a = key('alice-laptop'), b = key('bob-phone');
  assert.equal(ids({ rootPub: root, devicePub: a }).network, ids({ rootPub: root, devicePub: b }).network, 'one network, one ID');
  assert.notEqual(nodeId(root, a), nodeId(root, b), 'two devices, two node IDs');
  assert.equal(nodeId(root, a), ids({ rootPub: root, devicePub: a }).node, 'and another member can compute a device\'s node ID from its public key alone');
  assert.equal(ids({ rootPub: root, devicePub: a }).nodeShort, nodeId(root, a).slice(0, 4));
});

test('the same device has a different node ID in each network, so two networks cannot be matched up by it, and the IDs do not repeat across a few thousand devices', () => {
  const dev = key('one-device'), n1 = key('network-1'), n2 = key('network-2');
  assert.notEqual(nodeId(n1, dev), nodeId(n2, dev)); assert.notEqual(networkId(n1), networkId(n2));
  assert.equal(nodeId(n1, dev), nodeId(n1, dev), 'and it is the same each time');
  const all = new Set(); for (let i = 0; i < 4000; i++) all.add(nodeId(key('n'), key('d' + i))); assert.equal(all.size, 4000, 'no repeats in 4,000');
});

test('nothing about the key can be read back from an ID: changing any one character of the key changes the whole ID', () => {
  const root = key('r'), dev = key('d'); let same = 0, total = 0;
  for (let i = 0; i < 64; i += 4) { const flipped = dev.slice(0, i) + (dev[i] === '0' ? '1' : '0') + dev.slice(i + 1); const x = nodeId(root, dev).replace('-', ''), y = nodeId(root, flipped).replace('-', ''); for (let j = 0; j < 8; j++) { total++; if (x[j] === y[j]) same++; } }
  assert.ok(same / total < 0.2, `unrelated IDs share few positions: ${same}/${total}`);
});
