// Giving back (commons-reciprocity.mjs): a member's store is given a piece and asked for it again; what reads back counts for that member, and only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { storeUrl, isOutside, call, reciprocity } from '../commons-reciprocity.mjs';
import { serve } from '../mailbox/mailbox.mjs';
import * as N from '../net.mjs';
import { passFor, boxOf } from '../keys/def-ground/box.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'back-'));

test('a stranger\'s address: only https, port 443, outside every network', async () => {
  for (const no of ['http://a.example', 'https://a.example:8443', 'https://u:p@a.example', 'https://127.0.0.1', 'https://10.1.2.3', 'https://169.254.169.254', 'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://[fd00::1]', 'https://a.example/?q=1', 'not a url']) assert.equal(storeUrl(no), null, no);
  assert.equal(storeUrl('https://store.example/'), 'https://store.example');
  assert.equal(isOutside('93.184.216.34'), true); assert.equal(isOutside('192.168.0.9'), false);
  await assert.rejects(call('https://localhost/v1/vouch/x'), /inside a network/, 'a name that points inside is refused at the connection');
});

test('what reads back counts; what does not read back stops counting; a store that does not vouch counts for nothing', async () => {
  const theirs = await serve({ datadir: tmp(), open: true, token: 'own', work: { boxBits: 4, unitBits: 4 } }), local = `http://127.0.0.1:${theirs.port}`;
  let broken = false;
  const send = async (url, o = {}) => { const r = await fetch(url.replace('https://member.example', local), o); const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, body: broken && url.includes('/objects/back/') ? Buffer.from('x') : b, text: async () => b.toString() }; };
  const dir = tmp(), back = reciprocity({ datadir: dir, usual: () => 5000, send }), box = await boxOf(await passFor('ab'.repeat(32), 'https://host.example'));
  try {
    back.claim(box, 'https://member.example'); await back.round(); assert.equal(back.given(box), 0, 'nobody vouched');
    assert.equal((await fetch(`${local}/v1/vouch/${box}`, { method: 'PUT' })).status, 401, 'only its owner can vouch');
    await fetch(`${local}/v1/vouch/${box}`, { method: 'PUT', headers: { authorization: 'Bearer own' } });
    await back.round(); assert.equal(back.given(box), 0, 'left there, not yet seen kept');
    await back.round(); assert.equal(back.given(box), 5000);
    broken = true; await back.round(); assert.equal(back.given(box), 0);
  } finally { back.stop(); await theirs.close(); }
});

test('the member\'s client vouches on its own store with its token, and the token goes nowhere else', async () => {
  const theirs = await serve({ datadir: tmp(), open: true, token: 'own' }), seen = [];
  const host = await serve({ datadir: tmp(), open: true, work: { boxBits: 4, unitBits: 4 } }), real = globalThis.fetch;
  globalThis.fetch = (u, o = {}) => { seen.push([String(u), { ...o.headers }]); return real(u, o); };
  const hostUrl = `http://127.0.0.1:${host.port}`, ownUrl = `http://127.0.0.1:${theirs.port}`;
  try {
    await N.mailboxCarrier(hostUrl, '', { spaceKey: 'ab'.repeat(32), myStore: `${ownUrl}#own` }).putNew('w/1', new Uint8Array(10));
    const box = await boxOf(await passFor('ab'.repeat(32), hostUrl));
    assert.equal((await real(`${ownUrl}/v1/vouch/${box}`)).status, 200);
    assert.ok(seen.filter(([u]) => u.startsWith(hostUrl)).every(([, h]) => !JSON.stringify(h).includes('own') && !h.authorization));
    assert.ok(seen.some(([u, h]) => u.startsWith(hostUrl) && h['x-hyphae-store'] === ownUrl));
  } finally { globalThis.fetch = real; await host.close(); await theirs.close(); }
});

test('more addresses that are not to be called, and no paths', () => {
  for (const no of ['https://[fec0::1]', 'https://[2001::1]', 'https://[64:ff9b:1::1]', 'https://a.example/admin']) assert.equal(storeUrl(no), null, no);
});
