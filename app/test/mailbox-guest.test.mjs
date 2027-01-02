// A stranger's box on a mailbox is a cache, not a store: small, short-lived. The owner's own things and vouched boxes are left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../mailbox/mailbox.mjs';
import { PASS_HEADER, POOL_HEADER, boxOf, newPool, poolFor } from '../keys/def-ground/box.mjs';
import * as Work from '../relay-work.mjs';

const TOKEN = 'test-token-' + 'x'.repeat(20), DAY = 86_400_000, pass = (c) => c.repeat(64);
const setup = async (t, opts) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mbg-'));
  const s = await serve({ datadir: dir, token: TOKEN, open: true, ...opts });
  t.after(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, url: `http://127.0.0.1:${s.port}` };
};
async function put(url, who, name, size) {
  const body = new Uint8Array(size), box = await boxOf(who), headers = { [PASS_HEADER]: who };
  const send = (h) => fetch(`${url}/v1/objects/${name}`, { method: 'PUT', headers: { ...headers, ...h }, body });
  let r = await send({});
  if (r.status === 428) { const { work } = await r.json(); r = await send({ [Work.WORK_HEADER]: await Work.solve({ box, name, size, ...work }) }); }
  return r.status;
}
const owner = (url, method, name, body) => fetch(`${url}/v1/objects/${name}`, { method, headers: { authorization: `Bearer ${TOKEN}` }, body }).then((r) => r.status);

test('a guest box holds no more than its share, and guests together no more than theirs', async (t) => {
  const { url } = await setup(t, { guestDays: 7, guestBox: 3000, guestTotal: 7500 });   // counted as stored, which is larger than what was sent
  assert.equal(await put(url, pass('a'), 'one', 2000), 201);
  assert.equal(await put(url, pass('a'), 'two', 2000), 507, 'over this box');
  assert.equal(await put(url, pass('b'), 'one', 2500), 201);
  assert.equal(await put(url, pass('c'), 'one', 2500), 507, 'over all guests');
  assert.equal(await owner(url, 'PUT', 'mine', new Uint8Array(20_000)), 201, 'the owner is not a guest');
});

test('what a guest left goes after its days; the owner and a vouched box keep theirs', async (t) => {
  let ahead = 0;
  const { dir, url } = await setup(t, { guestDays: 7, guestEveryMs: 20, now: () => Date.now() + ahead });
  const a = pass('a'), v = pass('e');
  fs.mkdirSync(path.join(dir, 'vouch'), { recursive: true }); fs.writeFileSync(path.join(dir, 'vouch', await boxOf(v)), '');
  assert.equal(await put(url, a, 'one', 100), 201);
  assert.equal(await put(url, v, 'one', 100), 201);
  assert.equal(await owner(url, 'PUT', 'mine', 'x'), 201);
  const get = (who) => fetch(`${url}/v1/objects/one`, { headers: { [PASS_HEADER]: who } }).then((r) => r.status);
  ahead = 6 * DAY; await new Promise((r) => setTimeout(r, 100)); assert.equal(await get(a), 200, 'still there before its time');
  ahead = 8 * DAY; await new Promise((r) => setTimeout(r, 100));
  assert.equal(await get(a), 404);
  assert.equal(await get(v), 200);
  assert.equal(await owner(url, 'GET', 'mine'), 200);
});

test('without the setting nothing changes', async (t) => {
  const { url } = await setup(t, {});
  assert.equal(await put(url, pass('a'), 'big', 10_000), 201);
});

test('a guest box that was full of objects has room again once they are gone', async (t) => {
  let ahead = 0; const { url } = await setup(t, { guestDays: 7, guestEveryMs: 20, now: () => Date.now() + ahead, limits: { boxObjects: 2 } }), a = pass('a');
  assert.equal(await put(url, a, 'one', 100), 201); assert.equal(await put(url, a, 'two', 100), 201); assert.equal(await put(url, a, 'three', 100), 507);
  ahead = 8 * DAY; await new Promise((r) => setTimeout(r, 150)); ahead = 0;
  assert.equal(await put(url, a, 'three', 100), 201, 'the count went down with what was shredded');
});

test('a mailbox that gives each person so much counts all their boxes together, and says what is used; one that was not told to limits nobody', async (t) => {
  const { url } = await setup(t, { poolBytes: 4000 }), me = newPool(), headers = async (c, k = me) => ({ [PASS_HEADER]: pass(c), [POOL_HEADER]: poolFor(k, await boxOf(pass(c))) });
  const send = async (c, name, size, k) => { const h = await headers(c, k), body = new Uint8Array(size), go = (x) => fetch(`${url}/v1/objects/${name}`, { method: 'PUT', headers: { ...h, ...x }, body }); let r = await go({}); if (r.status === 428) { const { work } = await r.json(); r = await go({ [Work.WORK_HEADER]: await Work.solve({ box: await boxOf(pass(c)), name, size, ...work }) }); } return r.status; };
  assert.equal(await send('a', 'one', 2500), 201); assert.equal(await send('b', 'one', 2500), 507, 'another space of the same person'); assert.equal(await send('b', 'one', 2500, newPool()), 201, 'somebody else');
  const r = await fetch(`${url}/v1/pool`, { headers: await headers('a') }), v = await r.json(); assert.equal(v.most, 4000); assert.ok(v.used >= 2500 && v.used < 2700, String(v.used));
  assert.equal((await fetch(`${url}/v1/pool`, { headers: { [PASS_HEADER]: pass('a') } })).status, 401); assert.equal(await owner(url, 'PUT', 'mine', new Uint8Array(20_000)), 201, 'whoever holds the token has no limit');
  const free = await setup(t, {}); assert.equal((await fetch(`${free.url}/v1/pool`)).status, 404);
});
