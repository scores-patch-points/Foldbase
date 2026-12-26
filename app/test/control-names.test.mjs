// Controls that are only a picture get a name a screen reader can say, and the profile sheet hides an empty picture. Run over the page's own functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const fn = (name) => { const i = page.indexOf('function ' + name + '('); return page.slice(i, page.indexOf('\n}', i) + 2); };
const win = {}; vm.runInNewContext(fs.readFileSync(new URL('../vendor/phosphor.js', import.meta.url), 'utf8'), { window: win });

// an icon-only button as the browser holds it: the svg is written back with <path ...></path>, not <path .../>
function iconButton(svg) {
  const d = /<path d="([^"]+)"/.exec(svg)[1], html = svg.replace('"/>', '"></path>'), attrs = {};
  return { title: '', textContent: '', innerHTML: html, attrs, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; },
    querySelector: (q) => (q.includes('path') ? { getAttribute: (k) => (k === 'd' ? d : null) } : null) };
}

test('the X on a sheet is read out as Close, not Button', () => {
  const ctx = { IC: win.PHOSPHOR }; vm.createContext(ctx);
  vm.runInContext(page.slice(page.indexOf('const ICON_NAMES='), page.indexOf('/* ---- the phone\'s back gesture')), ctx);
  const x = iconButton(win.PHOSPHOR.x), plus = iconButton(win.PHOSPHOR.plus);
  ctx.nameControls({ querySelectorAll: (q) => (q.startsWith('button') ? [x, plus] : []) });
  assert.equal(x.attrs['aria-label'], 'Close');
  assert.equal(plus.attrs['aria-label'], 'Add');
});

test('Edit profile with no picture hides the picture, and the file button stays in its column', () => {
  let html = '';
  const ctx = { ENGINE: { profile: () => ({ username: '', bio: '', photo: '' }) }, window: {}, esc: (s) => String(s), ic: () => '', openSheet: (h) => { html = h; } };
  vm.createContext(ctx); vm.runInContext(fn('openProfileEdit'), ctx); ctx.openProfileEdit();
  const img = /<img id="pimg"[^>]*style="([^"]*)"/.exec(html)[1].split(';').map((s) => s.trim());
  assert.ok(img.includes('display:none'), img.join(' | '));
  const file = /<input type="file" id="pfile"[^>]*style="([^"]*)"/.exec(html)[1];
  assert.ok(/(^|;)width:96px/.test(file), file);
});
