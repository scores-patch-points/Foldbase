// on a phone, Back closes a note and it stays closed: runs the page's own keepOpen history lines and wireBack against a model of the browser's history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return page.slice(a, b); };
const keep = cut('function keepOpen(id){', " const menu='<details class=\"kedmore\">").replace(/^.*\n/, '');
const wire = cut('function wireBack(){', '/* ---- Audio:');

/** a page at `hash`, with history entries, the modal and its class observer */
function world(hash = '') {
  const stack = [{ state: null, url: '/' + hash }], later = [], popped = []; let i = 0, watch = null, on = false;
  const location = { pathname: '/', search: '', get hash() { const u = stack[i].url; return u.includes('#') ? u.slice(u.indexOf('#')) : ''; } };
  const history = {
    get state() { return stack[i].state; },
    pushState(state, _, url) { stack.splice(++i, stack.length, { state, url: url ?? stack[i - 1].url }); },
    replaceState(state, _, url) { stack[i] = { state, url: url ?? stack[i].url }; },
    back() { later.push(() => { if (i) { i--; popped.forEach((f) => f()); } }); },
  };
  const set = (v) => { on = v; later.push(() => watch()); };
  const modal = { classList: { contains: () => on } };
  class MutationObserver { constructor(f) { this.f = f; } observe(_, o) { if (o.attributes) watch = this.f; } }
  const env = { history, location, MutationObserver, document: { getElementById: (k) => (k === 'modal' ? modal : {}) }, phone: () => true, nameControls() {},
    addEventListener: (_, f) => popped.push(f), NAVOPEN: false, render() {}, closeM: () => set(false), laterOpenAddress: () => later.push(() => { if (location.hash.includes('note=')) open(location.hash.split('=')[1]); }) };
  const names = Object.keys(env);
  const lines = new Function(...names, 'id', keep), wireBack = new Function(...names, `${wire}\nwireBack();`);
  const open = (id) => { lines(...names.map((n) => env[n]), id); set(true); };
  const settle = () => { for (let n = 0; later.length; n++) { assert.ok(n < 50, 'history never settles'); later.shift()(); } };
  wireBack(...names.map((n) => env[n]));
  return { open: (id) => { open(id); settle(); }, arrow: () => { set(false); settle(); }, gesture: () => { history.back(); settle(); }, isOpen: () => on, hash: () => location.hash };
}

for (const how of ['arrow', 'gesture']) test(`a reopened note closes by the ${how}, and its address goes with it`, () => {
  const w = world();
  for (let n = 0; n < 2; n++) { w.open('d1'); w[how](); assert.equal(w.isOpen(), false); assert.equal(w.hash(), ''); }
});

test('a note reached by its link closes too', () => {
  const w = world('#note=d1');
  w.open('d1'); w.arrow();
  assert.equal(w.isOpen(), false); assert.equal(w.hash(), '');
});

test('a second note opened over the first (Duplicate) closes to the page, not back to the first', () => {
  const w = world();
  w.open('d1'); w.open('d2'); w.arrow();
  assert.equal(w.isOpen(), false); assert.equal(w.hash(), '');
});
