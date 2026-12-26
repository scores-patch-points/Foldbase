// Sizes on a phone: words keep clear of buttons over them, small controls answer a 44px touch, boxes fit what they show, and the keyboard is not covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { page as wholePage, rulesFor } from './page.mjs';

const page = wholePage(), read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const PHONE = '@media (max-width:800px),(max-height:500px) and (pointer:coarse)', DESK = '@media (min-width:801px) and (min-height:501px),(min-width:801px) and (pointer:fine),(min-width:801px) and (pointer:none)';
const inMedia = (css, head) => css.split(head + '{').slice(1).map((s) => /^([^{}]*)\{([^{}]*)\}\}/.exec(s)).filter(Boolean).map((m) => [m[1], m[2]]);   // regex-ok: CSS
const phoneRules = (re) => inMedia(rulesFor(re), PHONE);
const deskRules = (re) => inMedia(rulesFor(re), DESK);
const num = (decl, k) => Number((new RegExp('(?:^|;)' + k + ':(\\d+)px').exec(decl) || [])[1]);   // regex-ok: CSS

test('Documents: a long title keeps clear of the folder button over the card', () => {
  const btn = phoneRules(/^\.dmv$/).map((r) => r[1]).join(';'), at = rulesFor(/^\.card>\.dmv$/);
  const room = num(at, 'right') + num(btn, 'width');
  const pad = phoneRules(/^\.card:has\(>\.dmv\)$/).map((r) => num(r[1], 'padding-right')).filter(Boolean).at(-1);
  assert.ok(pad >= room, `padding ${pad} under a ${room}px button`);
});

test('small controls answer a 44px touch on a phone: device code, View raw, Change, close tab', () => {
  for (const sel of [/^\.netbadge::after$/, /^\.vwho \.link::after$/]) {
    const r = phoneRules(sel).map((x) => x[1]).join(';');
    assert.ok(num(r, 'height') >= 44 && r.includes('width:max(100%, 44px)'), String(sel) + ' ' + r);
  }
  const bz = read('browser-ui.mjs');
  assert.ok(bz.includes("p.bz-mut>button::after{content:'';position:absolute;left:50%;top:50%;width:max(100%,44px);height:44px"), 'Change');
  const x = /\(pointer:coarse\)\{[^}]*\.bz-tab \.x\{width:(\d+)px;height:(\d+)px/.exec(bz);   // regex-ok: CSS
  assert.ok(x && Number(x[1]) >= 32 && Number(x[2]) >= 32, 'close tab is the height of the tab');
});

test('New event: on a phone the day has a row of its own, so the year and AM/PM show', () => {
  assert.ok(read('people.js').includes('<div class="ewhen"><input id="eday"'));
  const r = phoneRules(/^\.ewhen>#eday$/).map((x) => x[1]).join(';');
  assert.ok(r.includes('flex-basis:100%'), r);
  assert.ok(rulesFor(/^\.ewhen$/).includes('flex-wrap:wrap'));
});

test('Storage: a long line under GPU is cut short, and the label keeps its room', () => {
  const small = deskRules(/^\.nrt small$/).map((x) => x[1]).join(';'), b = deskRules(/^\.nrt b$/).map((x) => x[1]).join(';');
  assert.ok(small.includes('flex:0 1 auto') && small.includes('min-width:0'), small);
  assert.ok(b.includes('flex:1 0 auto'), b);
  assert.ok(rulesFor(/^\.nrt small$/).includes('text-overflow:ellipsis'));
});

// the page's keyboard check, over a stand-in window
function kb({ h = 844, focus = { tagName: 'INPUT', type: 'text' } } = {}) {
  const cls = new Set(), scrolled = [];
  const el = focus && { ...focus, scrollIntoView: () => scrolled.push(1) };
  const ctx = { innerWidth: 390, innerHeight: h, window: {}, matchMedia: () => ({ matches: true }),
    document: { activeElement: el, body: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) } } } };
  const i = page.indexOf('let KB_W=0'); vm.createContext(ctx); vm.runInContext(page.slice(i, page.indexOf('\nif(typeof addEventListener', i)), ctx);
  return { ctx, cls, scrolled, check: () => vm.runInContext('kbCheck()', ctx) };
}

test('the keyboard up: the bar of places and + step aside, and the field is brought into sight', () => {
  const k = kb(); k.check(); assert.ok(!k.cls.has('kbup'), 'not before the keyboard');
  k.ctx.innerHeight = 471; k.check(); assert.ok(k.cls.has('kbup')); assert.ok(k.scrolled.length >= 1);
  k.ctx.innerHeight = 844; k.check(); assert.ok(!k.cls.has('kbup'), 'back when it goes down');
  const css = phoneRules(/body\.kbup #tabbar/).map((x) => x[0] + '{' + x[1]).join('');
  assert.ok(css.includes('body.kbup #tabbar,body.kbup #fab{display:none!important'), css);
});

test('a short page with no field being typed in keeps the bar: turning the phone is not the keyboard', () => {
  const k = kb({ focus: { tagName: 'INPUT', type: 'checkbox' } }); k.check(); k.ctx.innerHeight = 471; k.check(); assert.ok(!k.cls.has('kbup'));
  const t = kb(); t.check(); t.ctx.innerWidth = 844; t.ctx.innerHeight = 390; t.check(); assert.ok(!t.cls.has('kbup'), 'a new width starts again');
});

test('a phone on its side is a phone: every phone and computer rule asks for the same shape, width or a short touch screen (web-phone-5)', () => {
  const src = ['index.html', 'drive.js', 'editing.js', 'fileedit.js', 'people.js', 'sidehide.js', 'sources.js', 'transcribe.mjs', 'browser-ui.mjs', 'forms-ui.js'].map(read).join('\n') + page;
  assert.ok(!/\(max-width: ?800px\)(?!,\(max-height:500px\) and \(pointer:coarse\))/.test(src), 'no rule asks for the width alone');   // regex-ok: CSS
  assert.ok(!/\(min-width: ?801px\)(?! and \(min-height:501px\))/.test(src.replaceAll(DESK.slice(7), '')), 'nor its opposite');   // regex-ok: CSS
  assert.ok(src.split(PHONE).length > 100 && src.split(DESK).length > 20);
});
