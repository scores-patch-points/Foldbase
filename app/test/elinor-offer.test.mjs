// AI Chat never begins Elinor's download by itself: it offers it, with its size, and begins at the press (elinor-here.mjs)
import test from 'node:test'; import assert from 'node:assert/strict';
const wait = (ok) => new Promise((done, no) => { let n = 0; const i = setInterval(() => { if (ok()) { clearInterval(i); done(); } else if (++n > 200) { clearInterval(i); no(new Error('waited too long')); } }, 10); });
test('the download is offered with its size, and only the press begins it', async (t) => {
  const asked = [], was = { fetch: globalThis.fetch, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator'), loc: globalThis.location };
  const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  t.after(() => { globalThis.fetch = was.fetch; Object.defineProperty(globalThis, 'navigator', was.nav); globalThis.location = was.loc; });
  set('location', { href: 'https://here.example/' });
  set('navigator', { storage: { getDirectory: async () => { throw Object.assign(new Error('none'), { name: 'NotFoundError' }); }, estimate: async () => ({ quota: 1, usage: 0 }), persist: async () => true }, serviceWorker: {} });
  globalThis.fetch = async (u) => { asked.push(String(u)); return new Response(JSON.stringify({ v: 2, version: 'x', packed: 683_000_000, bytes: 1_490_000_000, files: {} })); };
  const { withElinorHere } = await import('../elinor-here.mjs'), R = withElinorHere({ available: async () => false, ask: async () => ({}) });
  let html = ''; const draw = () => { html = R.getHtml(draw); }; draw(); await wait(() => /Get Elinor/.test(html));
  assert.match(html, /683 MB/); for (let i = 0; i < 5; i++) draw(); await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(asked, ['https://here.example/elinor-files/manifest.json'], 'only how much there is was asked');
  R.getElinor(); await wait(() => asked.length > 1); assert.ok(!/<button/.test(html), 'the press begins it');
});
