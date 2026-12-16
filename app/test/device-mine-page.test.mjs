// The Accounts screen (people.js) and who may use it: the device that made the space, and a device it named as its own (engine markMine); no other. And a space for
// other people too does not offer to connect an account at all: whoever joins reads all of it (see device-mine.test.mjs for the engine's side).
// What would show it wrong: a device that merely joined approving a helper or connecting an account; a named device refused; the providers offered in a space for others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICES } from '../logins.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'people.js'), 'utf8');

function page({ role = 'guest', mine = false, audience = 'me', helpers = [], confirmed = true } = {}) {
  const shown = [], written = [], said = {};
  const el = (id) => ({ id, value: '', set textContent(t) { said[id] = t; }, get textContent() { return said[id] || ''; }, style: {}, disabled: false });
  const fields = { aerr: el('aerr'), aaddr: { ...el('aaddr'), value: 'me@fastmail.com' }, apass: { ...el('apass'), value: 'abcdefghijklmnop' }, alabel: el('alabel'), aok: el('aok') };
  const window = { addEventListener() {}, PIM_TRUST: { helpersOf: () => helpers, trustOf: () => null } }; window.parent = window;
  const ctx = vm.createContext({
    console, URL, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, PIM_TRUST: window.PIM_TRUST, addEventListener() {}, removeEventListener() {}, window, LOG: [], D: {}, U: {}, location: {}, navigator: {},
    document: { getElementById: (id) => fields[id] || null }, confirm: () => confirmed, alert() {},
    ENGINE: { role, mirror: false, view: () => [], members: () => [{ self: true, mine, pub: 'me' }], audience: () => audience, sealFor: async () => 'sealed', share: async () => 'link' },
    bottomSheet: (t, h) => shown.push([t, h]), esc: (x) => String(x), ic: () => '', PIM: () => ({ accts: new Map() }), appendQ: async (op, body) => { written.push([op, body]); },
    fold: () => ({}), accountsSheet: undefined, closeM() {}, render() {}, snack() {}, refreshLog() {}, uid: () => 'x', focusId() {},
  });
  vm.runInContext(source, ctx);
  return { ctx, shown, written, said, run: (code) => vm.runInContext(code, ctx) };
}
const helper = { dev: 'h1', box: 'b1', approved: false, name: 'Helper' };

test('1. the Logins page offers the providers to the maker and to a device it named', () => {
  for (const [who, args] of [['the maker', { role: 'founder' }], ['a named device', { role: 'guest', mine: true }]]) {
    const p = page(args); const drawn = p.run('vLogins()');
    assert.match(drawn, /keep a copy of your mail/, who);
    assert.match(drawn, /addAccount\('fastmail'\)/, who);   // regex-ok: our own markup
    assert.doesNotMatch(drawn, /for other people too/, who);
  }
});

test('2. only the maker and a named device may approve a helper; a device that merely joined may not', async () => {
  const others = page({ role: 'guest', mine: false, helpers: [helper] });
  await others.run("approveHelper('h1')");
  assert.deepEqual(others.written, [], 'nothing is written by a device that is not the maker\'s');
  for (const args of [{ role: 'founder' }, { role: 'guest', mine: true }]) {
    const p = page({ ...args, helpers: [helper] }); await p.run("approveHelper('h1')");
    assert.equal(p.written[0] && p.written[0][0], 'pim-ok=', JSON.stringify(args));
  }
});

test('3. connecting an account: a joined device is told why not; a named one goes on to the helper step', async () => {
  const stranger = page({ role: 'guest', mine: false }); await stranger.run("connectAccount('fastmail')");
  assert.match(stranger.said.aerr, /marked as yours/, 'it says what would make it allowed');
  const named = page({ role: 'guest', mine: true }); await named.run("connectAccount('fastmail')");
  assert.match(named.said.aerr, /Start a helper first/, 'a named device is past the first check and meets the next one');
  const maker = page({ role: 'founder' }); await maker.run("connectAccount('fastmail')");
  assert.match(maker.said.aerr, /Start a helper first/);
});

test('4. in a space for other people too, no account is offered or taken, whoever asks', async () => {
  for (const args of [{ role: 'founder' }, { role: 'guest', mine: true }]) {
    const p = page({ ...args, audience: 'others' }); const drawn = p.run('vLogins()');
    assert.doesNotMatch(drawn, /addAccount\(/);   // regex-ok: our own markup
    assert.match(drawn, /for other people too/);
    assert.doesNotMatch(drawn, /Copy the helper command/, 'and no helper is suggested');
    await p.run("connectAccount('fastmail')");
    assert.match(p.said.aerr, /for other people too/);
    assert.deepEqual(p.written, []);
  }
});

test('5. the Logins page offers Google first, each service under its own mark, and a sign-in page from logins.mjs once', () => {
  const p = page({ role: 'founder' });
  const names = () => JSON.parse(p.run('JSON.stringify(loginSites().map((x) => x[0]))'));
  assert.deepEqual(names(), ['Google', 'iCloud Mail', 'Fastmail', 'Outlook', 'Yahoo Mail'], 'before logins.mjs has arrived');
  const drawn = p.run('vLogins()');
  assert.equal(p.run('loginSites().every((x) => loginLogo(x[1]).startsWith("<svg"))'), true);
  assert.ok(drawn.includes('#4285F4') && drawn.includes('#6001D2'), 'the marks are on the buttons');
  p.ctx.__services = [...SERVICES, { name: 'Elsewhere', page: 'https://example.com/' }]; p.run('let CM = { SERVICES: __services };');
  assert.equal(p.run('window.CM'), undefined, 'control: index.html holds CM in a `let`, which is not on window');
  assert.deepEqual(names(), ['Google', 'iCloud Mail', 'Fastmail', 'Outlook', 'Yahoo Mail', 'Elsewhere'], 'Google is not listed twice, and a service only logins.mjs knows is added');
  assert.equal(p.run("loginLogo('https://example.com/')"), '', 'any other site gets the globe (which this harness draws as nothing)');
});
