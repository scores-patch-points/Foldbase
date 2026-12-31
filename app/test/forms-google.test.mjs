// forms-google.test.mjs: a form answered through a Google Form. Google is a stand-in here: nothing is sent anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../forms-google.mjs';
import { newInboxKey, sealWith, collect, defaultForm } from '../forms.mjs';

const json = (v, status = 200) => new Response(JSON.stringify(v), { status });
const action = 'https://docs.google.com/forms/d/e/abc_-1/formResponse';

function google() {
  const calls = [], answers = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, ...init });
    if (url === action) { answers.push(new URLSearchParams(init.body).get('entry.255')); return new Response(''); }
    if (url.endsWith('/v1/forms')) return json({ formId: 'F1', responderUri: 'https://docs.google.com/forms/d/e/abc_-1/viewform' });
    if (url.endsWith(':batchUpdate')) return json({ replies: [{ createItem: { questionId: ['ff'] } }] });
    if (url.includes('/responses')) return json({ responses: answers.map((value, i) => ({ responseId: `r${i}`, createTime: '2026-12-28T00:00:00Z', answers: { ff: { textAnswers: { answers: [{ value }] } } } })) });
    return json({});
  };
  return { calls, answers, fetcher };
}

test('the form is made, published and opened to anyone with the link', async () => {
  const g = google();
  assert.deepEqual(await G.makeForm({ token: 't', title: 'People', fetcher: g.fetcher }), { formId: 'F1', action, entry: '255' });
  const bodies = g.calls.map((c) => JSON.parse(c.body));
  assert.deepEqual(bodies[2].publishSettings.publishState, { isPublished: true, isAcceptingResponses: true });
  assert.deepEqual(bodies[3], { type: 'anyone', role: 'reader', view: 'published' });
});

test('a sealed answer goes out, comes back and becomes one row, once', async () => {
  const g = google(), key = await newInboxKey();
  const table = { id: 't1', name: 'People', f: [{ id: 'name', n: 'Name', t: 'text' }], r: [] }, conf = defaultForm(table);
  const sealed = await sealWith(key.pub, 'form1', { sid: 'a'.repeat(24), at: 0, answers: { name: 'Ada Lovelace' } });
  await G.deliverToGoogle({ action, entry: '255' }, sealed, g.fetcher);
  assert.equal(g.calls[0].mode, 'no-cors');
  assert.ok(!g.answers[0].includes('Ada') && g.answers[0].length <= G.MAX_CHARS);
  g.answers.push('not base64 !!');   // anyone can post junk
  const taken = new Set(), rows = [];
  const source = G.googleSource({ formId: 'F1', token: 't', taken, fetcher: g.fetcher });
  const run = () => collect({ server: source, id: 'form1', privateKey: key.priv, table, conf, keep: async (row) => rows.push(row) });
  assert.deepEqual(await run(), { added: 1, unreadable: 1 });
  assert.equal(rows[0].v.name, 'Ada Lovelace');
  assert.deepEqual(await run(), { added: 0, unreadable: 1 });   // taken answers stay taken, so a deleted row does not come back
});

test('too long an answer is refused before anything is sent, and so are files', async () => {
  const g = google(), key = await newInboxKey();
  const big = await sealWith(key.pub, 'f', { answers: { a: 'x'.repeat(17000) } });
  await assert.rejects(G.deliverToGoogle({ action, entry: '1' }, big, g.fetcher), /too long/);
  assert.equal(g.calls.length, 0);
  assert.match(G.refusal([{ type: 'file' }]), /cannot take files/);
  assert.equal(G.refusal([{ type: 'signaturepad' }]), '');
});

test('the link carries the form, and only to Google', async () => {
  const form = { id: 'f', def: { pages: [] }, look: { accent: '#000' }, pub: 'xw1.00', action, entry: '255' };
  const packed = (await G.linkFor('https://x.test/form.html', form)).split('#g=')[1];
  assert.deepEqual(await G.readLink(packed), form);
  const bad = (await G.linkFor('https://x.test/form.html', { ...form, action: 'https://evil.test/formResponse' })).split('#g=')[1];
  await assert.rejects(G.readLink(bad), /not safe/);
  await assert.rejects(G.deliverToGoogle({ action: 'https://evil.test/', entry: '1' }, new Uint8Array(1), google().fetcher), /not safe/);
});

test('a project without Forms switched on says so', async () => {
  const fetcher = async () => new Response('{"reason":"SERVICE_DISABLED"}', { status: 403 });
  await assert.rejects(G.makeForm({ token: 't', title: 'x', fetcher }), (e) => e.code === 'off');
});
