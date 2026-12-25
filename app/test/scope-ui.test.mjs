// scope-ui.test.mjs: the sign-in link is for the whole space, and a device already linked to some databases is said to be able to read everything. Run as the page runs it (a vm).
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
    codeReady: async () => {}, DEFAULT_ROUTES: [],
  };
  const ctx = vm.createContext(Object.assign(base, over));
  vm.runInContext(read('scope-ui.js') + '\n;globalThis.api = { scopeLabel, scopeForDevice, scopeNames, makeSignInLink, deviceScopeSuffix, picker: typeof scopePickerHtml };', ctx);
  return ctx.api;
}

test('no link to some databases is offered or asked for: the link is the whole space', async () => {
  const asked = [];
  const api = load({ window: { EODB_SHELL: {} }, ENGINE: { mirror: false, standing: () => [], deviceLink: async (o) => { asked.push(o); return o.mirror ? 'view' : 'link'; } } });
  assert.equal(api.picker, 'undefined', 'there is no picker');
  assert.equal(await api.makeSignInLink(false, 'Pat\u2019s iPad'), 'link');
  assert.equal(await api.makeSignInLink(true, 'Pat\u2019s iPad'), 'view');
  assert.ok(asked.every((o) => !o.scope && !o.readsAll), 'the engine is never asked for a narrowed link');
  assert.ok(asked.every((o) => o.name === 'Pat\u2019s iPad'), 'the name the giver chose travels with the invite');
});

test('a device linked to some databases earlier is said to be able to read everything', () => {
  const api = load({ ENGINE: { mirror: false, standing: () => [{ subject: 'd1', rights: ['read'], scope: ['ws:w1'] }] } });
  assert.equal(api.deviceScopeSuffix({ pub: 'd1' }), ' &middot; keeps Home, can read everything');
  assert.equal(api.deviceScopeSuffix({ pub: 'other' }), '');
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