// oc-find.test.mjs: a page with no server of its own asks a few addresses, and can tell "here but locked", "not here" and
// "would not answer this page" apart — because a person needs different help for each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe, findOc, CANDIDATES } from '../oc-find.mjs';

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
