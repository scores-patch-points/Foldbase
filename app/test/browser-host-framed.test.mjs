// the web version's host, as a hostile site or a wrong setting would meet it: never Foldbase inside itself, never direct where the line was promised, and never "hidden" where it is not
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { framedHost } from '../browser-host-framed.mjs';

const world = (go, over = {}) => {
  const frames = [], said = [], asked = [], doc = { createElement: () => { const f = { style: {}, contentWindow: {}, setAttribute() {}, addEventListener() {}, remove() {} }; frames.push(f); return f; } };
  const line = { pipes: () => 1, ownPipe: () => false, siteSession() {}, open: async (u, o) => { asked.push([u, o.frames]); return go(u, o); }, show: async () => ({ stop() {} }), ...over };
  const host = framedHost({ doc, origin: 'https://foldbase.org', wide: 'wss://pipe.example/', view: { addEventListener() {} }, line: async () => (over.none ? null : line) });
  host.subscribe((e) => said.push(e)); const tab = () => Object.assign({}, ...said.filter((e) => e.t === 'tab').map((e) => e.patch)), wait = () => new Promise((r) => setTimeout(r, 5));
  return { host, tab, wait, asked, went: () => frames.map((f) => f.src).filter(Boolean) };
};
test('a site that redirects to Foldbase does not get Foldbase shown inside itself', async () => {
  for (const how of ['frame', 'page']) { const w = world(() => ({ how, url: 'https://foldbase.org/#x' })); w.host.open({ id: 'a', url: 'https://bad.example/' }); await w.wait(); assert.deepEqual(w.went(), []); assert.match(w.tab().error, /part of Foldbase/); }
});
test('a relay address that is not one fails, and does not mean "go direct"', async () => {
  const w = world(null, { none: true }); w.host.open({ id: 'a', url: 'https://site.example/' }); await w.wait(); assert.deepEqual(w.went(), []); assert.equal(w.tab().way, 'failed');
});
test('a relay on this computer hides nothing, and it says so', async () => {
  for (const [own, n, way] of [[true, 1, 'readingown'], [false, 1, 'reading'], [true, 2, 'reading2']]) { const w = world((url) => ({ how: 'page', url }), { ownPipe: () => own, pipes: () => n }); w.host.open({ id: 'a', url: 'https://site.example/' }); await w.wait(); assert.equal(w.tab().way, way); }
});
test('a tab opened again after a restart stays on the line if it was on it', async () => {
  const w = world((url) => ({ how: 'page', url })); w.host.open({ id: 'a', url: 'https://site.example/x', sealed: true }); await w.wait(); assert.deepEqual(w.asked, [['https://site.example/x', false]]);
});
