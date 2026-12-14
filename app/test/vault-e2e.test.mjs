// Paranoid mode end to end, on real devices and a real relay: a vault key split k-of-n across three devices,
// each share sealed to its device's own box key and kept off the log; any two open a real envelope, one alone
// opens nothing; a forged set fails at authenticated decryption; and everyday single-device use is untouched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from '../hyphae/vault.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as E from '../keys/ins-figure/envelope.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
const boxOf = (who, s) => who.members().find((m) => m.pub === s.devicePub).box;
const importKey = (raw) => globalThis.crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
const AAD = 'eodb-file/1';

test('1. ON REAL DEVICES: one share opens nothing; any two open the vault; everyday use never notices', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const dana = await open(), link = await dana.share({ routes });
  const phone = await open({ join: link }), carol = await open({ join: link });
  await sync(dana, phone, carol, dana, phone, carol);
  for (const s of [dana, phone, carol]) assert.ok(boxOf(dana, s), 'control: every device published a box key');

  phone.append('ws+', { id: 'solo', name: 'written alone' }); await phone.settle();
  assert.ok(phone.view().some((e) => e.op === 'ws+'), 'control: a single device works offline, vault or no vault');

  const Kv = rnd(32), K = await importKey(Kv), epoch = rnd(16);
  const plain = new TextEncoder().encode('the crown jewels');
  const object = await E.seal(plain, { key: K, epoch, aad: AAD, name: 'vault/0' });
  const shares = V.split(Kv, 3, 2);
  const held = new Map();
  for (const [s, sh] of [[dana, shares[0]], [phone, shares[1]], [carol, shares[2]]]) {
    const text = JSON.stringify({ k: sh.k, x: sh.x, y: hex(sh.y) });
    held.set(s.devicePub, await dana.sealFor(boxOf(dana, s), text));
  }
  const unseal = async (s) => {
    const b = JSON.parse(await s.openSealed(held.get(s.devicePub)));
    return { v: 1, k: b.k, x: b.x, y: unhex(b.y) };
  };

  const one = await unseal(phone);
  assert.throws(() => V.combine([one]), (e) => e.code === 'NEED_MORE', 'one share, even unwrapped by its own device, opens nothing');
  const two = await Promise.all([unseal(dana), unseal(phone)]).then((ss) => V.combine(ss));
  assert.deepEqual(two, Kv, 'any two present reconstruct the vault key');
  assert.deepEqual(new TextDecoder().decode(await E.open(object, { key: await importKey(two), aad: AAD, name: 'vault/0' })), 'the crown jewels', 'and it opens the vault');

  const other = V.split(rnd(32), 3, 2);
  const mixed = [await unseal(dana), { v: 1, k: 2, x: other[1].x, y: other[1].y }];
  const wrong = V.combine(mixed);
  assert.notDeepEqual(wrong, Kv, 'shares of another splitting give another key');
  assert.equal(await E.open(object, { key: await importKey(wrong), aad: AAD, name: 'vault/0' }), null, 'and authenticated decryption refuses it');
});
