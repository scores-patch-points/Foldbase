// oc-find.test.mjs: a page with no server of its own asks a few addresses, and can tell "here but locked", "not here" and
// "would not answer this page" apart — because a person needs different help for each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe, findOc, place, handoff, loopback, isBridgeUrl, CANDIDATES } from '../oc-find.mjs';

const answer = (status, info = {}) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => info });
const refuse = (why = 'Failed to fetch') => async () => { throw new Error(why); };
/** one fetch that knows a few addresses, and refuses the rest */
const ask = (map) => async (url) => {
  const at = url.replace(/\/api\/info$/, '');
  if (!map[at]) throw new Error('unexpected address ' + url);
  return map[at](url);
};

test('an address that answers is open, and its info is kept', async () => {
  const r = await probe('http://127.0.0.1:4096/', { fetchImpl: answer(200, { version: '2.0.29' }) });
  assert.deepEqual([r.url, r.state, r.info.version], ['http://127.0.0.1:4096', 'open', '2.0.29']);
});

test('a 401 is "locked", not "absent": the server is there and wants a password or a code', async () => {
  assert.equal((await probe('http://x', { fetchImpl: answer(401) })).state, 'locked');
});

test('a fetch that throws is "refused" — and the reason is kept, so the page can name CORS', async () => {
  const r = await probe('http://x', { fetchImpl: refuse('CORS: no Access-Control-Allow-Origin') });
  assert.equal(r.state, 'refused');
  assert.match(r.why, /CORS/);
});

test('another program on the port is passed over, not reported as OpenCode', async () => {
  assert.equal((await probe('http://x', { fetchImpl: answer(404) })).state, 'absent');
});

test('the first address that answers wins, in the order the page offers them', async () => {
  const impl = ask({
    'http://127.0.0.1:4096': answer(200, { version: '2.0.29' }),
    'http://127.0.0.1:49374': answer(200, { version: 'other' }),
  });
  const r = await findOc({ fetchImpl: impl, urls: ['/oc', 'http://127.0.0.1:4096', 'http://127.0.0.1:49374'] });
  assert.equal(r.found.url, 'http://127.0.0.1:4096');
  assert.equal(r.tried.length, 3);
});

test('nothing open but something locked: the page is told which address to ask about', async () => {
  const impl = ask({ 'http://127.0.0.1:4096': answer(401) });
  const r = await findOc({ fetchImpl: impl, urls: ['/oc', 'http://127.0.0.1:4096'] });
  assert.equal(r.found, null);
  assert.deepEqual(r.locked, ['http://127.0.0.1:4096']);
});

test('nothing anywhere: no server, nothing locked, and every address is still reported', async () => {
  const r = await findOc({ fetchImpl: refuse(), urls: ['/oc', 'http://127.0.0.1:4096'] });
  assert.equal(r.found, null);
  assert.deepEqual(r.locked, []);
  assert.deepEqual(r.tried.map((t) => t.state), ['refused', 'refused']);
});

test("the candidates lead with this page's own server: it needs no CORS at all", () => {
  assert.equal(CANDIDATES[0], '/oc');
  assert.ok(CANDIDATES.includes('http://127.0.0.1:4096'));
});

test('an address on another machine is used only encrypted: https, or an onion service', () => {
  assert.equal(place('https://pocket.example').kind, 'encrypted');
  assert.equal(place('https://abc123.onion').kind, 'encrypted');
  assert.equal(place('http://10.0.0.5:4096').kind, 'plain');
  assert.equal(place('http://192.168.1.9:4096').kind, 'plain');
});

test('this computer needs no encryption, and a relative /oc is judged by the page it sits on', () => {
  for (const u of ['http://127.0.0.1:4096', 'http://localhost:4096', 'http://[::1]:4096']) assert.equal(place(u).kind, 'this computer', u);
  assert.equal(place('/oc', 'https://fold.example/app/').kind, 'encrypted');
  assert.equal(place('/oc', 'http://192.168.1.9:8852/').kind, 'plain');
  assert.equal(loopback('127.0.0.1'), true);
  assert.equal(loopback('flaky.example'), false);
});

test('a plain address on another machine is never asked, and is reported rather than silently dropped', async () => {
  let asked = 0;
  const r = await findOc({ fetchImpl: async () => { asked++; return { ok: true, status: 200, json: async () => ({}) }; }, urls: ['http://10.0.0.5:4096'] });
  assert.equal(asked, 0, 'nothing is sent to it');
  assert.equal(r.found, null);
  assert.deepEqual(r.unencrypted, ['http://10.0.0.5:4096']);
});

test('a device in the pocket is asked before this computer, and wins when both answer', async () => {
  const impl = ask({
    'https://pocket.example': answer(200, { version: 'pocket' }),
    'http://127.0.0.1:4096': answer(200, { version: 'here' }),
  });
  const r = await findOc({ fetchImpl: impl, pocket: 'https://pocket.example', urls: ['http://127.0.0.1:4096'] });
  assert.equal(r.found.url, 'https://pocket.example');
  assert.equal(r.found.kind, 'encrypted');
  assert.equal(r.found.info.version, 'pocket');
});

test('a pocket address that is not encrypted is refused even when it answers', async () => {
  let asked = 0;
  const r = await findOc({ fetchImpl: async () => { asked++; return { ok: true, status: 200, json: async () => ({}) }; }, pocket: 'http://10.0.0.5:4096', urls: [] });
  assert.equal(asked, 0);
  assert.deepEqual(r.unencrypted, ['http://10.0.0.5:4096']);
});

test('a handoff carries the device\'s address and its one-use code in the link, in the three forms it may arrive', () => {
  assert.deepEqual(handoff('#oc=https://pocket.example#abc123'), { url: 'https://pocket.example', code: 'abc123' });
  assert.deepEqual(handoff('#oc=https://pocket.example'), { url: 'https://pocket.example', code: '' });
  assert.deepEqual(handoff('#oc=abc123'), { url: '', code: 'abc123' });
  assert.deepEqual(handoff('#oc=abc123,https://pocket.example'), { url: 'https://pocket.example', code: 'abc123' });
  assert.equal(handoff(''), null);
  assert.equal(handoff('#dev'), null);
});


test('a /oc address is given the server key as a Bearer token; a plain OpenCode server gets a Basic password', async () => {
  const seen = [];
  const impl = async (url, init) => { seen.push([url, init.headers.authorization]); return { ok: true, status: 200, json: async () => ({}) }; };
  await probe('https://pocket.example/oc', { fetchImpl: impl, password: 'the-key' });
  await probe('http://127.0.0.1:4096', { fetchImpl: impl, password: 'pw', username: 'opencode' });
  assert.deepEqual(seen, [
    ['https://pocket.example/oc/api/info', 'Bearer the-key'],
    ['http://127.0.0.1:4096/api/info', 'Basic ' + btoa('opencode:pw')],
  ]);
});

test('isBridgeUrl says which addresses are this app\'s own server, by the address alone', () => {
  for (const u of ['/oc', 'https://pocket.example/oc', 'https://pocket.example/oc/']) assert.equal(isBridgeUrl(u), true, u);
  for (const u of ['https://pocket.example', 'http://127.0.0.1:4096', 'https://x.example/oc2', '/ochre']) assert.equal(isBridgeUrl(u), false, u);
});

