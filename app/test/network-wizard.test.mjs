// The wizard's actions in the page, run against a stand-in engine that records what it is asked: what each choice actually does, in which order, and what happens when something is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as NetUI from '../network-ui.mjs';
import { plan } from '../network-plan.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = page.indexOf('/* networks: which network and which device this is'), to = page.indexOf('/* a bridge on this computer: a small program', from);
assert.ok(from > 0 && to > from, 'the page has the network glue');
const source = page.slice(from, to);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ids = { network: 'ABCD-1234', node: 'WXYZ-5678', networkShort: 'ABCD', nodeShort: 'WXYZ' };

function app({ places = [], role = 'founder', linked = false, audience = 'me' } = {}) {
  const calls = [], rec = (n) => async (...a) => { calls.push([n, ...a]); return n === 'share' ? 'eodb-join:1:LINK' : undefined; };
  const state = { places: places.map((p) => ({ ...p })), role, linked, audience };
  const els = { wizerr: { textContent: '' }, 'wizsetup-gmail': { innerHTML: '' }, 'wizsetup-drive': { innerHTML: '' }, wizserver: { innerHTML: '' }, modal: { classList: { contains: () => true } } };
  let sheet = '', renders = 0;
  const engine = {
    get role() { return state.role; },
    report: () => ({ share: state.linked ? {} : null }),
    networkSummary: () => { const ps = state.places.map((p) => ({ ...p, label: p.label || p.uri })), p = plan({ places: ps, nodes: [{ id: 'a', self: true, role: 'node' }], people: state.audience === 'others' ? 2 : 1, linked: state.linked || ps.length > 0 });
      return { ids, spaceName: 'Work', deviceName: 'amber fox', role: 'node', founder: state.role === 'founder', mirror: false, audience: state.audience, places: ps, nodes: [{ id: 'a', nodeId: ids.node, self: true, role: 'node', name: 'amber fox' }], plan: p }; },
    share: async (o) => { calls.push(['share', o.routes]); state.linked = true; if (!state.places.some((x) => x.uri.startsWith('relay:'))) state.places.push({ uri: 'relay:https://default.example', ok: true, label: 'default.example' }); return 'eodb-join:1:LINK'; },
    setAudience: rec('setAudience'), setPlaceRole: rec('setPlaceRole'), setNodeRole: rec('setNodeRole'),
  };
  const ctx = vm.createContext({ ENGINE: engine, EODB_NETUI: NetUI, esc, ic: () => '', D: {}, U: {}, DEFAULT_ROUTES: ['relay:https://default.example'], document: { getElementById: (id) => els[id] || null }, openSheet: (h) => { sheet = h; }, render: () => { renders++; },
    refreshLog: () => {}, fold: () => ({}), shareSpace: async () => {}, copyLink: () => {}, sendSpace: () => {}, alert: () => {}, copyRow: (v) => `<input value="${esc(v)}">`, gmailSteps: (bare) => `<div id="gsteps">GMAIL STEPS${bare ? ' BARE' : ''}</div>`, googleWizardHtml: () => '<div>DRIVE STEPS</div>',
    EODB_GMAIL: { prepare: async () => {} }, EODB_DRIVE: { prepare: async () => {} }, setInterval: () => 1, clearInterval: () => {}, Date });
  ctx.window = ctx; vm.runInContext(source, ctx);
  return { ctx, calls, state, els, sheet: () => sheet, renders: () => renders, text: () => sheet.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ') };   // regex-ok: reading our own rendered markup
}
const press = async (a, ...fns) => { for (const f of fns) await a.ctx[f[0]](...f.slice(1)); };

test('opening the wizard starts at who it is for, with the answer already given if there is one, and nothing is done until the person goes on', async () => {
  const a = app({ audience: 'others' }); a.ctx.openWizard();
  assert.equal(a.ctx.U.wiz.step, 'who'); assert.equal(a.ctx.U.wiz.who, 'others'); assert.match(a.text(), /Who is this network for\?/); assert.deepEqual(a.calls, []);
});

test('who it is for is saved when the person goes on, as the network\'s own word, and a joined device saves nothing', async () => {
  const a = app(); a.ctx.openWizard(); a.ctx.wizPick('who', 'others'); await a.ctx.wizNext();
  assert.deepEqual(a.calls, [['setAudience', 'others']]); assert.equal(a.ctx.U.wiz.step, 'meet');
  const g = app({ role: 'guest' }); g.ctx.openWizard(); await g.ctx.wizNext(); assert.deepEqual(g.calls, [], 'only the device that made the network says who it is for'); assert.equal(g.ctx.U.wiz.step, 'meet');
});

test('the relay: choosing it shares the network through the default relay if it is not shared yet, and says it is a dead drop; with nothing chosen the person cannot go on', async () => {
  const a = app(); a.ctx.openWizard(); await a.ctx.wizNext(); await a.ctx.wizNext(); assert.equal(a.ctx.U.wiz.step, 'meet', 'nothing chosen: stays');
  a.ctx.wizPick('meet', 'relay'); await a.ctx.wizNext();
  assert.deepEqual(a.calls.slice(1), [['share', ['relay:https://default.example']], ['setPlaceRole', 'relay:https://default.example', 'dead-drop']]); assert.equal(a.ctx.U.wiz.step, 'backup');
  const b = app({ places: [{ uri: 'relay:https://mine.example', ok: true }], linked: true }); b.ctx.openWizard(); await b.ctx.wizNext(); b.ctx.wizPick('meet', 'relay'); await b.ctx.wizNext();
  assert.deepEqual(b.calls.slice(1), [['setPlaceRole', 'relay:https://mine.example', 'dead-drop']], 'one already there is used, not added again');
});

test('Gmail: the setup steps stay hidden until the person asks; going on before it is set up says what to do and changes nothing; once it is set up it becomes a dead drop', async () => {
  const a = app(); a.ctx.openWizard(); await a.ctx.wizNext(); a.ctx.wizPick('meet', 'gmail');
  assert.ok(!a.sheet().includes('GMAIL STEPS')); assert.match(a.text(), /their own label in your Gmail/); assert.ok(a.sheet().includes('wizSetup(\'gmail\')'));
  a.ctx.wizSetup('gmail'); assert.ok(a.els['wizsetup-gmail'].innerHTML.includes('GMAIL STEPS BARE'), 'asked: the steps appear, without a second introduction that repeats what the wizard said');
  await a.ctx.wizNext(); assert.equal(a.els.wizerr.textContent, 'Finish setting up Gmail first, or untick it.'); assert.equal(a.ctx.U.wiz.step, 'meet'); assert.deepEqual(a.calls.filter((c) => c[0] === 'setPlaceRole'), []);
  a.state.places.push({ uri: 'gmail:abc.apps.googleusercontent.com', ok: true, label: 'Gmail' }); a.ctx.NETC = {}; vm.runInContext('NETC={}', a.ctx);
  await a.ctx.wizNext(); assert.deepEqual(a.calls.filter((c) => c[0] === 'setPlaceRole'), [['setPlaceRole', 'gmail:abc.apps.googleusercontent.com', 'dead-drop']]); assert.equal(a.ctx.U.wiz.step, 'backup');
  const mine = app({ places: [{ uri: 'gmail:abc.apps.googleusercontent.com', ok: true, label: 'Gmail' }], linked: true }); mine.ctx.openWizard(); await mine.ctx.wizNext(); mine.ctx.wizPick('meet', 'gmail');
  assert.match(mine.text(), /Already set up/); assert.ok(!mine.sheet().includes('wizSetup(\'gmail\')'));
});

test('a device that stays on: this computer makes this device a server; another computer shows the one line to run and changes nothing here; and a kind must be chosen', async () => {
  const a = app({ places: [{ uri: 'relay:https://r.example', ok: true }], linked: true }); a.ctx.openWizard(); await a.ctx.wizNext(); a.ctx.wizPick('meet', 'server');
  await a.ctx.wizNext(); assert.equal(a.els.wizerr.textContent, 'Choose which kind of computer will stay on.'); assert.deepEqual(a.calls.filter((c) => c[0] === 'setNodeRole'), []);
  await a.ctx.wizServer('program'); assert.match(a.els.wizserver.innerHTML, /run this, then leave it on/); assert.match(a.els.wizserver.innerHTML, /--join &quot;eodb-join:1:LINK&quot;|--join "eodb-join:1:LINK"/);
  await a.ctx.wizNext(); assert.deepEqual(a.calls.filter((c) => c[0] === 'setNodeRole'), [], 'the other computer says what it is when it joins');
  const b = app({ places: [{ uri: 'relay:https://r.example', ok: true }], linked: true }); b.ctx.openWizard(); await b.ctx.wizNext(); b.ctx.wizPick('meet', 'server'); await b.ctx.wizServer('browser'); assert.match(b.els.wizserver.innerHTML, /leave this page open/);
  await b.ctx.wizNext(); assert.deepEqual(b.calls.filter((c) => c[0] === 'setNodeRole'), [['setNodeRole', 'server']]); assert.equal(b.ctx.U.wiz.step, 'backup');
});

test('a private backup becomes personal storage, but a place already chosen as the dead drop is left as it is, and "no backup" does nothing', async () => {
  const drive = { uri: 'gdrive:abc.apps.googleusercontent.com', ok: true, label: 'Google Drive' }, relay = { uri: 'relay:https://r.example', ok: true };
  const a = app({ places: [relay, drive], linked: true }); a.ctx.openWizard(); await a.ctx.wizNext(); a.ctx.wizPick('meet', 'relay'); await a.ctx.wizNext(); a.calls.length = 0;
  a.ctx.wizPick('backup', 'drive'); await a.ctx.wizNext(); assert.deepEqual(a.calls.filter((c) => c[0] === 'setPlaceRole'), [['setPlaceRole', drive.uri, 'personal']]); assert.equal(a.ctx.U.wiz.step, 'done');
  const b = app({ places: [relay, drive], linked: true }); b.ctx.openWizard(); await b.ctx.wizNext(); b.ctx.wizPick('meet', 'drive'); await b.ctx.wizNext(); b.calls.length = 0; b.ctx.wizPick('backup', 'drive'); await b.ctx.wizNext();
  assert.deepEqual(b.calls.filter((c) => c[0] === 'setPlaceRole'), [], 'it is already the dead drop: not demoted to a backup');
  const c = app({ places: [relay], linked: true }); c.ctx.openWizard(); await c.ctx.wizNext(); c.ctx.wizPick('meet', 'relay'); await c.ctx.wizNext(); c.calls.length = 0; c.ctx.wizPick('backup', 'none'); await c.ctx.wizNext(); assert.deepEqual(c.calls, []); assert.equal(c.ctx.U.wiz.step, 'done');
  const d = app({ places: [relay], linked: true }); d.ctx.openWizard(); await d.ctx.wizNext(); d.ctx.wizPick('meet', 'relay'); await d.ctx.wizNext(); d.ctx.wizPick('backup', 'gmail'); await d.ctx.wizNext();
  assert.equal(d.els.wizerr.textContent, 'Finish setting up Gmail first, or choose No backup for now.'); assert.equal(d.ctx.U.wiz.step, 'backup');
});

test('the last screen shows how the network stands, the app is redrawn behind it so the badge updates, and going back keeps the choices', async () => {
  const a = app({ places: [{ uri: 'relay:https://r.example', ok: true, label: 'r.example' }], linked: true }); a.ctx.openWizard(); await a.ctx.wizNext(); a.ctx.wizPick('meet', 'relay'); await a.ctx.wizNext(); const before = a.renders(); await a.ctx.wizNext();
  assert.equal(a.ctx.U.wiz.step, 'done'); assert.ok(a.renders() > before, 'the page behind is redrawn'); assert.match(a.text(), /All set/); assert.match(a.text(), /Everyone can stay in sync/); assert.match(a.text(), /r\.example/);
  a.ctx.wizBack(); a.ctx.wizBack(); assert.equal(a.ctx.U.wiz.step, 'meet'); assert.deepEqual(a.ctx.U.wiz.meet, ['relay']);
});

test('the badge and the details window come from the engine\'s summary; a failing engine shows nothing instead of breaking the page', () => {
  const a = app({ places: [{ uri: 'relay:https://r.example', ok: true, label: 'r.example' }], linked: true });
  assert.match(a.ctx.netBadge(), /netbadge nb-ok.*WXYZ/s, 'a relay is a dead drop: green'); const personal = app({ places: [{ uri: 'relay:https://r.example', ok: true, role: 'personal' }], linked: true }); assert.match(personal.ctx.netBadge(), /nb-warn/, 'the same relay as personal storage is not a meeting point: amber'); assert.match(app().ctx.netBadge(), /nb-solo/, 'nothing shared: grey'); a.ctx.openNetwork(); assert.match(a.text(), /This network/); assert.match(a.text(), /ABCD-1234/);
  a.ctx.U.shareLink = 'https://app.example/#join=abc'; a.ctx.openNetwork(); assert.ok(a.sheet().includes('value="https://app.example/#join=abc"'));
  const broken = app(); vm.runInContext('ENGINE.networkSummary=()=>{throw new Error("not ready")}', broken.ctx); assert.equal(broken.ctx.netBadge(), ''); broken.ctx.openNetwork(); assert.equal(broken.sheet(), '', 'and nothing opens');
  const head = page.slice(page.indexOf('function spaceHead(){'), page.indexOf("spaceMenu()+'</div>';}", page.indexOf('function spaceHead(){')));
  assert.ok(head.length > 100 && !head.includes('netBadge()'), 'the device badge is no longer in the page header beside the space name');
  const foot = page.slice(page.indexOf(`h+='<div class="side-foot">'`)); const footEnd = foot.slice(0, foot.indexOf("'</div>';"));
  assert.ok(footEnd.includes("'Recycle bin'") && footEnd.includes("'Settings'") && !footEnd.includes("'Devices'"), 'the sidebar\'s foot has no Devices row any more: Devices is a part of Settings');
  assert.ok(page.includes("devices:P.device+P.link+") && page.includes("h+=thisDeviceCard(sign)||"), 'Settings > Devices opens on this device (one card: its badge, how it stands, how it signs, and the way into the network map)');
  assert.ok(page.includes("'sliders-horizontal','Settings','',netDot()"), 'Settings carries a dot only when the network needs a look, so a waiting private conversation is still seen from the sidebar');
  assert.ok(page.includes("SECTIONS.filter(x=>x[0]!=='net').map("), 'and the menu choices do not offer a Devices entry that would show nothing');
  assert.ok(page.includes("NAVOPEN?'Close':'Menu',!NAVOPEN&&(NETINV.length>0?'a private conversation is waiting'"), 'on a phone the Menu tab says a private conversation is waiting, since the badge is now inside the menu (and, after it, that nothing is saved yet)');
});
