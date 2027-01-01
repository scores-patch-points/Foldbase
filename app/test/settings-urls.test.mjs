// Devices, Settings and each section of Settings have an address of their own (&at= beside the space's, in the #part) and a history entry of their own.
// What would show it wrong: a page whose address does not change; Back or Forward landing elsewhere than the address says; an address that loses the space,
// or carries a join secret; an old address that now opens something else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const page = read('index.html');
const block = page.slice(page.indexOf('const TRAIL=[];'), page.indexOf('function render(){queueMicrotask('));
const SECS = ['profile', 'conn', 'devices', 'recovery', 'security', 'look', 'backup', 'ai', 'tools', 'more', 'who'];

function app(hash = '#s=abcd2345', path = '/sub/path/') {
  const location = { pathname: path, search: '', hash };
  const at = (url) => { if (url === undefined) return; const i = url.indexOf('#'); location.hash = i < 0 ? '' : url.slice(i); };
  const h = { list: [{ state: null, hash }], at: 0, left: false, pending: 0, seen: [],
    get state() { return this.list[this.at].state; },
    pushState(s, _t, url) { at(url); this.list = this.list.slice(0, this.at + 1); this.list.push({ state: s, hash: location.hash }); this.at++; this.seen.push([s, url]); },
    replaceState(s, _t, url) { at(url); this.list[this.at] = { state: s, hash: location.hash }; this.seen.push([s, url]); },
    back() { this.pending++; } };
  const ctx = { history: h, location, U: { sel: 'home' }, addEventListener: () => {}, URLSearchParams, window: {} };
  ctx.render = () => vm.runInContext('pageTrail()', ctx);
  vm.createContext(ctx); vm.runInContext(block, ctx);
  const move = (by) => { if (!h.list[h.at + by]) { h.left = true; return; } h.at += by; location.hash = h.list[h.at].hash; vm.runInContext('pageBack()', ctx); };
  const settle = () => { while (h.pending) { h.pending--; move(-1); } };
  ctx.render();
  return { h, location, U: ctx.U, run: (c) => vm.runInContext(c, ctx),
    go: (sel, more = {}) => { Object.assign(ctx.U, more, { sel }); ctx.render(); settle(); },
    back: () => { move(-1); settle(); }, forward: () => { move(1); settle(); } };
}
const where = (a) => `${a.U.sel}${a.U.sel === 'profile' && a.U.setsec ? '/' + a.U.setsec : ''} ${a.location.hash}`;

test('Devices, Settings and every section have their own address, beside the space', () => {
  const a = app();
  a.go('net'); assert.equal(a.location.hash, '#s=abcd2345&at=devices');
  a.go('profile', { setsec: null }); assert.equal(a.location.hash, '#s=abcd2345&at=settings');
  for (const k of SECS) { a.go('profile', { setsec: k }); assert.equal(a.location.hash, `#s=abcd2345&at=settings/${k}`); }
  a.go('home'); assert.equal(a.location.hash, '#s=abcd2345');
  assert.ok(a.h.seen.every(([, u]) => u === undefined || u.startsWith('/sub/path/')), 'stays under its sub-path');
});

test('the sections the page draws are the ones that have addresses', () => {
  const drawn = [...page.match(/SECS=\[(\[.*?\])\];/)[1].matchAll(/\['(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(drawn, SECS);
});

test('Back and Forward walk the pages, and the address agrees at each step', () => {
  const a = app();
  a.go('docs'); a.go('net'); a.go('profile', { setsec: null }); a.go('profile', { setsec: 'security' });
  const steps = ['profile #s=abcd2345&at=settings', 'net #s=abcd2345&at=devices', 'docs #s=abcd2345', 'home #s=abcd2345'];
  for (const want of steps) { a.back(); assert.equal(where(a), want); }
  assert.equal(a.h.left, false);
  for (const want of ['docs #s=abcd2345', 'net #s=abcd2345&at=devices', 'profile #s=abcd2345&at=settings', 'profile/security #s=abcd2345&at=settings/security']) { a.forward(); assert.equal(where(a), want); }
  for (const want of steps) { a.back(); assert.equal(where(a), want); }
  a.back(); assert.equal(a.h.left, true);
});

test('leaving Settings for another page, then going on and back, keeps every step', () => {
  const a = app();
  a.go('net'); a.go('home'); a.go('docs'); a.go('doc:x');
  for (const want of ['docs', 'home', 'net', 'home']) { a.back(); assert.equal(a.U.sel, want); }
  assert.equal(a.h.left, false);
});

test('an address opened cold opens that page; anything else after at= opens nothing', () => {
  for (const [at, sel, sec] of [['devices', 'net'], ['settings', 'profile', null], ['settings/conn', 'profile', 'conn']]) {
    const a = app(`#s=abcd2345&at=${at}`); a.run('atOpen()');
    assert.equal(a.U.sel, sel, at); if (sec !== undefined) assert.equal(a.U.setsec, sec);
    a.run('render()'); assert.equal(a.h.seen.length, 0, 'opening writes nothing to history');
  }
  for (const at of ['nope', 'settings/nope', 'devices/x', 'settings/conn/x', '__proto__', 'constructor', '']) { const a = app(`#s=abcd2345&at=${at}`); a.run('atOpen()'); assert.equal(a.U.sel, 'home', at); }
});

test('an address typed into the open app is followed', () => {
  const a = app();
  a.h.pushState(null, '', '/sub/path/#s=abcd2345&at=settings/look'); a.run('pageBack()');
  assert.equal(where(a), 'profile/look #s=abcd2345&at=settings/look');
});

test('nothing is written to history while a link’s secret is still in the address', () => {
  for (const secret of ['pjoin=SECRET', 'file=SECRET', 'join=SECRET', 'p=SECRET']) {
    const a = app(`#${secret}`); a.go('net'); a.go('profile', { setsec: 'devices' });
    assert.ok(!JSON.stringify(a.h.seen).includes('SECRET'), secret);
    assert.equal(a.location.hash, `#${secret}`);
  }
});

test('history keeps no open file or message, only which page', () => {
  const a = app();
  a.go('mail', { mid: 'private-message', view: 'private-file' }); a.go('net');
  assert.ok(!JSON.stringify(a.h.seen).includes('private'));
});

test('a reload keeps the page in the address when the space is shown', () => {
  const location = { hash: '#s=oldtag12&at=settings/devices', search: '', pathname: '/' };
  const storage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  const history = { state: null, replaceState(_s, _t, url) { location.hash = url.slice(url.indexOf('#')); } };
  const window = { localStorage: storage(), sessionStorage: storage(), location };
  vm.runInContext(read('accounts.js'), vm.createContext({ window, location, history, crypto, URLSearchParams, TextEncoder, TextDecoder, btoa, atob }));
  window.EODB_AT.show('Family');
  assert.equal(location.hash, `#s=${window.EODB_AT.tagOf('Family')}&at=settings/devices`);
  location.hash = '#join=SECRET&at=devices'; window.EODB_AT.show('Family');
  assert.equal(location.hash, `#s=${window.EODB_AT.tagOf('Family')}&at=devices`);
});
