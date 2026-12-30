// lan-find: the answers of file servers announcing themselves, read from packets made here; and the desktop app opens only what was found. Not run against a real NAS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { createRequire } from 'node:module';
import { find, records, servers } from '../lan-find.mjs';

const name = (n) => Buffer.concat([...n.split('.').filter(Boolean).map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
const rec = (n, type, data) => { const h = Buffer.alloc(10); h.writeUInt16BE(type, 0); h.writeUInt16BE(1, 2); h.writeUInt16BE(data.length, 8); return Buffer.concat([name(n), h, data]); };
const answer = (...rr) => { const h = Buffer.alloc(12); h.writeUInt16BE(0x8400, 2); h.writeUInt16BE(rr.length, 6); return Buffer.concat([h, ...rr]); };
const srv = (port, host) => { const b = Buffer.alloc(6); b.writeUInt16BE(port, 4); return Buffer.concat([b, name(host)]); };
const box = answer(rec('_smb._tcp.local', 12, name('Box._smb._tcp.local')), rec('Box._smb._tcp.local', 33, srv(445, 'box.local')), rec('_webdavs._tcp.local', 12, name('Box._webdavs._tcp.local')), rec('Box._webdavs._tcp.local', 33, srv(5006, 'box.local')));

test('one machine, one line, with what it offers', () => {
  assert.deepEqual(servers(records(box)), [{ name: 'Box', host: 'box.local', offers: [{ kind: 'smb', port: 445 }, { kind: 'webdavs', port: 5006 }] }]);
});
test('a broken or looping packet gives what it could and does not hang', () => {
  assert.deepEqual(records(Buffer.from([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0xc0, 12])), []);
  assert.equal(records(box.subarray(0, box.length - 3)).length, 3);
});
test('asks, listens, and lists', async () => {
  const s = dgram.createSocket('udp4'); s.on('message', (m, from) => s.send(box, from.port, from.address));
  await new Promise((r) => s.bind(0, '127.0.0.1', r));
  try { assert.equal((await find({ waitMs: 300, to: '127.0.0.1', port: s.address().port })).length, 1); } finally { s.close(); }
});
test('the desktop app opens only a server that was found, by a kind it offers', async () => {
  const opened = [], { createReachHost } = createRequire(import.meta.url)('../../desktop/reach.cjs');
  const host = createReachHost({ dir: '/nowhere', app: {}, safeStorage: {}, dialog: {}, shell: { openExternal: async (u) => opened.push(u) }, origin: () => '', load: async () => ({ find: async () => [{ name: 'Box', host: 'box.local', offers: [{ kind: 'smb', port: 445 }] }, { name: 'Bad', host: 'x/../y', offers: [{ kind: 'smb', port: 445 }] }] }) });
  assert.ok((await host.open('box.local', 'smb')).error);
  await host.find();
  assert.deepEqual(await host.open('box.local', 'smb'), {});
  for (const [h, k] of [['box.local', 'nfs'], ['other.local', 'smb'], ['x/../y', 'smb']]) assert.ok((await host.open(h, k)).error);
  assert.deepEqual(opened, ['smb://box.local']);
});
