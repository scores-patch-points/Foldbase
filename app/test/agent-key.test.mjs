// agent-key.test.mjs: the workspace key — a device-held key before any space, wrapped under the space once one opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openKey, forgetKey } from '../agent-key.mjs';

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
