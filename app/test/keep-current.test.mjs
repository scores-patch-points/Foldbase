// How an open or installed web app comes to the newest version by itself (versions.mjs autoUpdate, with the real sw.js behind it): what it is, when it reloads, when it does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { autoUpdate } from '../versions.mjs';

const A = 'a'.repeat(40), B = 'b'.repeat(40), page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

/** a tab whose clock the test moves */
function tab(t, { sha = B, hidden = false, pin = null } = {}) {
  const had = new Map(), put = (n, value) => { had.set(n, Object.getOwnPropertyDescriptor(globalThis, n)); Object.defineProperty(globalThis, n, { value, configurable: true, writable: true }); };
  const heard = {}, timers = [], store = new Map(); let now = 1e12; const realNow = Date.now;
  if (pin) store.set('/__pin', JSON.stringify({ sha: pin }));
  put('addEventListener', (k, f) => { heard[k] = f; }); put('document', { hidden, addEventListener: (k, f) => { heard[k] = f; } }); put('navigator', {});
  put('setInterval', (f) => { timers.push(f); return 0; }); put('caches', { open: async () => ({ match: async (k) => (store.has(k) ? new Response(store.get(k)) : undefined), put: async (k, r) => { store.set(k, await r.text()); } }) });
  const w = { sha, net: true, reloads: 0, offers: 0, heard, store }; Date.now = () => now;
  put('fetch', async () => { if (!w.net) throw new Error('offline'); w.asks = (w.asks || 0) + 1; return Response.json({ sha: w.sha, at: w.at }); });
  t.after(() => { Date.now = realNow; for (const [n, d] of had) if (d) Object.defineProperty(globalThis, n, d); else delete globalThis[n]; });
  w.start = (o = {}) => { w.check = autoUpdate({ quiet: () => true, reload: () => { w.reloads++; }, offer: () => { w.offers++; }, ...o }); return w.check(); };
  w.later = (ms) => { now += ms; for (const f of timers.slice(-1)) f(); };
  return w;
}

test('opened from the kept copy with no network, it is that copy\'s version: back online it moves on, though the host never changed while it was open', async (t) => {
  const w = tab(t); w.net = false;
  await w.start({ born: Promise.resolve({ sha: A, kept: true }) }); assert.equal(w.reloads, 0);
  w.net = true; await w.check(); assert.equal(w.reloads, 0, 'not under a person\'s hands');
  w.later(61000); assert.equal(w.reloads, 1);
});
test('opened from the kept copy when that is already the newest, nothing moves', async (t) => {
  const w = tab(t); await w.start({ born: Promise.resolve({ sha: B, kept: true }) }); await w.check(); w.later(1e7); assert.equal(w.reloads, 0);
});
test('a version that must be asked for the password again waits until the person is away, then goes, and is never a button', async (t) => {
  const w = tab(t, { sha: A }); await w.start({ locked: () => 3600000 }); await w.check(); w.sha = B; await w.check();
  w.later(10 * 60000); assert.deepEqual([w.reloads, w.offers], [0, 0]); w.later(51 * 60000); assert.deepEqual([w.reloads, w.offers], [1, 0]);
});
test('while something would be lost it waits, for weeks if it must, and goes when it is safe', async (t) => {
  let safe = false; const w = tab(t, { sha: A }); await w.start({ quiet: () => safe }); await w.check(); w.sha = B; await w.check();
  for (let d = 0; d < 21; d++) w.later(864e5); assert.equal(w.reloads, 0); safe = true; w.later(15000); assert.equal(w.reloads, 1);
});
test('an old answer played again never takes it back, and a host that swaps between two answers does not make it reload for ever', async (t) => {
  const w = tab(t, { sha: B }); w.at = '2001-09-02T00:00:00Z'; await w.start({ born: Promise.resolve({ sha: B, at: '2001-09-02T00:00:00Z' }) });
  for (let i = 0; i < 20; i++) { w.sha = i % 2 ? B : A; w.at = i % 2 ? '2001-09-02T00:00:00Z' : '2001-09-01T00:00:00Z'; await w.check(); w.later(3600000); }
  assert.equal(w.reloads, 0); w.sha = 'c'.repeat(40); w.at = '2001-09-03T00:00:00Z'; await w.check(); assert.equal(w.reloads, 1);
});
test('a version that never comes whole is asked for ever less often: it does not use up a phone\'s data', async (t) => {
  const w = tab(t, { sha: A }); let asked = 0; await w.start();
  navigator.serviceWorker = { controller: { postMessage: (m, [p]) => { asked++; p.postMessage({ ok: false }); } }, getRegistration: async () => null };
  w.sha = B; for (let i = 0; i < 24 * 12; i++) { await w.check(); w.later(5 * 60000); }
  assert.equal(w.reloads, 0); assert.ok(asked >= 5 && asked <= 14, `asked ${asked} times in a day`);
});
test('held on a version by the person, it stays there', async (t) => {
  const w = tab(t, { pin: A }); assert.equal(await w.start({ born: Promise.resolve({ sha: A, kept: true }) }), false); await w.check(); w.later(1e9); assert.equal(w.reloads, 0);
});

/* the page's own rule for "nothing would be lost now" */
const rule = page.slice(page.indexOf('function updateSafe('), page.indexOf('/* a reload that would ask for the password'));
function screen({ fields = [], active = null, modal = false, more = {} } = {}) {
  const document = { activeElement: active, getElementById: (id) => (id === 'modal' ? { classList: { contains: () => modal } } : id === 'bpw' ? more.bpw || null : null), querySelectorAll: (s) => (s === 'input,textarea' ? fields : []) };
  const ctx = vm.createContext({ document, AWAY_MS: 300000, D: {}, PLAYER: null, VIEW: { n: 0 }, REC: null, asking: false, SAVING: null, ENGINE: { report: () => ({ unpersisted: 0 }) }, ...more });
  vm.runInContext(rule, ctx); return (idle) => ctx.updateSafe(idle);
}
const field = (value, defaultValue = '', type = 'text', tagName = 'INPUT') => ({ value, defaultValue, type, tagName, blur() { this.let = true; } });
test('typing is never lost: text in any field, in focus or not, holds the update for as long as it is there', () => {
  assert.equal(screen()(0), true);
  for (const f of [field('half a mess'), field('a draft', '', 'textarea', 'TEXTAREA'), field('changed', 'was')]) assert.equal(screen({ fields: [f] })(30 * 864e5), false);
  assert.equal(screen({ fields: [field('kept', 'kept'), field('x', '', 'search'), field('on', '', 'checkbox')] })(0), true);
  const f = field(''), s = screen({ fields: [f], active: f }); assert.equal(s(60000), false); assert.equal(s(400000), false); assert.equal(f.let, true, 'a field left empty for a while is let go of');
  const left = { ...field('typed in a sheet since closed'), closest: (q) => q === '#modal:not(.on)' }; assert.equal(screen({ fields: [left] })(60000), true, 'what is left in a closed sheet does not hold it for ever');
  assert.equal(screen({ modal: true })(60000), false); assert.equal(screen({ modal: true })(400000), true);
  assert.equal(screen({ more: { VX: { dirty: true } } })(9e9), false); assert.equal(screen({ more: { REC: {} } })(9e9), false);
});
test('at the password screen it may update, unless a password is being typed; while something else is opening it may not', () => {
  const D = null; assert.equal(screen({ more: { D, bpw: {} } })(0), true); assert.equal(screen({ fields: [field('hun', '', 'password')], more: { D, bpw: {} } })(9e9), false); assert.equal(screen({ more: { D } })(9e9), false);
});
