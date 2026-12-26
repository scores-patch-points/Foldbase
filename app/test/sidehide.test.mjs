// sidehide.js: hide the left panel to have the whole window, show it again with a button, the keys, or a peek from the left edge. The choosing is run without a page; the listeners against a stand-in document; the
// button and style sheet are read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage, rulesFor } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const cls = () => { const s = new Set(); return { toggle: (c, on) => { const want = on === undefined ? !s.has(c) : !!on; if (want) s.add(c); else s.delete(c); return want; }, contains: (c) => s.has(c), list: () => [...s].sort() }; };

function load({ stored = new Map(), broken = false, wide = true, browser = true } = {}) {
  const handlers = {}, timers = [], body = { classList: cls(), children: [], appendChild(n) { this.children.push(n); byId[n.id] = n; return n; } }, byId = {}, global = {};
  const mkEl = (tag) => { const n = { tag, id: '', attrs: {}, hidden: false, listeners: {}, set innerHTML(h) { this._h = h; for (const id of ['sidebtn', 'sidesearch', 'sidebz']) if (h.includes(`id="${id}"`)) byId[id] = { id, hidden: false }; }, get innerHTML() { return this._h; }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; } }; return n; };
  const document = { body, addEventListener: (t, f) => { (handlers[t] ||= []).push(f); }, getElementById: (id) => byId[id] || null, createElement: mkEl };
  const ctx = vm.createContext({
    document, localStorage: broken ? { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } } : { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) },
    matchMedia: () => ({ matches: wide }), addEventListener: (t, f) => { (handlers['win:' + t] ||= []).push(f); }, ic: (n) => `[${n}]`, shows: (k) => (k === 'browser' ? browser : true),
    setTimeout: (f, ms) => { timers.push({ f, ms, live: true }); return timers.length - 1; }, clearTimeout: (h) => { if (timers[h]) timers[h].live = false; }, Boolean, Set,
  });
  vm.runInContext(read('sidehide.js') + '\n;globalThis.api = { sideStored, sideKey, sideHides, setSideHidden, toggleSide, applySide, sidePeek, SIDE_PEEK_MS };', ctx);
  const fire = (t, e) => { let prevented = false; for (const f of handlers[t] || []) f({ ...e, preventDefault() { prevented = true; } }); return prevented; };
  return { api: ctx.api, body, byId, handlers, timers, stored, fire };
}

test('the panel is hidden only on a computer, the choice is kept per device, and a browser that will not keep it still remembers for the page', () => {
  const t = load();
  assert.equal(t.api.sideHides(false, true), false); assert.equal(t.api.sideHides(true, true), true); assert.equal(t.api.sideHides(true, false), false, 'a phone keeps its panel (its menu button does the hiding)');
  t.api.applySide(); assert.equal(t.body.classList.contains('sidehide'), false, 'shown until the person hides it');
  t.api.toggleSide(); assert.equal(t.body.classList.contains('sidehide'), true); assert.equal(t.stored.get('eodb-side'), 'hidden');
  t.api.toggleSide(); assert.equal(t.body.classList.contains('sidehide'), false); assert.equal(t.stored.has('eodb-side'), false, 'shown again leaves nothing kept');
  const bad = load({ broken: true }); bad.api.setSideHidden(true); assert.equal(bad.api.sideStored(), true, 'kept for the page when storage refuses'); assert.equal(bad.body.classList.contains('sidehide'), true);
  const phone = load({ wide: false, stored: new Map([['eodb-side', 'hidden']]) }); phone.api.applySide(); assert.equal(phone.body.classList.contains('sidehide'), false, 'hidden on another device, still shown on a narrow window');
});

test('only Ctrl+\\ or Cmd+\\ with nothing else held is the key, and it toggles and keeps the browser\'s own', () => {
  const { api, fire, body } = load();
  assert.equal(api.sideKey({ key: '\\', ctrlKey: true }), true); assert.equal(api.sideKey({ key: '\\', metaKey: true }), true);
  for (const e of [{ key: '\\' }, { key: '\\', ctrlKey: true, shiftKey: true }, { key: '\\', ctrlKey: true, altKey: true }, { key: 'b', ctrlKey: true }, null]) assert.equal(api.sideKey(e), false, JSON.stringify(e));
  assert.equal(fire('keydown', { key: '\\', metaKey: true }), true, 'taken, so the browser does not also act on it'); assert.equal(body.classList.contains('sidehide'), true);
  assert.equal(fire('keydown', { key: 'x', metaKey: true }), false); assert.equal(body.classList.contains('sidehide'), true, 'other keys change nothing');
  fire('keydown', { key: '\\', ctrlKey: true }); assert.equal(body.classList.contains('sidehide'), false, 'and the same key brings it back');
});

