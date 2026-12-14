// agent-key.test.mjs: the workspace key — a device-held key before any space, wrapped under the space once one opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openKey, forgetKey, rekeyWorkspace } from '../keys/ins-ground/agent-key.mjs';

/** raw string workspace: exactly what OPFS holds, text in and text out */
const memoryRaw = () => { const m = new Map(); const s = store(); return { m, store: s, async list(at) { const d = String(at || ''); const out = []; for (const k of m.keys()) if ((d === '' || k.startsWith(d + '/')) && !k.slice(d ? d.length + 1 : 0).includes('/')) out.push({ name: k.slice(d ? d.length + 1 : 0), dir: false, size: 0 }); return out; }, async read(p) { if (!m.has(p)) throw new Error('no such file: ' + p); return m.get(p); }, async write(p, text) { m.set(p, String(text)); }, async remove(p) { m.delete(p); } }; };

const store = () => { const m = new Map(); return { m, get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => void m.set(k, String(v)), del: (k) => void m.delete(k) }; };
const V1 = Uint8Array.from({ length: 32 }, (_, i) => i);
const V2 = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);

test('with no space the key is made and held by the device, stable across opens', async () => {
  const s = store();
  const a = await openKey({ store: s, root: 'e2e', spaceId: 'none', vaultKeyBytes: null });
  assert.equal(a.length, 32);
  const b = await openKey({ store: s, root: 'e2e', spaceId: 'none', vaultKeyBytes: null });
  assert.deepEqual(b, a);
  assert.match(s.m.get('eodb-agent-dek:e2e'), /^[A-Za-z0-9+/=]+$/, 'raw device key, honestly labelled by what it is');
});

test('when a space opens the raw key is wrapped under it and the raw copy is gone', async () => {
  const s = store();
  const a = await openKey({ store: s, root: 'e2e', spaceId: 'none', vaultKeyBytes: null });
  const b = await openKey({ store: s, root: 'e2e', spaceId: 'Work', vaultKeyBytes: V1 });
  assert.deepEqual(b, a, 'same key, new keeping');
  const saved = JSON.parse(s.m.get('eodb-agent-dek:e2e'));
  assert.equal(saved.v, 1);
  assert.equal(saved.space, 'Work');
  const c = await openKey({ store: s, root: 'e2e', spaceId: 'Work', vaultKeyBytes: V1 });
  assert.deepEqual(c, a, 'the wrapped key opens with the space key');
});

test('another space key does not open it, and another space is refused by name', async () => {
  const s = store();
  await openKey({ store: s, root: 'e2e', spaceId: 'Work', vaultKeyBytes: V1 });
  await assert.rejects(() => openKey({ store: s, root: 'e2e', spaceId: 'Work', vaultKeyBytes: V2 }), /space key does not open/);
  await assert.rejects(() => openKey({ store: s, root: 'e2e', spaceId: 'Elsewhere', vaultKeyBytes: V1 }), /sealed under the Work space/);
});

test('sealed under a space, unreachable with no space open', async () => {
  const s = store();
  await openKey({ store: s, root: 'e2e', spaceId: 'Work', vaultKeyBytes: V1 });
  await assert.rejects(() => openKey({ store: s, root: 'e2e', spaceId: 'none', vaultKeyBytes: null }), /sealed under a space/);
});

test('forgetting the key strands the sealed files but touches nothing else', async () => {
  const s = store();
  await openKey({ store: s, root: 'e2e', spaceId: 'none', vaultKeyBytes: null });
  s.m.set('elsewhere', 'x');
  await forgetKey({ store: s, root: 'e2e' });
  assert.equal(s.m.has('eodb-agent-dek:e2e'), false);
  assert.equal(s.m.get('elsewhere'), 'x');
  const again = await openKey({ store: s, root: 'e2e', spaceId: 'none', vaultKeyBytes: null });
  assert.equal(again.length, 32, 'a fresh key starts the next workspace');
});

test('re-keying seals everything under a fresh key: the old key dies, the unsealed get sealed in', async () => {
  const { sealed } = await import('../keys/ins-figure/agent-seal.mjs');
  const raw = memoryRaw();
  const old = await openKey({ store: raw.store, root: 'w', spaceId: 'none', vaultKeyBytes: null });
  raw.m.set('old.txt', 'plaintext from before');   // never sealed: sealed in, not left behind
  await sealed(raw, old).write('a.txt', 'kept work');
  const before = raw.m.get('a.txt');
  const res = await rekeyWorkspace({ fs: raw, store: raw.store, root: 'w', spaceId: 'Work', vaultKeyBytes: V1 });
  assert.deepEqual([res.files, res.sealedIn], [2, 1]);
  assert.notEqual(raw.m.get('a.txt'), before, 're-sealed under the fresh key');
  const now = await openKey({ store: raw.store, root: 'w', spaceId: 'Work', vaultKeyBytes: V1 });
  assert.equal(await sealed(raw, now).read('a.txt'), 'kept work');
  assert.equal(await sealed(raw, now).read('old.txt'), 'plaintext from before');
  await assert.rejects(() => sealed(raw, old).read('a.txt'), /does not open/, 'the pre-password past stays shut');
});

test('re-keying refuses another space, needs the space key, and starts an empty workspace wrapped', async () => {
  const raw = memoryRaw();
  await openKey({ store: raw.store, root: 'w', spaceId: 'Work', vaultKeyBytes: V1 });
  await assert.rejects(() => rekeyWorkspace({ fs: raw, store: raw.store, root: 'w', spaceId: 'Elsewhere', vaultKeyBytes: V1 }), /sealed under the Work space/);
  await assert.rejects(() => rekeyWorkspace({ fs: raw, store: raw.store, root: 'w', spaceId: 'Work', vaultKeyBytes: null }), /needs the space key/);
  const empty = memoryRaw();
  const res = await rekeyWorkspace({ fs: empty, store: empty.store, root: 'w', spaceId: 'Work', vaultKeyBytes: V1 });
  assert.deepEqual([res.files, res.sealedIn], [0, 0]);
  const k = await openKey({ store: empty.store, root: 'w', spaceId: 'Work', vaultKeyBytes: V1 });
  assert.equal(k.length, 32);
});

