// Letting one object go from a mailbox (keys/def-ground/box.mjs, mailbox.mjs CHANGE (14)): whoever holds an object's release word may have it shredded, and nobody else but the mailbox's owner may.
// What would show it wrong: a pass alone, a wrong word, or a word of another name, mailbox or box removes something; the bytes stay on the disk after a true one; the guest's room does not come back;
// a mailbox on older code is asked for anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../mailbox/mailbox.mjs';
import { mailboxCarrier } from '../net.mjs';
import * as X from '../keys/def-ground/box.mjs';
import * as Work from '../relay-work.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';

const hex32 = () => crypto.randomBytes(32).toString('hex'), TOKEN = 'test-token-' + 'x'.repeat(20);
async function box(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-')), s = await serve({ datadir: dir, token: TOKEN, open: true, work: { boxBits: 2, unitBits: 2 }, ...opts });
  t.after(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { url: `http://127.0.0.1:${s.port}`, files: () => fs.readdirSync(path.join(dir, 'objects'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length };
}
const refused = (p) => assert.rejects(p, (e) => e.status === 401 || e.status === 403);

test('the holder of the word removes that one object, and its room comes back', async (t) => {
  const m = await box(t, { guestDays: 7, guestBox: 6000 }), key = hex32(), secret = hex32(), sender = mailboxCarrier(m.url, '', { spaceKey: key }), reader = mailboxCarrier(m.url, '', { spaceKey: key }), body = crypto.randomBytes(2000);
  assert.equal(await sender.releases(), true);
  await sender.putNew('key/a', body, { release: secret }); await assert.rejects(sender.putNew('key/b', body, { release: secret }), (e) => e.status === 507, 'the box is full');
  assert.deepEqual(Buffer.from(await reader.get('key/a')), body, 'the mark changes nothing of what is read');
  await reader.release('key/a', secret);
  assert.equal(await reader.get('key/a'), null); assert.equal(m.files(), 0); assert.deepEqual(await sender.list(), []);
  await sender.putNew('key/b', body, { release: secret }); await sender.release('key/b', secret); await sender.release('key/b', secret); assert.equal(m.files(), 0, 'asking twice is no fault');
});

test('nothing else removes it: a pass alone, a wrong word, another name\'s, another mailbox\'s, another box\'s', async (t) => {
  const m = await box(t), other = await box(t), key = hex32(), secret = hex32(), c = mailboxCarrier(m.url, '', { spaceKey: key });
  await c.putNew('key/a', new Uint8Array(50), { release: secret }); await c.putNew('key/b', new Uint8Array(50), { release: hex32() }); await c.putNew('key/plain', new Uint8Array(50));
  await refused(c.del('key/a')); await refused(c.release('key/a', hex32())); await refused(c.release('key/b', secret)); await refused(c.release('key/plain', secret));
  const pass = await X.passFor(key, m.url), ask = (name, word) => fetch(`${m.url}/v1/objects/${name}`, { method: 'DELETE', headers: { [X.PASS_HEADER]: pass, [X.WORD_HEADER]: word } }).then((r) => r.status);
  assert.equal(await ask('key/a', await X.releaseWord(secret, other.url, 'key/a')), 403, 'made for another mailbox');
  assert.equal(await ask('key/a', await X.releaseWord(secret, m.url, 'key/b')), 403, 'made for another name');
  assert.equal(await ask('key/a', await X.releaseMark(await X.releaseWord(secret, m.url, 'key/a'))), 403, 'the mark is not the word'); assert.equal(await ask('key/a', 'zz'), 403);
  const stranger = mailboxCarrier(m.url, '', { spaceKey: hex32() }); await stranger.release('key/a', secret);   // in its own box there is no such thing
  const none = await fetch(`${m.url}/v1/objects/key/a`, { method: 'DELETE', headers: { [X.WORD_HEADER]: await X.releaseWord(secret, m.url, 'key/a') } }); assert.equal(none.status, 401, 'without the pass');
  assert.equal(m.files(), 3); await c.release('key/a', secret); assert.equal(m.files(), 2);
});

test('the owner still removes with the token, and a mailbox nobody else may put into says nothing of releasing', async (t) => {
  const m = await box(t), owner = mailboxCarrier(m.url, TOKEN); assert.equal(owner.release, undefined);
  await owner.putNew('mine', new Uint8Array(5)); await owner.del('mine'); assert.equal(m.files(), 0);
  const closed = await box(t, { open: false }); assert.equal(await mailboxCarrier(closed.url, '', { spaceKey: hex32() }).releases(), false);
});

test('a mailbox on older code is taken at its word', async (t) => {
  const s = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ routes: ['PUT /v1/objects/:name'] })); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => s.close());
  assert.equal(await mailboxCarrier(`http://127.0.0.1:${s.address().port}`, '', { spaceKey: hex32() }).releases(), false);
});

test('the work for a put is the same number by Node\'s hash as by the plain one', async () => {
  const put = { box: 'b', name: 'key/x', size: 921600, hour: Work.hourOf(Date.now()), bits: 9 }, header = await Work.solve(put), [hour, nonce] = header.split('.');
  assert.ok(Work.paysFor(header, { ...put, now: Date.now() }));
  const bits = (i) => { const h = sha256(new TextEncoder().encode(`foldbase-work/1|b|921600|${hour}|key/x|${i.toString(36)}`)); return h[0] === 0 && h[1] < 128; };
  let first = 0; while (!bits(first)) first++; assert.equal(nonce, first.toString(36), 'the first that will do, by the plain hash');
});
