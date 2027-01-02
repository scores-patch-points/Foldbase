// the web version's host, as a hostile site or a wrong setting would meet it: never Foldbase inside itself, never direct where the line was promised, and never "hidden" where it is not
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { framedHost } from '../browser-host-framed.mjs';

const world = (go, over = {}) => {
  const frames = [], said = [], asked = [], doc = { createElement: () => { const f = { style: {}, contentWindow: {}, setAttribute() {}, addEventListener() {}, remove() {} }; frames.push(f); return f; } };
  const line = { pipes: () => 1, ownPipe: () => false, siteSession() {}, open: async (u, o) => { asked.push(u); return go(u, o); }, show: async () => ({ stop() {} }), ...over };
  const host = framedHost({ doc, origin: 'https://foldbase.org', wide: 'wss://pipe.example/', view: { addEventListener() {} }, line: async () => (over.none ? null : line) });
  host.subscribe((e) => said.push(e)); const tab = () => Object.assign({}, ...said.filter((e) => e.t === 'tab').map((e) => e.patch)), wait = () => new Promise((r) => setTimeout(r, 5));
  return { host, tab, wait, asked, went: () => frames.map((f) => f.src).filter(Boolean) };
};
test('a site that redirects to Foldbase does not get Foldbase shown inside itself', async () => {
  for (const how of ['no', 'page']) { const w = world(() => ({ how, url: 'https://foldbase.org/#x' })); w.host.open({ id: 'a', url: 'https://bad.example/' }); await w.wait(); assert.deepEqual(w.went(), []); assert.match(w.tab().error, /part of Foldbase/); }
});
test('a relay address that is not one fails, and does not mean "go direct"', async () => {
  const w = world(null, { none: true }); w.host.open({ id: 'a', url: 'https://site.example/' }); await w.wait(); assert.deepEqual(w.went(), []); assert.equal(w.tab().way, 'failed');
});
test('a relay on this computer hides nothing, and it says so', async () => {
  for (const [own, n, way] of [[true, 1, 'readingown'], [false, 1, 'reading'], [true, 2, 'reading2']]) { const w = world((url) => ({ how: 'page', url }), { ownPipe: () => own, pipes: () => n }); w.host.open({ id: 'a', url: 'https://site.example/' }); await w.wait(); assert.equal(w.tab().way, way); }
});
test('a site that allows a frame is still read over the line, until the person asks for the full page; the next address is on the line again', async () => {
  const w = world((url) => ({ how: 'page', url, framable: true })), at = 'https://site.example/x'; w.host.open({ id: 'a', url: at }); await w.wait();
  assert.deepEqual([w.asked, w.went(), w.tab().way, w.tab().framable], [[at], [], 'reading', true]);
  w.host.action('a', 'whole'); assert.deepEqual([w.went(), w.tab().way], [[at], 'direct']); w.host.action('a', 'reload'); await w.wait(); assert.deepEqual([w.asked.length, w.tab().way], [1, 'direct'], 'reloaded as it was');
  w.host.navigate('a', 'https://next.example/'); await w.wait(); assert.deepEqual([w.asked.at(-1), w.tab().way], ['https://next.example/', 'reading']);
  const n = w.went().length; w.host.action('a', 'back'); await w.wait(); assert.deepEqual([w.went().length, w.asked.at(-1)], [n, at], 'back is over the line too');
  w.host.navigate('a', 'https://site.example:8443/'); await w.wait(); assert.deepEqual([w.went().length, w.tab().way], [n, 'no'], 'nor direct for a port the relay does not go to');
  assert.deepEqual([w.host.engineFor('startpage'), w.host.engineFor('kagi')], ['brave', 'kagi']);
});
test('a tab opened again after a restart stays on the line if it was on it', async () => {
  const w = world((url) => ({ how: 'page', url })); w.host.open({ id: 'a', url: 'https://site.example/x', sealed: true }); await w.wait(); assert.deepEqual(w.asked, ['https://site.example/x']);
});
test('a page that does not open is offered through the person\u2019s own computer, goes that way only when pressed, and its links with it', async () => {
  const ways = [], w = world((url, o) => { o.session(); if (ways.at(-1) !== 'asked') throw new Error('It could not be reached.'); return { how: 'page', url }; }, { homeWay: (_w, asked) => !!asked, siteSession: ({ home }) => { ways.push(home); } });
  w.host.open({ id: 'a', url: 'https://site.example/' }); await w.wait(); assert.deepEqual([ways, w.tab().way, w.tab().canHome], [[false], 'failed', true]);
  w.host.throughHome('a', true); await w.wait(); assert.deepEqual([ways, w.tab().way, w.tab().error, w.tab().canHome], [[false, 'asked'], 'readinghome', null, false]);
  w.host.navigate('a', 'https://site.example/two'); await w.wait(); assert.equal(ways.at(-1), 'asked'); assert.deepEqual(w.went(), [], 'and never straight');
  w.host.open({ id: 'b', url: 'https://other.example/' }); await w.wait(); assert.equal(ways.at(-1), false, 'another tab is not taken along');
});
