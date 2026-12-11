// webcache.js: every call to the outside goes through one crossing that keeps what comes back on this device, says what it asked and from where, and shows an older answer rather than none. Run here with a
// stand-in for the site and for the browser's storage; the pages read are checked to reach the Ask through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
function load(extra = {}) {
  const ctx = vm.createContext({ Date, Math, Number, String, JSON, Map, Object, Promise, URL, Error, Request, Response, encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout, AbortController, ...extra });
  vm.runInContext(read('webcache.js') + '\n;globalThis.api = { webKey, webWhat, webFresh, webLog, webMemoryStore, webCacheStore, webGet, webKeep, webKept, webCount, WEB_AGE, WEB_LOG_MAX };', ctx);
  return ctx.api;
}
const answer = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body });
function site(replies) { const calls = []; const f = async (u, i) => { calls.push([u, i]); const r = replies.shift(); if (r instanceof Error) throw r; return r; }; f.calls = calls; return f; }
const clock = (t0 = 1_000_000) => { let t = t0; const now = () => t; now.add = (ms) => { t += ms; }; return now; };

test('a call is made once, kept, and then answered from here while it is fresh, with nothing sent but the address', async () => {
  const w = load(), store = w.webMemoryStore(), now = clock(), f = site([answer('{"a":1}')]), url = 'https://example.org/api?x=1#frag';
  const first = await w.webGet(url, { store, fetcher: f, now, age: 1000 }); assert.deepEqual(plain(first), { data: { a: 1 }, from: 'network', at: 1_000_000 });
  assert.deepEqual([f.calls[0][1].referrerPolicy, f.calls[0][1].credentials, typeof f.calls[0][1].signal], ['no-referrer', 'omit', 'object'], 'no referrer and no cookies go with it, and a way to stop the call'); assert.equal(f.calls[0][0], url);
  now.add(999); const again = await w.webGet(url, { store, fetcher: f, now, age: 1000 }); assert.equal(again.from, 'cache'); assert.equal(f.calls.length, 1, 'asking twice costs nothing');
  assert.deepEqual(plain(await store.keys()), ['https://example.org/api?x=1'], 'kept without the fragment, which a site never sees');
  assert.equal((await w.webGet('https://example.org/api?x=1#other', { store, fetcher: f, now, age: 1000 })).from, 'cache', 'so a different fragment is the same call');
});

test('once it is older than it is good for it is asked for again, and when the site cannot be reached the older one is shown and marked, never dropped', async () => {
  const w = load(), store = w.webMemoryStore(), now = clock(), u = 'https://example.org/a';
  await w.webGet(u, { store, now, age: 1000, fetcher: site([answer('{"v":1}')]) }); now.add(5000);
  const f = site([answer('{"v":2}')]); const fresh = await w.webGet(u, { store, now, age: 1000, fetcher: f }); assert.deepEqual([fresh.from, fresh.data.v], ['network', 2], 'asked again once stale');
  now.add(5000); const down = await w.webGet(u, { store, now, age: 1000, fetcher: site([new Error('offline')]) }); assert.deepEqual([down.from, down.data.v, down.at], ['cache-older', 2, 1_005_000], 'the older answer, with the time it was fetched');
  await assert.rejects(w.webGet('https://example.org/never', { store, now, fetcher: site([new Error('offline')]) }), /offline/, 'nothing kept and no site: it fails, and says why');
});

test('what is not what was asked for is not kept: a refusal, a server error, or text that does not parse', async () => {
  const w = load(), store = w.webMemoryStore(), now = clock();
  await assert.rejects(w.webGet('https://example.org/429', { store, now, fetcher: site([answer('slow down', 429)]) }), (e) => e.status === 429 && /answered 429/.test(e.message));
  await assert.rejects(w.webGet('https://example.org/html', { store, now, fetcher: site([answer('<html>not json</html>')]) }), SyntaxError);
  assert.deepEqual(plain(await store.keys()), [], 'neither was kept');
  const t = await w.webGet('https://example.org/t', { store, now, as: 'text', fetcher: site([answer('plain words')]) }); assert.equal(t.data, 'plain words');
});

test('every call is noted: where it came from, which site, and what it asked for, so a person can read back what went out', async () => {
  const w = load(), store = w.webMemoryStore(), now = clock();
  await w.webGet('https://en.wikipedia.org/w/api.php?titles=Ada', { store, now, age: 10, fetcher: site([answer('{}')]) }); await w.webGet('https://en.wikipedia.org/w/api.php?titles=Ada', { store, now, age: 10, fetcher: site([]) });
  now.add(100); await w.webGet('https://en.wikipedia.org/w/api.php?titles=Ada', { store, now, age: 10, fetcher: site([new Error('x')]) }); await assert.rejects(w.webGet('https://example.net/b', { store, now, fetcher: site([new Error('x')]) }));
  const log = plain(w.webLog()).slice(-4); assert.deepEqual(log.map((x) => x.how), ['network', 'cache', 'cache-older', 'failed']); assert.deepEqual([log[0].site, log[0].what], ['en.wikipedia.org', '/w/api.php?titles=Ada']); assert.equal(log[0].status, 200);
  for (let i = 0; i < w.WEB_LOG_MAX + 20; i++) await w.webGet('https://example.org/n' + i, { store, now, fetcher: site([answer('{}')]) }); assert.equal(w.webLog().length, w.WEB_LOG_MAX, 'the log is capped');
  assert.deepEqual(plain(w.webWhat('not an address')), { site: '?', what: 'not an address' });
});