test('while the panel is hidden two buttons stay at the top left, the Browser one only where the Browser is on, and the left edge peeks the panel', () => {
  const t = load({ browser: false }); t.api.setSideHidden(true);
  const bar = t.byId.sidebtns; assert.ok(bar, 'the buttons were made once'); assert.match(bar.innerHTML, /id="sidebtn"[^>]*onclick="setSideHidden\(false\)"/); assert.match(bar.innerHTML, /id="sidebz"[^>]*onclick="openBrowser\(\)"/); assert.match(bar.innerHTML, /aria-label="Show the sidebar"/); assert.match(bar.innerHTML, /id="sidesearch"[^>]*onclick="openJump\(\)"/, 'and the search bar stays where it can be reached'); assert.equal(t.byId.sidesearch.hidden, false, 'whether or not the Browser is on');
  assert.equal(t.byId.sidebz.hidden, true, 'no Browser button where the Browser is off');
  const on = load({ browser: true }); on.api.setSideHidden(true); assert.equal(on.byId.sidebz.hidden, false);
  t.api.setSideHidden(false); t.api.setSideHidden(true); assert.equal(t.body.children.filter((n) => n.id === 'sidebtns').length, 1, 'not made again each time');
  const edge = t.byId.sideedge; edge.listeners.mouseenter(); assert.equal(t.body.classList.contains('sidepeek'), true, 'the pointer at the left edge slides the panel over');
  t.api.setSideHidden(false); assert.equal(t.body.classList.contains('sidepeek'), false, 'showing the panel ends a peek');
});

test('a peeking panel stays while the pointer is on it, goes a moment after the pointer leaves, and goes when something in it is chosen', () => {
  const t = load(); t.api.setSideHidden(true); t.api.sidePeek(true);
  const inSide = { closest: (s) => (s === 'aside#side' ? {} : null), id: '' }, outside = { closest: () => null, id: 'main' }, edge = { closest: () => null, id: 'sideedge' };
  t.fire('mouseover', { target: outside }); const timer = t.timers.at(-1); assert.equal(timer.ms, t.api.SIDE_PEEK_MS); assert.equal(t.body.classList.contains('sidepeek'), true, 'not at once');
  t.fire('mouseover', { target: inSide }); assert.equal(timer.live, false, 'back on the panel: it stays');
  t.fire('mouseover', { target: edge }); assert.equal(t.timers.length, 1, 'the edge strip itself does not start the leaving');
  t.fire('mouseover', { target: outside }); const t2 = t.timers.at(-1); t2.f(); assert.equal(t.body.classList.contains('sidepeek'), false, 'after the pause it slides away');
  t.api.sidePeek(true); t.fire('click', { target: { closest: (s) => (s.includes('aside#side .it') ? {} : null) } }); t.timers.at(-1).f(); assert.equal(t.body.classList.contains('sidepeek'), false, 'choosing something in it');
  t.fire('mouseover', { target: outside }); assert.equal(t.timers.length, 3, 'nothing to end when the panel is not peeking');
});

test('the page carries the button, the keys\' title, and styles that hide the panel only on a computer and keep the Browser\'s own bar uncovered', () => {
  const page = wholePage();
  assert.match(page, /<script src="\.\/sidehide\.js"><\/script>/);
  assert.ok(page.includes(String.raw`class="topbtn sidehidebtn" aria-label="Hide the sidebar" title="Hide the sidebar (Ctrl+\\)" onclick="toggleSide()">«</button>`), 'a « button at the top of the panel');
  assert.ok(page.includes("if(typeof applySide==='function')applySide();"), 'applied whenever the page is drawn, and a page without the script is not broken by it');
  const css = rulesFor(/sidehide|sideedge/);   // regex-ok: selectors
  assert.ok(css.includes('@media (min-width:801px) and (min-height:501px),(min-width:801px) and (pointer:fine),(min-width:801px) and (pointer:none){') && css.includes('body.sidehide aside#side{display:none}'), 'hidden on a computer only');
  assert.ok(css.includes('body.sidehide.sidepeek aside#side{display:flex;position:fixed'), 'a peek lays the panel over the page, moving nothing');
  const z = (sel) => Number(new RegExp(`${sel}[^}]*z-index:(\\d+)`).exec(css)[1]);
  assert.ok(z('body\\.sidehide #sidebtns\\{') < 60 && z('body\\.sidehide #sideedge\\{') < 60, 'the buttons sit below the Browser (z-index 60): its own bar is never covered by them');
  assert.ok(read('installs.mjs').includes("'app/sidehide.js'"));
});
