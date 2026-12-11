// the search bridge: the server asks for the page what a page cannot ask, from engines the person set by NAME; a key never leaves it; not set up is said, not covered over. Upstreams are faked; nothing here reaches a real engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeSearch, searchRoute, ENGINES } from '../search-bridge.mjs';

const answer = (body, status = 200) => async () => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const BRAVE = { web: { results: [{ title: 'Cats', url: 'https://example.org/cats', description: 'About <strong>cats</strong>' }, { title: 'Not a page', url: 'javascript:alert(1)', description: 'x' }, { title: 'Dogs', url: 'http://dogs.example/', description: 'd' }] } };
const SEARX = { results: [{ title: 'Cats', url: 'https://a.example/', content: 'one', engines: ['google', 'startpage'] }, { title: 'Cats 2', url: 'https://b.example/', content: 'two', engines: ['brave', 'google'] }, { title: 'ftp', url: 'ftp://c.example/', content: 'no', engines: ['bing'] }] };

test('nothing set: the state says so by name and a search is refused with how to set it up, never answered from somewhere else', async () => {
  const s = makeSearch({ env: {}, fetcher: async () => { throw new Error('nothing may be asked'); } });
  assert.deepEqual(s.status().engines.map((e) => [e.id, e.configured, e.needs]), [['brave', false, 'BRAVE_API_KEY'], ['searxng', false, 'SEARXNG_URL']]); assert.equal(s.status().active, null);
  await assert.rejects(s.ask('cats'), (e) => e.code === 'NOT_SET_UP' && /BRAVE_API_KEY or SEARXNG_URL/.test(e.message) && e.missing.length === 2);
  const bad = makeSearch({ env: { SEARXNG_URL: 'file:///etc/passwd', BRAVE_API_KEY: '   ' }, fetcher: async () => { throw new Error('nothing may be asked'); } });
  assert.equal(bad.status().active, null, 'an address that is not http(s), and a blank key, are not set up'); await assert.rejects(bad.ask('cats'), (e) => e.code === 'NOT_SET_UP');
});

test('Brave: the key goes in the one header the API asks for and nowhere else; what comes back is the page\'s own shape, with only addresses a page may open', async () => {
  const calls = [], s = makeSearch({ env: { BRAVE_API_KEY: 'the-secret-key' }, fetcher: async (u, i) => { calls.push([u, i]); return answer(BRAVE)(); } });
  assert.doesNotMatch(JSON.stringify(s.status()), /the-secret-key/, 'the state never carries the key'); assert.deepEqual([s.status().active, s.status().engines[0].site], ['brave', 'api.search.brave.com']);
  const r = await s.ask('how do cats purr'); assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://api.search.brave.com/res/v1/web/search?count=10&q=how%20do%20cats%20purr'); assert.equal(calls[0][1].headers['x-subscription-token'], 'the-secret-key');
  assert.equal(calls[0][1].referrerPolicy, 'no-referrer'); assert.ok(!('cookie' in calls[0][1].headers) && !('credentials' in calls[0][1]), 'no cookie goes out');
  assert.deepEqual(r.results.map((x) => x.url), ['https://example.org/cats', 'http://dogs.example/'], 'a javascript: address is not a result'); assert.deepEqual([r.engine.name, r.engine.site, r.via], ['Brave Search', 'api.search.brave.com', []]);
  assert.doesNotMatch(JSON.stringify(r), /the-secret-key/);
});

