// The screen for checking a device (network-ui.mjs peopleHtml / checkHtml / checkResultHtml, and the page's openCheck / checkDevice), run against a stand-in engine that records what it is asked.
// What is attacked: that the screen never calls anything checked unless the engine says it matched; that the other person's code goes to the engine as typed; that a missing code, a failing engine and an unknown
// device do not break the page; that the words are plain; and that what it shows is only what a person needs (no key).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as NetUI from '../network-ui.mjs';
import { COPY, JARGON, allWords, peopleHtml, checkHtml, checkResultHtml, detailsHtml } from '../network-ui.mjs';
import { plan } from '../network-plan.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = page.indexOf('/* networks: which network and which device this is'), to = page.indexOf('/* a bridge on this computer: a small program', from), source = page.slice(from, to);
assert.ok(from > 0 && to > from, 'the page has the network glue');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: reading our own rendered markup
const ids = { network: 'ABCD-1234', node: 'WXYZ-5678', networkShort: 'ABCD', nodeShort: 'WXYZ' };
const MEMBERS = [
  { pub: 'a'.repeat(130), id: 'aaaaaaaa', name: 'Alice', self: true, admin: false, verified: true, changed: false },
  { pub: 'b'.repeat(130), id: 'bbbbbbbb', name: 'Bob', self: false, admin: false, verified: false, changed: false },
  { pub: 'c'.repeat(130), id: 'cccccccc', name: 'Carol', self: false, admin: true, verified: true, changed: false },
  { pub: 'd'.repeat(130), id: 'dddddddd', name: '', self: false, admin: false, verified: true, changed: true },
];

function app({ mine = 'abcd-efgh-ijkl-mnop', verify = (pub, typed) => typed === 'right-code', members = MEMBERS, myCodeFails = false } = {}) {
  const calls = []; let sheet = '', out = { innerHTML: '' }, box = { value: '', focus() { calls.push(['focus']); } };
  const engine = {
    myCode: async () => { if (myCodeFails) throw new Error('NO_KEY_YET'); return mine; },
    verifyMember: async (pub, typed) => { calls.push(['verifyMember', pub, typed]); const r = verify(pub, typed); if (r instanceof Error) throw r; return r; },
    networkSummary: () => ({ ids, spaceName: 'Work', deviceName: 'amber fox', role: 'node', founder: false, mirror: false, audience: 'me', places: [], nodes: [{ id: 'a', nodeId: ids.node, self: true, role: 'node', name: 'amber fox' }], plan: plan({ places: [], nodes: [{ id: 'a', self: true, role: 'node' }], people: 1, linked: false }), members }),
  };
  const ctx = vm.createContext({ ENGINE: engine, EODB_NETUI: NetUI, esc, ic: () => '', D: {}, U: {}, document: { getElementById: (id) => (id === 'checkcode' ? box : id === 'checkresult' ? out : null) }, openSheet: (h) => { sheet = h; }, alert: (m) => calls.push(['alert', m]), setInterval: () => 1, clearInterval: () => {}, Date });
  ctx.window = ctx; vm.runInContext(source, ctx);
  return { ctx, calls, box, out, sheet: () => sheet };
}

test('the list names the others, says which were checked, and offers a check for each; nothing for this device, nothing at all when there is no one else', () => {
  const html = peopleHtml(MEMBERS), t = text(html);
  assert.ok(t.includes('Bob') && t.includes('Carol') && !t.includes('Alice'), 'the others, not this device');
  assert.equal((html.match(/onclick="openCheck\(/g) || []).length, 3, 'one button for each of the three others');   // regex-ok: counting buttons in our own markup
  assert.match(html, /Not checked/); assert.match(html, /Checked/); assert.match(html, /Changed since you checked it/); assert.match(t, /A device with no name/); assert.match(t, /Administrator/);
  assert.match(html, /Check again/, 'a device already checked can be checked again'); assert.equal(peopleHtml([]), ''); assert.equal(peopleHtml(undefined), ''); assert.equal(peopleHtml([MEMBERS[0]]), '');
  assert.ok(!html.includes(MEMBERS[1].pub.slice(0, 20)) || html.includes(`openCheck('${MEMBERS[1].pub}')`), 'the device is named to the page only in the button that opens its check');
});

test('the details window carries the list, and the old window is unchanged for a summary with no people', () => {
  const s = app().ctx.ENGINE.networkSummary(); assert.match(text(detailsHtml(s, {})), /Check a device/);
  const bare = { ...s }; delete bare.members; assert.ok(!text(detailsHtml(bare, {})).includes('Check a device'));
});

test('the screen shows this device’s code to read out, a box for theirs, and what to do in three steps; with no code yet it says so instead of showing nothing', () => {
  const h = checkHtml(MEMBERS[1], { mine: 'abcd-efgh-ijkl-mnop' }), t = text(h);
  assert.match(t, /abcd-efgh-ijkl-mnop/); assert.match(h, /id="checkcode"/); assert.match(h, /id="checkresult"/); assert.match(h, /aria-live="polite"/); assert.match(t, /Bob/); assert.match(t, /bbbbbbbb/);
  for (const step of COPY.check.steps) assert.ok(t.includes(step));
  assert.match(h, /checkDevice\('b{130}'\)/, 'the button checks the device this screen is for');   // regex-ok: reading our own markup
  const none = text(checkHtml(MEMBERS[1], { mine: null })); assert.ok(none.includes(COPY.check.notReady) && !/[a-z2-7]{4}-[a-z2-7]{4}/.test(none));   // regex-ok: a code's shape
  assert.ok(!h.includes('c'.repeat(130)), 'nothing about any other device on this device’s screen');
});

test('what the check said: a match offers the way back, a mismatch says not to go on, and neither shows a code', () => {
  const ok = checkResultHtml(true), bad = checkResultHtml(false);
  assert.ok(text(ok).includes(COPY.check.ok) && ok.includes('openNetwork()')); assert.ok(text(bad).includes(COPY.check.bad) && !bad.includes('openNetwork()')); assert.match(bad, /nstat warn/);
});

test('the words are plain: none of the words the network screens keep out, in the new copy or anywhere', () => {
  const words = allWords().join(' ').toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy to lint it
  assert.deepEqual(JARGON.filter((j) => !j.includes(' ') && words.includes(j)), []);
  for (const line of [COPY.people.intro, ...COPY.check.steps, COPY.check.ok, COPY.check.bad]) assert.ok(line.length < 330, 'short enough to read on a phone');
});

test('opening the check shows this device’s code, and puts the cursor in the box; an unknown device opens nothing; with no code yet the screen still opens and says so', async () => {
  const a = app(); await a.ctx.openCheck(MEMBERS[1].pub); assert.match(text(a.sheet()), /abcd-efgh-ijkl-mnop/); assert.deepEqual(a.calls, [['focus']]);
  const none = app(); await none.ctx.openCheck('f'.repeat(130)); assert.equal(none.sheet(), '', 'no such device: nothing opens');
  const late = app({ myCodeFails: true }); await late.ctx.openCheck(MEMBERS[1].pub); assert.ok(text(late.sheet()).includes(COPY.check.notReady));
});

test('what is typed goes to the engine exactly as typed, and the screen believes only the engine: a match, a mismatch, and an engine that fails are three different answers', async () => {
  const a = app(); await a.ctx.openCheck(MEMBERS[1].pub);
  a.box.value = 'right-code'; await a.ctx.checkDevice(MEMBERS[1].pub); assert.deepEqual(a.calls.filter((c) => c[0] === 'verifyMember'), [['verifyMember', MEMBERS[1].pub, 'right-code']]); assert.ok(text(a.out.innerHTML).includes(COPY.check.ok));
  a.box.value = 'WRONG  code'; await a.ctx.checkDevice(MEMBERS[1].pub); assert.equal(a.calls.filter((c) => c[0] === 'verifyMember').at(-1)[2], 'WRONG  code', 'not tidied up before the engine sees it'); assert.ok(text(a.out.innerHTML).includes(COPY.check.bad) && !text(a.out.innerHTML).includes(COPY.check.ok));
  const broken = app({ verify: () => new Error('boom') }); await broken.ctx.openCheck(MEMBERS[1].pub); broken.box.value = 'right-code'; await broken.ctx.checkDevice(MEMBERS[1].pub); assert.ok(text(broken.out.innerHTML).includes(COPY.check.bad), 'an engine that fails is not a match');
  const empty = app(); await empty.ctx.openCheck(MEMBERS[1].pub); empty.box.value = ''; await empty.ctx.checkDevice(MEMBERS[1].pub); assert.ok(text(empty.out.innerHTML).includes(COPY.check.bad), 'an empty box is not a match');
});

test('the page forgets its cached summary after a check, so that the list shows the device as checked', async () => {
  const a = app(); a.ctx.NETC = { v: { stale: true }, t: Date.now(), d: a.ctx.D }; await a.ctx.openCheck(MEMBERS[1].pub); a.box.value = 'right-code'; await a.ctx.checkDevice(MEMBERS[1].pub);
  assert.equal(Object.keys(vm.runInContext('NETC', a.ctx)).length, 0, 'the cached summary is dropped');
});
