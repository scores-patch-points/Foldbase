// scope-ui.test.mjs: what the new device keeps — the picker, its reading, and the words around it. Run as the page runs it (a vm).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
function load(over = {}) {
  const base = { esc: function (s) { return String(s); }, ic: function () { return ''; },
    D: { ws: [{ id: 'w1', name: 'Home' }, { id: 'w2', name: 'Mail' }], tb: [{ id: 't1', ws: 'w1' }, { id: 't2', ws: 'w1' }, { id: 't9', ws: 'w2' }] },
    U: {}, ENGINE: { mirror: false, standing: function () { return []; } },
    document: { querySelector: function () { return null; }, querySelectorAll: function () { return []; } },
    alert: function () {}, window: {}, linkBase: function () { return null; }, NO_LINK: 'no link',
    DEFAULT_ROUTES: [],
  };
  const ctx = vm.createContext(Object.assign(base, over));
  vm.runInContext(read('scope-ui.js') + '\n;globalThis.api = { wsTableCount, scopePickerHtml, readScopePicker, scopeLabel, scopeForDevice, scopeNames, makeSignInLink };', ctx);
  return ctx.api;
}

test('the picker names every database with its table count, defaulting to the whole space', () => {
  const api = load();
  const h = api.scopePickerHtml({});
  assert.ok(h.indexOf('What the new device keeps') >= 0);
  assert.ok(h.indexOf('Whole space') >= 0 && h.indexOf('checked') >= 0, 'whole space is pre-selected');
  assert.ok(h.indexOf('Home') >= 0 && h.indexOf('Mail') >= 0);
  assert.ok(h.indexOf('2 tables') >= 0 && h.indexOf('1 table') >= 0);
});

test('readScopePicker reads the choice, and refuses an empty narrowing', () => {
  var checked = [{ value: 'all', checked: true }];
  var api = load({ document: { querySelector: function () { return checked.filter(function (i) { return i.checked; })[0] || null; }, querySelectorAll: function () { return []; } } });
  assert.deepEqual(plain(api.readScopePicker()), { mode: 'all', dbs: null });
  var boxes = [{ value: 'w1', checked: true }];
  var api2 = load({ document: { querySelector: function () { return { value: 'some', checked: true }; }, querySelectorAll: function () { return boxes; } } });
  assert.deepEqual(plain(api2.readScopePicker()), { mode: 'some', dbs: ['w1'] });
  var api3 = load({ document: { querySelector: function () { return { value: 'some', checked: true }; }, querySelectorAll: function () { return []; } } });
  assert.equal(api3.readScopePicker(), 'ABORT');
});
test('the words name databases, and then whole space when nothing is narrowed', () => {
  const api = load();
  assert.equal(api.scopeLabel(null), 'the whole space');
  assert.equal(api.scopeLabel({ dbs: ['w1', 'w2'] }), 'Home, Mail');
  assert.equal(api.scopeLabel({ dbs: ['w9'] }), 'w9', 'an unknown id is named as-is, not dropped');
});

test('a device with no grant, or a whole-space grant, keeps everything', () => {
  const api = load();
  assert.deepEqual(api.scopeForDevice({ pub: 'x' }), null);
  const api2 = load({ ENGINE: { mirror: false, standing: function () { return [{ subject: 'd1', rights: ['read'], scope: ['*'] }]; } } });
  assert.deepEqual(api2.scopeForDevice({ pub: 'd1' }), null);
  const api3 = load({ ENGINE: { mirror: false, standing: function () { return [{ subject: 'd1', rights: ['read'], scope: ['ws:w1', 'x'] }]; } } });
  assert.deepEqual(plain(api3.scopeForDevice({ pub: 'd1' })), ['ws:w1', 'x']);
  assert.equal(api3.scopeNames(['ws:w1', 'tb:t1']), 'Home · 1 more area');
  assert.equal(api3.scopeNames(['ws:w9']), 'w9');
});