test('a text can be kept by name with no call, read back, and counted, so a page that was read can be asked about later', async () => {
  const w = load(), store = w.webMemoryStore(), now = clock();
  await w.webKeep('page:pabc', 'Ada Lovelace was an English mathematician.', { store, now }); assert.equal(await w.webKept('page:pabc', { store }), 'Ada Lovelace was an English mathematician.'); assert.equal(await w.webKept('page:none', { store }), null);
  assert.equal(await w.webCount({ store }), 1); assert.equal(w.webFresh(5, 10, 6), true); assert.equal(w.webFresh(5, 10, 5), false); assert.equal(w.webFresh(NaN, 10, 5), false, 'an answer with no time is not fresh');
});

test('in the browser it is kept in Cache Storage under this device and site only, and in memory where there is none', async () => {
  const bank = new Map(), caches = { open: async () => ({ match: async (r) => bank.get(r.url) || undefined, put: async (r, resp) => { bank.set(r.url, resp); }, keys: async () => [...bank.keys()].map((url) => ({ url })) }), delete: async () => { bank.clear(); return true; } };
  const w = load({ caches }), store = w.webCacheStore(); await store.put('https://example.org/a?b=1', { text: 'hello', at: 42 });
  assert.deepEqual(plain(await store.get('https://example.org/a?b=1')), { text: 'hello', at: 42 }); assert.deepEqual(plain(await store.keys()), ['https://example.org/a?b=1'], 'the address round-trips through its key'); assert.equal(await store.get('https://nowhere'), null);
  assert.ok([...bank.keys()][0].startsWith('https://cache.invalid/'), 'under a name no site can ask for'); await store.clear(); assert.deepEqual(plain(await store.keys()), []);
  const none = load({ caches: undefined }), mem = none.webCacheStore(); await mem.put('k', { text: 't', at: 1 }); assert.equal((await mem.get('k')).text, 't', 'memory when the browser has no Cache Storage');
  const broken = load({ caches: { open: async () => { throw new Error('refused'); } } }).webCacheStore(); assert.equal(await broken.get('k'), null); await broken.put('k', { text: 't', at: 1 });   // a refused store does not stop the answer being used
});

test('the page reaches the outside only through it, the pages read reach Ask as passages with their own addresses, and Ask can find them', async () => {
  const pr = read('pageread.js'), page = read('index.html');
  assert.ok(!/\bfetch\(/.test(pr), 'pageread.js makes no call of its own'); // regex-ok: reading our own source for a call
  assert.ok(pr.includes("webGet(u, { as: 'json', age: WEB_AGE.article })") && pr.includes('origin=*') && pr.includes('encodeURIComponent(title)'), 'the Wikipedia call is asked for by title through the cache');
  assert.ok(page.indexOf('<script src="./webcache.js">') > 0 && page.indexOf('<script src="./webcache.js">') < page.indexOf('<script src="./pageread.js">'));
  assert.ok(page.includes("for(const p of (typeof prAskPassages==='function'?prAskPassages():[]))extra.push(p);"), 'chatView gives Ask the pages read');
  assert.ok(page.includes('(?:file|tb|doc|cell|mail|cal|ct|page):') && page.includes("else if(k==='page')") && page.includes("k==='page'?'globe'"), 'a citation of a page is a link with its title and an icon');
  assert.ok(page.includes("if(typeof prWarm==='function')prWarm();ENGINE.onChange("), 'after a reload the kept pages are brought back for Ask');
  const Chat = await import('../vendor/chat/index.mjs'), lines = ['Ada Lovelace was an English mathematician.', 'Charles Babbage designed the Analytical Engine in London.', 'Babbage never built the Analytical Engine.'];
  const extra = lines.map((t, i) => ({ addr: 'page:pabc.' + (i + 1), kind: 'page', title: 'Ada (sample)', text: t })), r = await Chat.ask({ q: 'Who designed the Analytical Engine?', view: { docs: [], tables: [], files: [], extra } });
  assert.deepEqual(r.sources.map((s) => s.addr).sort(), ['page:pabc.2', 'page:pabc.3'], 'Ask finds the lines that bear on the question, by their own addresses');
});

test('a site that does not answer is given up on after the time allowed, the call is stopped, and an older kept answer is shown instead when there is one; the page is never held', async () => {
  const w = load(), store = w.webMemoryStore(), now = clock(); let signal;
  const never = (u, i) => { signal = i.signal; return new Promise(() => {}); };
  const t0 = Date.now(); await assert.rejects(w.webGet('https://slow.example/a', { store, now, fetcher: never, timeout: 30 }), (e) => e.timeout === true && /did not answer within 0 seconds|did not answer within \d+ seconds/.test(e.message)); assert.ok(Date.now() - t0 < 2000);
  assert.equal(signal.aborted, true, 'the call itself is stopped, not left running'); assert.equal(w.webLog().at(-1).how, 'failed');
  // a real fetch rejects the moment it is aborted: the person is still told the site did not answer, not that a signal was aborted
  const real = (u, i) => new Promise((_, no) => i.signal.addEventListener('abort', () => no(new DOMException('signal is aborted without reason', 'AbortError')))); await assert.rejects(w.webGet('https://slow.example/c', { store, now, fetcher: real, timeout: 30 }), (e) => e.timeout === true && /did not answer within/.test(e.message) && !/aborted/.test(e.message));
  await w.webGet('https://slow.example/b', { store, now, age: 10, fetcher: site([answer('{"v":1}')]) }); now.add(100);
  const old = await w.webGet('https://slow.example/b', { store, now, age: 10, fetcher: never, timeout: 30 }); assert.deepEqual([old.from, old.data.v], ['cache-older', 1], 'what is kept is shown rather than a wait');
  assert.equal(w.WEB_TIMEOUT === undefined, true, 'the default is not exported: a caller says its own time when it wants another');
});
