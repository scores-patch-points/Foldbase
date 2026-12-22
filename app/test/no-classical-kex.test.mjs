// F3 of PQ-FOLD-2026-12-22.md: ONE post-quantum floor. The Fold has not launched, so no device or form already published needs a classical key agreement to keep working. Written BEFORE the deletion (red first).
// EXPLORATORY: one machine; reads source text, and opens real spaces on in-memory stores. What it checks: the engine, the wrap module and the reseal framing contain no ECDH, a P-256 box key is refused everywhere,
// a store left over from an older build is ignored and a hybrid key is made, and a wrap that does not say its suite is refused when signing. What it does NOT check: signatures (Ed25519, ECDSA are the "forgery" class,
// F2 and a post-quantum cosignature are for those), the hybrid's own strength (X-Wing is a published construction, not shown here), or code outside app/ and extension/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as PQ from '../keys/con-figure/pq-wrap.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..'), root = path.join(app, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const SKIP = new Set(['node_modules', 'vendor', 'test', '.git', 'e2e']);
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (SKIP.has(d.name) ? [] : d.isDirectory() ? files(path.join(dir, d.name)) : /\.(mjs|js|html|cjs)$/.test(d.name) ? [path.join(dir, d.name)] : []));   // regex-ok: file extensions
// The documents that DESCRIBE the classical path as a gap name it on purpose; they are data about the gap, not code that agrees a key.
const DESCRIBES = new Set(['keys/map-data.mjs', 'keys/map.mjs']);
// A key agreement below X-Wing that is still here, each with the reason and the owner's decision it waits on. It may only shrink: this test fails when an entry stops being true, so the list cannot go stale.
const STILL_HERE = { 'forms.mjs': 'a visitor\'s answer is sealed in the page to the form\'s P-256 key; a post-quantum KEM in the page is about 280,000 characters (QUANTUM.md, 2026-12-14) and the owner has not chosen the cost' };

test('F3a: no ECDH remains in app/ or extension/ outside the one named, owner-held exception', () => {
  const found = new Map();
  for (const dir of [app, path.join(root, 'extension')]) for (const f of files(dir)) {
    const rel = path.relative(app, f); if (DESCRIBES.has(rel)) continue;
    if (/\bECDH\b/.test(fs.readFileSync(f, 'utf8'))) found.set(rel, true);   // regex-ok: a key-agreement name in source text, not language
  }
  assert.deepEqual([...found.keys()].sort(), Object.keys(STILL_HERE).sort(), 'the places that still agree a key classically are exactly the named ones');
});
test('F3b: the wrap module offers no classical suite: no legacy key, no old private half, no old wrap', () => {
  for (const name of ['isLegacyKey', 'newLegacyBox', 'importBoxPrivate', 'legacyWrapKey']) assert.equal(PQ[name], undefined, `${name} is still exported`);
  assert.ok(PQ.isWrapKey(PQ.HYBRID_PREFIX + 'ab'.repeat(PQ.KEM.publicKey)) && PQ.isHybridKey(PQ.HYBRID_PREFIX + 'ab'.repeat(PQ.KEM.publicKey)));
  assert.equal(PQ.isWrapKey('04' + 'ab'.repeat(64)), false, 'a 130-digit P-256 point is not a device key');
});
test('F3c: a wrap that does not say its suite cannot be signed over (an old-shape wrap is refused, not read as the old kind)', () => {
  assert.throws(() => PQ.rekeyFields({ eph: 'aa', iv: 'bb', ct: 'cc' }), /suite|hybrid/i);
  assert.deepEqual(PQ.rekeyFields({ eph: 'aa', iv: 'bb', ct: 'cc', s: 'xw1' }), ['aa', 'bb', 'cc', 'xw1']);
});
test('F3d: a store left by an older build (a P-256 box key in its slots) is ignored: the device makes a hybrid key, and cannot be written to by a P-256 point', async () => {
  const backend = B.memoryBackend(), blobBackend = B.memoryBackend(), st = await B.openBrowserStore({ name: 'home', backend });
  await st.putSecret('box-private', Uint8Array.from({ length: 138 }, (_, i) => i)); await st.putSecret('box-public', Uint8Array.from({ length: 65 }, (_, i) => i + 1));
  const s = await openSpace({ name: 'home', backend, blobBackend, cells, autosync: false });
  try {
    assert.ok(PQ.isHybridKey(s.boxPublic), 'the device made a hybrid key and did not load the old slots');
    await assert.rejects(s.sealFor('04' + 'ab'.repeat(64), 'x'), (e) => e.code === 'BAD_BOX');
  } finally { s.close(); }
});
