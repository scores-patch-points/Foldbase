// the speech program comes from a public host: it runs only when it is exactly the files transcribe.mjs names (app/transcribe.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { load, CODE } from '../transcribe.mjs';

test('every file of the speech program is asked for with its hash, and one that differs stops it', async () => {
  const real = globalThis.fetch, asked = [];
  // a host that sends other bytes, and a fetch that checks as a browser does
  globalThis.fetch = async (url, o = {}) => { asked.push([url, o.integrity]); const body = Buffer.from('globalThis.__ran=1;export const pipeline=0'); if (o.integrity && o.integrity !== `sha384-${crypto.createHash('sha384').update(body).digest('base64')}`) throw new TypeError('Failed to fetch'); return new Response(body); };
  try { await assert.rejects(load(), /Failed to fetch/); } finally { globalThis.fetch = real; }
  assert.equal(globalThis.__ran, undefined); assert.equal(asked.length, 3);
  for (const [url, hash] of asked) { assert.match(hash || '', /^sha384-[A-Za-z0-9+/]{64}$/); assert.equal(hash, CODE[url.split('/').pop()]); }
});
test('no part of the app imports code straight from another site', () => {
  const dir = new URL('../', import.meta.url), bad = [];
  for (const f of fs.readdirSync(dir)) if (/\.(m?js|html)$/.test(f) && /\bimport\(\s*['"`]https?:|\bfrom\s*['"]https?:|<script[^>]+src=["']https?:/.test(fs.readFileSync(new URL(f, dir), 'utf8'))) bad.push(f);   // regex-ok: imports in source
  assert.deepEqual(bad, []);
});