test('SearXNG: asked at the address the person set, JSON, and the engines that answered are passed on so the page can say who the results are from', async () => {
  const calls = [], s = makeSearch({ env: { SEARXNG_URL: 'http://localhost:8080/' }, fetcher: async (u, i) => { calls.push(u); return answer(SEARX)(); } });
  const r = await s.ask('cats'); assert.equal(calls[0], 'http://localhost:8080/search?format=json&q=cats');
  assert.deepEqual(r.results.map((x) => [x.url, x.description]), [['https://a.example/', 'one'], ['https://b.example/', 'two']]); assert.deepEqual([r.engine.site, r.via], ['localhost:8080', ['google', 'startpage', 'brave']]);
  const both = makeSearch({ env: { SEARXNG_URL: 'http://localhost:8080', BRAVE_API_KEY: 'k' }, fetcher: answer(SEARX) }); assert.equal(both.status().active, 'brave', 'the first set is the one asked, unless the page names another'); assert.equal((await both.ask('cats', 'searxng')).engine.id, 'searxng');
  await assert.rejects(makeSearch({ env: { SEARXNG_URL: 'http://localhost:8080' }, fetcher: answer(SEARX) }).ask('cats', '__proto__'), (e) => e.code === 'NOT_SET_UP', 'an engine that is not on the list cannot be named into');
});

test('what goes wrong is said plainly: a refused key, too many searches, a SearXNG that will not give JSON, a site that does not answer, words that are too many or none', async () => {
  const ask = (fetcher, env = { BRAVE_API_KEY: 'k' }, q = 'cats', timeout = 50) => makeSearch({ env, fetcher, timeout }).ask(q);
  await assert.rejects(ask(answer('no', 403)), (e) => e.code === 'UPSTREAM' && /answered 403 \(the key or the address was refused\)/.test(e.message));
  await assert.rejects(ask(answer('no', 429)), (e) => /answered 429 \(too many searches\)/.test(e.message));
  await assert.rejects(ask(answer('<html>Security check</html>'), { SEARXNG_URL: 'http://x.test' }), (e) => e.code === 'UPSTREAM' && /must allow format=json/.test(e.message));
  let aborted = false; const t0 = Date.now(); await assert.rejects(ask((u, i) => { i.signal.addEventListener('abort', () => { aborted = true; }); return new Promise(() => {}); }), (e) => e.code === 'UPSTREAM' && /did not answer within/.test(e.message)); assert.ok(aborted && Date.now() - t0 < 2000, 'the call is stopped, not left running');
  await assert.rejects(ask(async () => { throw new Error('ECONNREFUSED'); }), (e) => /could not be reached: ECONNREFUSED/.test(e.message));
  await assert.rejects(ask(answer(BRAVE), undefined, '   '), (e) => e.code === 'EMPTY'); await assert.rejects(ask(answer(BRAVE), undefined, 'x'.repeat(401)), (e) => e.code === 'TOO_LONG');
});

test('over a real socket: /search/state and /search/web with the server\'s own writer, a wrong method refused, an address that is not the bridge\'s left alone', async () => {
  const say = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const s = makeSearch({ env: { BRAVE_API_KEY: 'k' }, fetcher: answer(BRAVE) });
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); if (!(await searchRoute(req, res, u, s, say))) say(res, 404, { error: 'not here' }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await (await fetch(base + '/search/state')).json()).active, 'brave');
    const w = await (await fetch(base + '/search/web?q=cats')).json(); assert.equal(w.results.length, 2);
    assert.equal((await fetch(base + '/search/web?q=')).status, 400); assert.equal((await fetch(base + '/search/web?q=cats', { method: 'POST' })).status, 405); assert.equal((await fetch(base + '/search/other')).status, 404);
    const none = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); await searchRoute(req, res, u, makeSearch({ env: {} }), say); });
    await new Promise((r) => none.listen(0, '127.0.0.1', r)); try { const r = await fetch(`http://127.0.0.1:${none.address().port}/search/web?q=cats`); assert.equal(r.status, 501); assert.deepEqual((await r.json()).missing, ['BRAVE_API_KEY', 'SEARXNG_URL']); } finally { none.close(); }
  } finally { srv.close(); }
});

test('every engine on the list names an environment variable, so none is a typed-in key or address, and the list does not hold Startpage (no interface for programs: it is opened as a page, not scraped)', () => {
  for (const [id, e] of Object.entries(ENGINES)) assert.match(e.needs, /^[A-Z_]+$/, id);
  assert.deepEqual(Object.keys(ENGINES), ['brave', 'searxng']);
});
