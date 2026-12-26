// reading a site over the sealed line: what refuses a frame, character sets, a style's addresses, limits, and that none of it is written down. The page itself, a hostile one too: e2e/private-browsing.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cssAt, decode, follow, importsOf, open, policy, quirky, refusesFrame, SANDBOX } from '../sealed-page.mjs';

test('which answers refuse a frame', () => {
  const no = (h) => refusesFrame(new Headers(h));
  for (const h of [{ 'x-frame-options': 'DENY' }, { 'x-frame-options': 'sameorigin' }, { 'content-security-policy': "default-src *; frame-ancestors 'none'" }, { 'content-security-policy': "frame-ancestors 'self' https://a.example" }, { 'content-security-policy': "frame-ancestors *, frame-ancestors 'self'" }]) assert.equal(no(h), true, JSON.stringify(h));
  for (const h of [{}, { 'content-security-policy': "script-src 'self'" }, { 'content-security-policy': 'frame-ancestors https:', 'x-frame-options': 'DENY' }]) assert.equal(no(h), false, JSON.stringify(h));
});
test('character sets: the mark, the header, the page, else UTF-8', () => {
  const b = (...x) => Uint8Array.from(x), t = (s) => new TextEncoder().encode(s);
  assert.equal(decode(b(0xcf, 0xf0), 'text/html; charset=windows-1251'), '\u041f\u0440'); assert.equal(decode(b(...t('<meta charset="shift_jis">'), 0x93, 0xfa), 'text/html').at(-1), '\u65e5');
  assert.equal(decode(b(0xef, 0xbb, 0xbf, ...t('\u00e9')), 'text/html; charset=latin1'), '\u00e9'); assert.equal(decode(t('\u00e9'), 'text/html; charset=nonsense'), '\u00e9');
});
test('a style\u2019s addresses are made whole, and only web ones are kept', () => {
  const at = 'https://a.example/s/m.css';
  assert.equal(cssAt("x{background:url(../i.png)}y{src:url('//b.example/f.woff2')}", at), 'x{background:url("https://a.example/i.png")}y{src:url("https://b.example/f.woff2")}');
  assert.equal(cssAt('x{a:url(#g);b:url(data:image/png,x);c:url(file:///etc/x);d:url(javascript:x)}', at), 'x{a:url(#g);b:url(data:image/png,x);c:url("data:,");d:url("data:,")}');
  assert.deepEqual(importsOf('@import "a.css" print;@import url(b.css);p{}', at), { found: [{ url: 'https://a.example/s/a.css', media: 'print' }, { url: 'https://a.example/s/b.css', media: '' }], rest: 'p{}' });
});
const site = (pages) => { const s = { asked: [], opened: 0, closed: 0 }; s.make = async () => { s.opened++; return { async get(u) { s.asked.push(u); const [status, headers, body] = pages[u]; return { status, ok: status === 200, headers: new Headers(headers), body: new Response(body).body }; }, close() { s.closed++; } }; }; return s; };
test('it stays on https, stops going round, keeps to its limits, and gives the line back', async () => {
  const html = { 'content-type': 'text/html', 'x-frame-options': 'DENY' }, signal = () => new AbortController().signal;
  const s = site({ 'https://a.example/': [200, html, 'x'.repeat(5000)], 'https://a.example/p': [200, {}, 'y'.repeat(900)], 'https://r.example/': [302, { location: '/' }, ''], 'https://o.example/': [302, { location: 'https://o.example:8443/' }, ''] });
  const stop = new AbortController(), p = await open('https://a.example/', { session: s.make, signal: stop.signal, limits: { page: 1000, each: 1000, count: 1, idleMs: 20 } });
  assert.equal(p.html.length, 1000); assert.equal(p.cut, true); assert.equal((await p.part('https://a.example/p')).bytes.length, 900); assert.equal(await p.part('https://a.example/p'), null, 'one was the most');
  await new Promise((r) => setTimeout(r, 60)); assert.equal(s.opened, s.closed, 'an unused line is given back'); stop.abort(); assert.equal(await p.part('https://a.example/p'), null, 'nothing after leaving');
  await assert.rejects(open('https://r.example/', { session: s.make, signal: signal() }), /circles/); await assert.rejects(open('https://o.example/', { session: s.make, signal: signal() }), /secure connection/); assert.ok(s.asked.every((u) => /^https:\/\/[a-z.]+\//.test(u)));
  const n = s.asked.length; assert.equal(await p.part('http://127.0.0.1:80/'), null); assert.equal(s.asked.length, n);
});
test('a redirect to http is followed over https, as www.nytimes.com sends its feeds; one to another port is not', async () => {
  const asked = [], at = { 'https://www.nytimes.com/services/xml/rss/nyt/HomePage.xml': [301, { location: 'http://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml' }], 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml': [200, {}, '<rss></rss>'], 'https://p.example/': [302, { location: 'http://p.example:8080/' }] };
  const line = { get: async (u) => { asked.push(u); const [status, headers, body] = at[u] || [404, {}]; return new Response(body ?? null, { status, headers }); } };
  const { r, url } = await follow(line, 'https://www.nytimes.com/services/xml/rss/nyt/HomePage.xml', {}, 8);
  assert.equal(await r.text(), '<rss></rss>'); assert.equal(url, 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml'); assert.ok(asked.every((u) => u.startsWith('https://')));
  await assert.rejects(follow(line, 'https://p.example/', {}, 8), /secure connection/);
});
test('the frame may load nothing by address, and nothing here writes', () => {
  assert.ok(!/https?:|\*|'self'|unsafe-eval/.test(policy('x'))); assert.ok(!/same-origin|popups|navigation/.test(SANDBOX));
  for (const f of ['sealed-page.mjs', 'sealed-net.mjs', 'browser-host-framed.mjs']) assert.ok(!/localStorage|sessionStorage|indexedDB|caches\.|console\.\w|\bappend\(['"]|sendBeacon/.test(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')), f);
});
test('a site cannot stop Foldbase with a long style or a page of comments', () => {
  const at = 'https://a.example/s/m.css', n = 300_000, t0 = performance.now(); let made = 0;
  for (const t of ['url('.repeat(n), `url(${' '.repeat(n * 4)}`, 'url("'.repeat(n), "url('a' ".repeat(n), '@import a '.repeat(n), `@import ${' '.repeat(n)}`, '/*'.repeat(n), `/**/`.repeat(n)]) { importsOf(t, at); cssAt(t, at); }
  assert.ok(quirky('<!-- a -->'.repeat(n) + '<html>')); assert.ok(!quirky(` \n${'<!-- a --> '.repeat(40)}<!DOCTYPE html>`)); assert.ok(quirky('<!-- never closed'));
  made = cssAt('url(a)'.repeat(100_000), `https://a.example/${'p'.repeat(8000)}/`).length; assert.ok(made < 20e6, `${made}`);
  assert.ok(performance.now() - t0 < 20_000, `${performance.now() - t0} ms`);   // before: hours
});
test('a style\u2019s imports come first; one with ; in its address too', () => {
  assert.deepEqual(importsOf('@charset "utf-8";/* x */@layer a,b;@import url("https://f.example/css2?a=1;2") screen;p{}@import "late.css";', 'https://a.example/'), { found: [{ url: 'https://f.example/css2?a=1;2', media: 'screen' }], rest: '@charset "utf-8";@layer a,b;p{}@import "late.css";' });
});
