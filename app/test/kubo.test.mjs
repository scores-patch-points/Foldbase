// kubo: the built-in IPFS is fetched only as the pinned bytes, and is set to be this app's own. Here with a stand-in archive; the real program is not run by this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { getKubo, settings, KUBO } from '../kubo.mjs';

test('only the pinned archive is unpacked, and it is fetched once', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kubo-'));
  try {
    fs.mkdirSync(path.join(d, 'src', 'kubo'), { recursive: true }); fs.writeFileSync(path.join(d, 'src', 'kubo', 'ipfs'), 'stand-in');
    execFileSync('tar', ['-czf', path.join(d, 'a.tgz'), '-C', path.join(d, 'src'), 'kubo']);
    const bytes = fs.readFileSync(path.join(d, 'a.tgz')), pinned = { version: 'v0', files: { here: { name: 'x', sha512: crypto.createHash('sha512').update(bytes).digest('hex') } } };
    let asked = 0; const fetcher = async () => { asked++; return { ok: true, arrayBuffer: async () => bytes }; };
    await assert.rejects(getKubo(d, { fetcher, at: 'here', pinned: { ...pinned, files: { here: { name: 'x', sha512: '0'.repeat(128) } } } }), /not the one expected/);
    const bin = await getKubo(d, { fetcher, at: 'here', pinned });
    assert.equal(fs.readFileSync(bin, 'utf8'), 'stand-in');
    await getKubo(d, { fetcher, at: 'here', pinned }); assert.equal(asked, 2);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('its controls are on this computer and locked, it serves no gateway, and every pinned file has a whole checksum', () => {
  const s = Object.fromEntries(settings('w'));
  assert.equal(s['Addresses.API'], '/ip4/127.0.0.1/tcp/0'); assert.deepEqual(s['Addresses.Gateway'], []); assert.equal(s['API.Authorizations'].foldbase.AuthSecret, 'bearer:w');
  for (const f of Object.values(KUBO.files)) assert.match(f.sha512, /^[0-9a-f]{128}$/);
});
