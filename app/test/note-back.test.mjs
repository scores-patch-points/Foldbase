// Back closes a note and it stays closed: runs the page's own openAddress, keepOpen history lines, spare-entry code and wireBack against a model of the browser's history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return page.slice(a, b); };
const keep = cut('function keepOpen(id){', " const menu='<details class=\"kedmore\">").replace(/^.*\n/, '');
const address = cut('function openAddress(){', '/* ---- database home');
const spare = cut('const TRAIL=[]', 'function render(){');
const wire = cut('function wireBack(){', '/* ---- Audio:');

/** one browser tab arriving at `hash`: history entries that outlive a reload, and the page loaded over them */
function world(hash = '', phone = true) {
  const stack = [{ state: null, url: '/' + hash }]; let i = 0, later, popped, watch, on, note, open;
  const location = { pathname: '/', search: '', get hash() { const u = stack[i].url; return u.includes('#') ? u.slice(u.indexOf('#')) : ''; } };
  const history = {
    get state() { return stack[i].state; },
    pushState(state, _, url) { const at = stack[i].url; stack.splice(++i, stack.length, { state, url: url || at }); },   // no url keeps the address
    replaceState(state, _, url) { stack[i] = { state, url: url || stack[i].url }; },
    back() { later.push(() => { if (i) { i--; popped.forEach((f) => f()); } }); },
  };
  const set = (v) => { on = v; later.push(() => watch()); };
  const settle = () => { for (let n = 0; later.length; n++) { assert.ok(n < 50, 'history never settles'); later.shift()(); } };
  function load() {
    later = []; popped = []; watch = null; on = false; note = null;
    const modal = { classList: { contains: () => on } };
    class MutationObserver { constructor(f) { this.f = f; } observe(_, o) { if (o.attributes) watch = this.f; } }
    const env = { history, location, MutationObserver, document: { getElementById: (k) => (k === 'modal' ? modal : {}), querySelector: () => (on ? modal : null) },
      phone: () => phone, nameControls() {}, addEventListener: (_, f) => popped.push(f), setTimeout: (f) => later.push(f), U: { sel: 'home' }, DOC: () => true,
      NAVOPEN: false, window: {}, closeM: () => set(false), opened: (id) => { note = id; set(true); } };
    const app = new Function(...Object.keys(env), `${spare}
      const render=()=>pageTrail();
      function keepOpen(id){${keep} opened(id);}
      ${address}
      ${wire}
      return {render,keepOpen,laterOpenAddress,wireBack};`)(...Object.values(env));
    open = app.keepOpen;
    app.render(); app.wireBack(); app.laterOpenAddress(); settle();
  }
  load();
  const act = (f) => () => { f(); settle(); };
  return {
    open: (id) => { open(id); settle(); }, arrow: act(() => set(false)), gesture: act(() => history.back()), reload: load,
    sheet: act(() => set(true)), next: act(() => { set(false); later.push(() => { on = true; watch(); }); }), on: () => on,   // next: one sheet closes and another opens before the browser has gone back
    follow: (h) => act(() => { history.pushState(null, '', '/' + h); popped.forEach((f) => f()); if (h.includes('note=')) later.push(() => { open(h.split('=')[1]); }); })(),
    note: () => (on ? note : null), hash: () => location.hash, atStart: () => i === 0,
  };
}
const closed = (w, when) => { assert.equal(w.note(), null, when); assert.equal(w.hash(), '', when); };
/** Back until there is nothing left behind: the note must never come up again */
const backOut = (w) => { for (let n = 0; n < 6 && !w.atStart(); n++) { w.gesture(); closed(w, 'Back ' + (n + 1)); } assert.ok(w.atStart()); };

for (const phone of [true, false]) {
  const at = phone ? 'phone' : 'laptop';
  for (const how of phone ? ['arrow', 'gesture'] : ['arrow']) {
    test(`${at}: a reopened note closes by the ${how}, and a reload does not reopen it`, () => {
      const w = world('', phone);
      for (let n = 0; n < 2; n++) { w.open('d1'); w[how](); closed(w, 'closed'); }
      w.reload(); closed(w, 'reload');
      backOut(w);
    });
    test(`${at}: a note reached by its link closes by the ${how} and stays closed`, () => {
      const w = world('#note=d1', phone);
      assert.equal(w.note(), 'd1');
      w[how](); closed(w, 'closed');
      backOut(w);
      w.reload(); closed(w, 'reload');
    });
  }
  test(`${at}: a reload with the note open keeps it open, then it closes for good`, () => {
    const w = world('#note=d1', phone);
    w.reload(); assert.equal(w.note(), 'd1');
    w.arrow(); closed(w, 'closed');
    backOut(w);
    w.reload(); closed(w, 'reload');
  });
  test(`${at}: a second note opened over a linked one (Duplicate) closes to the page`, () => {
    const w = world('#note=d1', phone);
    w.open('d2'); w.arrow(); closed(w, 'closed');
    backOut(w);
  });
}

test('a note link followed inside the app closes and stays closed', () => {
  const w = world();
  w.follow('#note=d1'); assert.equal(w.note(), 'd1');
  w.arrow(); closed(w, 'closed');
  backOut(w);
});

for (const phone of [true, false]) test(`${phone ? 'phone' : 'laptop'}: a sheet opened straight after another closed stays open, and Back closes only it`, () => {
  const w = world('', phone);
  w.sheet(); for (let n = 0; n < 3; n++) { w.next(); assert.equal(w.on(), true, 'sheet ' + (n + 2)); }
  if (phone) w.gesture(); else w.arrow();
  assert.equal(w.on(), false); assert.ok(w.atStart(), 'nothing is left behind');
});
