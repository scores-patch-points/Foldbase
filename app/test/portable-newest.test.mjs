// The one-file app cannot replace itself: it can only say that a newer one is out, and hand over the bytes that were named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newest, NEWEST } from '../portable/open.mjs';
import { sha256hex } from '../release.mjs';

const NONE = { signers: [], need: 0 }, page = new TextEncoder().encode('<!doctype html>new');
const site = (files) => async (u) => { const f = files[String(u).slice(NEWEST.length)]; return f === undefined ? new Response('', { status: 404 }) : new Response(f); };

test('the same version, no answer and signed releases say nothing', async () => {
  const at = JSON.stringify({ version: 'b' });
  assert.equal(await newest({ mine: 'b', trust: NONE, get: site({ 'portable.json': at }) }), null);
  assert.equal(await newest({ mine: 'a', trust: NONE, get: site({}) }), null);
  assert.equal(await newest({ mine: 'a', trust: NONE, get: async () => { throw new Error('offline'); } }), null);
  assert.equal(await newest({ mine: '', trust: NONE, get: site({ 'portable.json': at }) }), null, 'not the one-file app');
  assert.equal(await newest({ mine: 'a', trust: { signers: ['x'], need: 1 }, get: site({ 'portable.json': at }) }), null);
});

test('a newer one is handed over only when it is the bytes that were named', async () => {
  const given = [], give = (name, bytes) => given.push([name, bytes.length]), version = await sha256hex(page);
  await (await newest({ mine: 'a', trust: NONE, give, get: site({ 'portable.json': JSON.stringify({ version }), 'foldbase.html': page }) })).save();
  assert.deepEqual(given, [['foldbase.html', page.length]]);
  const other = await newest({ mine: 'a', trust: NONE, give, get: site({ 'portable.json': JSON.stringify({ version }), 'foldbase.html': 'something else' }) });
  await assert.rejects(other.save(), /not what was named/);   // regex-ok: our own message
  assert.equal(given.length, 1);
});
