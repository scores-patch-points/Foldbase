// searching the web in a browser tab: who is asked to install the extension (extension-gate.js), and what the framed Browser believes a frame says
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { framedHost } from '../browser-host-framed.mjs';

const source = fs.readFileSync(new URL('../extension-gate.js', import.meta.url), 'utf8');
const load = (installed = false) => {
  const box = { document: { documentElement: { dataset: installed ? { foldbaseExtension: '1' } : {} } } };
  vm.runInNewContext(source, box); return box;
};
const chrome = { userAgentData: { mobile: false, brands: [{ brand: 'Chromium' }] } };

test('only a browser tab that could take the extension and has not is asked to', () => {
  const g = load();
  assert.equal(g.needsExtension({ navigator: chrome }), true);
  assert.equal(g.needsExtension({ navigator: { userAgent: 'Mozilla/5.0 Chrome/140 Safari/537.36' } }), true);
  assert.equal(g.needsExtension({ navigator: chrome, foldbaseHost: { browser: {} } }), false, 'the desktop app has its own browser');
  assert.equal(g.needsExtension({ navigator: chrome, EODB_SHELL: {} }), false, 'the Android app');
  assert.equal(g.needsExtension({ navigator: { userAgentData: { mobile: true, brands: [{ brand: 'Chromium' }] } } }), false, 'a phone');
  assert.equal(g.needsExtension({ navigator: { userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/140' } }), true, 'Firefox has a build of its own');
  assert.equal(g.needsExtension({ navigator: { userAgent: 'Mozilla/5.0 (Android 15; Mobile) Gecko/140 Firefox/140' } }), false, 'a phone');
  assert.equal(g.needsExtension({ navigator: { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15' } }), false, 'Safari is not asked yet');
  assert.equal(load(true).needsExtension({ navigator: chrome }), false, 'installed');
  assert.equal(g.needsExtension({ navigator: chrome, EODB_PIPE_WIDE: 'wss://pipe.example/' }), false, 'a copy with a sealed line shows sites without it');
});

test('the notice gives each browser its own download and its own steps', () => {
  const shown = (nav) => { const layer = { innerHTML: '' }; load().extensionNotice(layer, nav); return layer.innerHTML; };
  const plain = shown(chrome);
  assert.ok(plain.includes('Install the Foldbase extension to search the web') && plain.includes('href="/extension.zip" download') && plain.includes('chrome://extensions'));
  for (const [brand, page] of [['Microsoft Edge', 'edge://'], ['Brave', 'brave://'], ['Opera', 'opera://']]) assert.ok(shown({ userAgentData: { brands: [{ brand }, { brand: 'Chromium' }] } }).includes(page), brand);
  const fox = shown({ userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/140' });
  assert.ok(fox.includes('href="/extension-firefox.zip"') && fox.includes('about:debugging'));
});

test('a frame moves the address only for itself and only within its own origin', () => {
  let hear; const frames = [];
  const doc = { createElement: () => { const f = { style: {}, contentWindow: {}, setAttribute() {}, addEventListener() {}, remove() {} }; frames.push(f); return f; } };
  const host = framedHost({ doc, origin: 'https://foldbase.org', view: { addEventListener: (_t, f) => { hear = f; } }, extension: true });
  const patches = []; host.subscribe((e) => patches.push(e.patch));
  host.open({ id: 't1', url: 'https://site.example/' });
  const say = (url, from = new URL(url).origin, source = frames[0].contentWindow) => { const n = patches.length; hear({ source, origin: from, data: { foldbase: 'frame', url, title: 'T' } }); return patches.slice(n); };
  assert.equal(say('https://site.example/landed')[0].url, 'https://site.example/landed');
  assert.equal(say('https://site.example/next')[0].canBack, true, 'a followed link is in the trail');
  assert.deepEqual(say('https://bank.example/', 'https://site.example'), [], 'it cannot claim another address');
  assert.deepEqual(say('https://site.example/x', 'https://site.example', {}), [], 'nor can a window that is not this frame');
  assert.deepEqual(say('https://foldbase.org/'), [], 'nothing of Foldbase\'s own is taken as a site');
  host.action('t1', 'back');
  assert.equal(frames[0].src, 'https://site.example/landed');
});
