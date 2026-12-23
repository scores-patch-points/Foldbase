// public forms: the definition, the page and the sealing (carrying them is tested in inbox.test.mjs and forms-matrix.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as F from '../forms.mjs';

const ID = 'ab'.repeat(16);
const TABLE = () => ({ id: 't1', name: 'Volunteers', f: [{ id: 'f1', n: 'Name', t: 'text' }, { id: 'f2', n: 'Shift', t: 'single' }, { id: 'f3', n: 'Photo', t: 'attach' }, { id: 'f4', n: 'Total', t: 'formula' }], r: [{ id: 'r1', v: { f2: 'Morning' } }] });
const sid = () => F.randomHex(12);

test('a form made from a table asks what a stranger can answer, named by field id', () => {
  const qs = F.questions(F.defaultForm(TABLE()).def);
  assert.deepEqual(qs.map((q) => q.name), ['f1', 'f2', 'f3']);
  assert.deepEqual(qs[1].choices, ['Morning']);
  assert.equal(qs[2].type, 'file');
});

test('a reply opens only with the form key, only for that form, and not if altered', async () => {
  const a = await F.newInboxKey(), b = await F.newInboxKey(), sealed = await F.sealWith(a.pub, ID, { sid: sid(), answers: { f1: 'SECRET-NAME' } });
  assert.equal((await F.openReply(a.priv, ID, sealed)).answers.f1, 'SECRET-NAME');
  assert.equal(await F.openReply(b.priv, ID, sealed), null);
  assert.equal(await F.openReply(a.priv, 'cd'.repeat(16), sealed), null);
  const bent = sealed.slice(); bent[bent.length - 1] ^= 1; assert.equal(await F.openReply(a.priv, ID, bent), null);
  assert.ok(!Buffer.from(sealed).includes('SECRET-NAME'));
});

test('the page is one file that carries its definition safely and no private key', async () => {
  const key = await F.newInboxKey(), conf = F.defaultForm(TABLE());
  conf.def.title = '</script><script>alert(1)</script>'; conf.look.css = '</style><script>alert(2)</script>';
  const page = F.buildPage({ id: ID, conf, pub: key.pub, submit: `https://x.example/f/${ID}`, lib: { core: '/*core*/', ui: '/*ui*/', css: '/*css*/', kem: '/*kem*/' } });
  const markup = page.replace(/<style>[\s\S]*?<\/style>/g, '');   // what the browser reads outside the style blocks
  assert.ok(!markup.includes('<script>alert'));
  assert.ok(!page.includes(key.priv.d));
  const scripts = [...markup.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 4);
  new vm.Script(scripts[3]);   // the page's own script, written from function source, parses
});

test('only declared questions become a row, and an uploaded file keeps no path', () => {
  const table = TABLE(); table.f.push({ id: 'f9', n: 'Submitted', t: 'datetime' });
  const row = F.replyToRow(table, F.defaultForm(table), { sid: sid(), at: Date.parse('2026-12-07T10:00:00Z'), answers: { f1: 'a', f4: 'not asked', fZ: 'not a question', f3: [{ name: '../a.txt', content: 'data:text/plain;base64,aGVsbG8=' }] } }, 0);
  assert.deepEqual(Object.keys(row.v).sort(), ['f1', 'f3', 'f9']);
  assert.equal(row.v.f9, '2026-12-07 10:00');
  assert.equal(new TextDecoder().decode(row.files[0].bytes), 'hello');
  assert.ok(!row.files[0].name.includes('/'));
});
