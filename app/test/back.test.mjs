// The back gesture: on any page but the first, going back shows the page before; on the first it leaves. Run over the page's own block, with a browser history
// that behaves as one does (a list and a position; pushState cuts what was ahead; back fires popstate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const block = page.slice(page.indexOf('const TRAIL=[];'), page.indexOf('function render(){queueMicrotask('));

function app() {
  const h = { list: [null], at: 0, left: false, pending: 0, get state() { return this.list[this.at]; }, pushState(s) { this.list = this.list.slice(0, this.at + 1); this.list.push(s); this.at++; }, back() { this.pending++; } };
  const ctx = { history: h, U: { sel: 'home' }, addEventListener: () => {} };
  ctx.render = () => vm.runInContext('pageTrail()', ctx);
  vm.createContext(ctx); vm.runInContext(block, ctx);
  const step = () => { if (h.at === 0) { h.left = true; return; } h.at--; vm.runInContext('pageBack()', ctx); };
  const settle = () => { while (h.pending) { h.pending--; step(); } };
  ctx.render();
  return { h, U: ctx.U, go: (sel, more = {}) => { Object.assign(ctx.U, more, { sel }); ctx.render(); settle(); }, swipe: () => { step(); settle(); }, ctx, settle };
}

test('each swipe shows the page before, and only the first page leaves the app', () => {
  const a = app();
  a.go('docs'); a.go('doc:x'); a.go('storage');
  a.swipe(); assert.equal(a.U.sel, 'doc:x');
  a.swipe(); assert.equal(a.U.sel, 'docs');
  a.swipe(); assert.equal(a.U.sel, 'home'); assert.equal(a.h.left, false);
  a.swipe(); assert.equal(a.h.left, true);
});

test('going back by the page\'s own arrow is going back: the swipe does not go forward again', () => {
  const a = app();
  a.go('docs'); a.go('doc:x'); a.go('docs');
  a.swipe(); assert.equal(a.U.sel, 'home');
  a.go('net'); a.go('home');
  assert.equal(a.h.at, 0, 'nothing to go back to, so no spare entry is left');
  a.swipe(); assert.equal(a.h.left, true);
});

test('what is open over a page closes first, and the page under it stays', () => {
  const a = app();
  a.go('docs'); a.go('doc:x');
  a.h.pushState({ full: 1 });
  a.swipe(); assert.equal(a.U.sel, 'doc:x');
  a.swipe(); assert.equal(a.U.sel, 'docs');
});

test('a page chosen from the menu, which closes itself by going back, is still one step from where it was chosen', () => {
  const a = app();
  a.h.pushState({ sheet: 1 });             // the menu, opened on the first page
  a.ctx.history.back(); a.U.sel = 'chat'; a.ctx.render(); a.settle();
  assert.equal(a.U.sel, 'chat');
  a.swipe(); assert.equal(a.U.sel, 'home'); assert.equal(a.h.left, false);
});

test('a folder is a page too', () => {
  const a = app();
  a.go('home', { fold: { home: 'f1' } });
  a.swipe(); assert.equal(a.U.fold.home ?? '', ''); assert.equal(a.h.left, false);
});

// with addresses: Settings, Devices and the like have entries of their own that name their page
function appAt() {
  const h = { list: [null], at: 0, left: false, pending: 0, get state() { return this.list[this.at]; },
    pushState(s) { this.list = this.list.slice(0, this.at + 1); this.list.push(s); this.at++; }, replaceState(s) { this.list[this.at] = s; }, back() { this.pending++; } };
  const ctx = { history: h, U: { sel: 'home' }, addEventListener: () => {}, location: { hash: '', pathname: '/', search: '' }, window: {}, URLSearchParams };
  ctx.render = () => vm.runInContext('pageTrail()', ctx);
  vm.createContext(ctx); vm.runInContext(block, ctx);
  const step = () => { if (h.at === 0) { h.left = true; return; } h.at--; vm.runInContext('pageBack()', ctx); };
  const settle = () => { while (h.pending) { h.pending--; step(); } };
  ctx.render();
  return { h, U: ctx.U, go: (sel, more = {}) => { Object.assign(ctx.U, more, { sel }); ctx.render(); settle(); }, swipe: () => { step(); settle(); }, ctx, settle };
}

test('after Settings, a page chosen in a sheet stays open: the sheet closing is not Back', () => {
  const a = appAt();
  a.go('profile'); a.go('home');
  a.h.pushState({ sheet: 1 });             // New, opened on Home
  vm.runInContext('sheetBack()', a.ctx); a.U.sel = 'sheet:x'; a.ctx.render(); a.settle();
  assert.equal(a.U.sel, 'sheet:x');
  a.swipe(); assert.equal(a.U.sel, 'home');
  a.swipe(); assert.equal(a.U.sel, 'profile');
  a.swipe(); assert.equal(a.U.sel, 'home'); assert.equal(a.h.left, false);
});

test('after Settings, a sheet closed with nothing chosen leaves the page as it was', () => {
  const a = appAt();
  a.go('profile'); a.go('home');
  a.h.pushState({ sheet: 1 });
  vm.runInContext('sheetBack()', a.ctx); a.settle();
  assert.equal(a.U.sel, 'home');
  a.swipe(); assert.equal(a.U.sel, 'profile');
});

test('a feed story is a page: Back goes to the list of stories, not out of Feeds', () => {
  const a = app();
  a.go('mail'); a.go('feeds');
  a.U.feed = 'story'; a.ctx.render(); a.settle();
  a.swipe(); assert.equal(a.U.sel, 'feeds'); assert.equal(a.U.feed ?? null, null);
  a.swipe(); assert.equal(a.U.sel, 'mail');
});

test('tapping Feeds while a story is open shows the list', () => {
  const a = app();
  const go = page.slice(page.indexOf('function goSection('), page.indexOf('\n', page.indexOf('function goSection(')));
  Object.assign(a.ctx, { NAVOPEN: false, window: { scrollTo: () => {} } }); vm.runInContext(go, a.ctx);
  a.go('feeds'); a.U.feed = 'story'; a.ctx.render(); a.settle();
  vm.runInContext("goSection('feeds')", a.ctx);
  assert.equal(a.U.feed ?? null, null);
});
