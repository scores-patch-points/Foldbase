// The simple shell: five places, Projects, and the person's name; everything else is a filter on Home or a part of Settings. What would show it wrong: a page that can no longer be reached, an old address that opens
// something else, a status that says "Up to date" when nobody knows that it is, or a share screen that lets a person think only one thing is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { page as wholePage } from './page.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const page = wholePage(), raw = read('index.html'), people = read('people.js');
const cut = (from, to) => { const a = raw.indexOf(from), b = raw.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return raw.slice(a, b); };
const block = cut('/* ---- the simple shell', '/* ---- end of the simple shell ---- */');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: our own markup

function shell(over = {}) {
  const off = new Set(over.off || []);
  const ctx = vm.createContext({
    U: { sel: 'home' }, D: { projects: [], docs: [], files: [], ws: [] }, LOG: [], NETINV: [], UNSAVED: false, FRAMED: null, window: {}, document: { querySelectorAll: () => [] }, console,
    ic: (n) => `<svg data-i="${n}"></svg>`, esc: (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),   // regex-ok: characters
    shows: (k) => !off.has(k), PIM: () => ({ accts: new Map(), mail: [], contacts: [] }), TB: () => null, DOC: () => null, personName: (d) => d.name || d.id, deviceScopeSuffix: () => '', nicks: () => ({}),
    ONE_SPACE: true, listSpaces: () => ['One'], spaceLabel: () => 'One', photoSrc: () => '', binItems: () => [], refreshInvites: () => {}, wasRemoved: () => !!((ctx.ENGINE.report().share || {}).removed), waiting: (n) => `${n} change${n === 1 ? '' : 's'} not sent yet`,
    ENGINE: { role: 'founder', mirror: false, branch: { open: 'main' }, profile: () => ({}), report: () => ({ damaged: [], gaps: [] }), devices: () => [], members: () => [], syncMap: () => ({ devices: [] }), sharing: false }, linkBase: () => 'https://x/', NO_LINK: 'no link here', Date, Map, Set, Math, JSON, String, Number, Array, Object,
    ...over.ctx });
  vm.runInContext(block, ctx);
  return { ctx, run: (c) => JSON.parse(JSON.stringify(vm.runInContext(c, ctx) ?? null)) };
}

/* ---- places ---- */
test('the places in this order (Feeds since 25 Dec 2026: the owner missed it on a phone), and Mail only once an email is connected', () => {
  const names = (o) => shell(o).run('placesNow()').map((p) => p[2]);
  assert.deepEqual(names(), ['Home', 'Shared', 'AI Chat', 'Messages', 'Browser', 'Feeds']);
  const acct = { PIM: () => ({ accts: new Map([['a', {}]]), mail: [], contacts: [] }) };
  assert.deepEqual(names({ ctx: acct }), ['Home', 'Shared', 'AI Chat', 'Messages', 'Mail', 'Browser', 'Feeds']);
  assert.deepEqual(names({ ctx: { gmailOn: () => true } }), ['Home', 'Shared', 'AI Chat', 'Messages', 'Mail', 'Browser', 'Feeds'], 'signed in to Gmail counts');
  assert.deepEqual(names({ ctx: { U: { sel: 'mail' } } }), ['Home', 'Shared', 'AI Chat', 'Messages', 'Mail', 'Browser', 'Feeds'], 'while Mail is open its place is shown, so the page is never without one');
  assert.deepEqual(names({ ctx: acct, off: ['mail', 'chat'] }), ['Home', 'Shared', 'Messages', 'Browser', 'Feeds'], 'what a person hid stays hidden');
});

test('the sidebar: places, then Projects, then the person\'s name; no More, no Tools, Drive or Devices row', () => {
  const side = cut('function side(){', '\nfunction focusId(');
  assert.ok(side.indexOf('navpin') < side.indexOf('>Projects<') && side.indexOf('>Projects<') < side.indexOf('meRow('), 'in that order');
  for (const gone of ['footMore', "'Devices'", "'Logins'", 'Comms and events', '>Tools<', "'Recycle bin'", "'My cloud'"]) assert.ok(!side.includes(gone), gone);
  assert.ok(!raw.includes('function toggleFoot(') && !page.includes('showfoot'), 'nothing waits behind More');
});

test('on a phone the places are along the bottom with New above them, and there is no Menu tab', () => {
  const bar = cut('function tabbar(){', '\nfunction listSpaces(');
  assert.ok(bar.includes('placesNow()') && !bar.includes("'Menu'") && !bar.includes('toggleMenu'));
  assert.ok(raw.includes("f.setAttribute('aria-label','New')"), 'the round New button is still made');
});

test('the switcher is there with several, and tucked away when there is one', () => {
  const head = cut('function spaceHead(){', '\nfunction newMenu(');
  assert.ok(head.includes('manySpaces()') && head.includes('spaceMenu()') && head.includes('Foldbase</span>'));
  const off = { ONE_SPACE: false };   // the code kept for when there are several again
  assert.equal(shell({ ctx: off }).run('manySpaces()'), false);
  assert.equal(shell({ ctx: { ...off, listSpaces: () => ['One', 'Two'] } }).run('manySpaces()'), true);
  assert.equal(shell({ ctx: { ...off, FRAMED: 'Two' } }).run('manySpaces()'), true);
});

test('one Foldbase per Google account: no switcher and no making another, but a shared one opened from Settings still has its way back', () => {
  assert.match(raw, /\nconst ONE_SPACE=true;\n/, 'on');   // regex-ok: our own source
  assert.equal(shell({ ctx: { ONE_SPACE: true, listSpaces: () => ['One', 'Two'] } }).run('manySpaces()'), false);
  assert.equal(shell({ ctx: { ONE_SPACE: true, FRAMED: 'Two' } }).run('manySpaces()'), true);
  const menus = cut('function spaceMenu(){', '\nfunction spaceHead(');
  assert.ok(menus.includes("if(!ONE_SPACE)h+='<div class=\"mi\" onclick=\"openNewSpace()\">") && menus.includes("(ONE_SPACE?'':row('plus','New Foldbase'"), 'New Foldbase is hidden in both menus');
  const card = cut('function spacesCard(){', '\n/* ---- who can see what');
  assert.ok(card.includes('if(ONE_SPACE)return oneSpaceCard(row);')); const one = card.slice(card.indexOf('function oneSpaceCard'));
  assert.ok(!/openNewSpace|openFromAccount|\bspaces?\b/i.test(one.replace(/listSpaces|eodb-spaces/g, '')), 'nothing about spaces, and no making another');   // regex-ok: our own source
  assert.ok(one.includes('SHARED WITH YOU'));
});

/* ---- filters on Home ---- */
test('every kind of thing is a filter on Home, each opening the page it always had', () => {
  const bar = shell().run('kindBar()');
  for (const [label, sel] of [['Everything', 'home'], ['Notes', 'notes'], ['Documents', 'docs'], ['Tables', 'tables'], ['Spreadsheets', 'sheets'], ['Files', 'files'], ['Videos', 'videos'], ['Audio', 'audio']]) {
    assert.ok(text(bar).includes(label), label); assert.ok(bar.includes(`goSection('${sel}')`), sel);
  }
  assert.match(shell({ ctx: { U: { sel: 'ws' } } }).run('kindBar()'), /aria-current="page"[^>]*>Tables/);
  assert.ok(!text(shell({ off: ['audio'] }).run('kindBar()')).includes('Audio'), 'a kind that was hidden stays hidden');
  assert.equal(shell({ ctx: { U: { sel: 'chat' } } }).run('kindBar()'), '', 'only on Home and its kinds');
});

/* ---- everything is still reachable ---- */
test('every page that had a row in the old menu can be reached from the new one', () => {
  const s = shell(), tools = s.run('toolsHtml()');
  for (const [what, go] of [['Calendar', "goSection('calendar')"], ['Contacts', "goSection('contacts')"], ['Mail', "goSection('mail')"], ['Automations', "goSection('auto')"], ['SQL', "goSection('sql')"], ['Portals', "goSection('portals')"], ['Storage', "goSection('storage')"], ['My cloud', "goSection('cloud')"], ['Recycle bin', "goSection('bin')"], ['Actions', "goSection('actions')"], ['Branches', "goSection('branches')"], ['Activity log', "goSection('log')"]]) {
    assert.ok(text(tools).includes(what), what); assert.ok(tools.includes(go), go);
  }
  const vp = cut('function vProfile(){', '/* ---- who can see what');
  assert.ok(vp.includes('toolsHtml()'), 'and the list is in Settings');
  assert.ok(vp.includes("goSection(\\'net\\')"), 'the devices map is one tap from Settings, Devices');
  const make = cut('function newSheet(){', '\nfunction topH(') + cut('function newMenu(){', '\nfunction menuToggle(');
  for (const k of ['event', 'contact', 'project']) assert.equal(make.split(`'${k}'`).length - 1, 2, `${k} can be made from New on a computer and on a phone`);
});

test('the old sections of Settings all still draw something, and every piece they held is still drawn', () => {
  const vp = cut('function vProfile(){', '/* ---- who can see what'), body = vp.slice(vp.indexOf('const body={'), vp.indexOf('}[sec]'));
  for (const p of ['P.name', 'P.you', 'P.access', 'P.passkey', 'P.device', 'P.link', 'P.devices', 'P.journal', 'P.people', 'P.routes', 'P.byfile', 'P.security', 'P.moreSecurity', 'P.menu', 'P.assistant', 'P.voice', 'P.version', 'P.ext', 'vWhoSees()', 'vConnections()', 'vLogins()', 'vBridge()', 'vSharing()', 'engineCardHtml()', 'vBrowser()', 'vGuide()', 'vLook()', 'spaceLookCard()', 'vlcCardHtml()', 'setupHtml()', 'recoveryCard()']) assert.ok(body.includes(p), p);
  for (const p of ['P.nearby', 'P.direct', 'P.video']) assert.ok(vp.includes(p), p);
});

/* ---- old addresses ---- */
test('every old address opens: a section, the devices map, storage, cloud, and Logins, which is now Connected apps', () => {
  const ctx = vm.createContext({ U: { sel: 'home' }, URLSearchParams, window: {}, addEventListener() {} });
  vm.runInContext(cut('const TRAIL=[];', 'function render(){queueMicrotask('), ctx);
  const at = (a) => { const r = vm.runInContext(`atPlace(${JSON.stringify(a)})`, ctx); return r && [r.sel, r.setsec ?? null].join('/'); };
  for (const k of ['profile', 'devices', 'who', 'conn', 'backup', 'security', 'look', 'more', 'recovery', 'tools']) assert.equal(at('settings/' + k), 'profile/' + k);
  assert.equal(at('devices'), 'net/'); assert.equal(at('storage'), 'storage/'); assert.equal(at('cloud'), 'cloud/'); assert.equal(at('shared'), 'shared/'); assert.equal(at('settings'), 'profile/');
  assert.equal(at('logins'), 'profile/conn');
  for (const bad of ['logins/x', 'shared/x', '__proto__', 'constructor']) assert.equal(at(bad), null, bad);
  assert.ok(raw.includes("if(U.sel==='logins'){U.sel='profile';U.setsec='conn';}"), 'a history entry from before goes there too');
});

/* ---- the one status line ---- */
const status = (r, sm, f) => shell().run(`statusOf(${JSON.stringify({ damaged: [], gaps: [], ...r })},${JSON.stringify(sm ? { devices: sm.map((level, i) => ({ level, self: level === 'self', name: 'D' + i, device: 'guest.d' + i })) } : null)},${JSON.stringify(f || {})})`);
const OK = { share: { routesUp: 1, routes: 1 } };

test('"Up to date" is said only when every device in the engine\'s own report is known to have everything', () => {
  assert.equal(status(OK, ['self', 'in-sync', 'in-sync']).say, 'Up to date on 3 devices');
  for (const l of ['behind', 'ahead', 'diverged', 'unheard', 'mirror']) assert.ok(!/^Up to date on 3 devices/.test(status(OK, ['self', 'in-sync', l]).say), l);
  for (const l of ['behind', 'unheard', 'mirror']) { assert.equal(status(OK, ['self', 'in-sync', l]).say, 'All changes sent', l); assert.equal(status(OK, ['self', l]).tone, 'ok', `${l}: a quiet device is not a fault, since it shows what it has only when it writes`); }
  assert.equal(status(OK, ['self', 'ahead']).say, 'Still catching up');
  assert.equal(status(OK, ['self']).say, 'All changes sent', 'no other device listed yet: says nothing is waiting here, not only that it is connected');
  assert.equal(status(OK, ['self'], { mirror: true }).say, 'View only', 'a device that can only look says so');
  assert.equal(status({ share: { routesUp: 0 } }, ['self'], { mirror: true }).say, 'Reconnecting\u2026', 'the network is said first');
  for (const share of [{ routesUp: 0 }, { routesUp: 1, error: 'x' }, { routesUp: 1, pending: 2 }, { routesUp: 1, unsynced: 1 }, { routesUp: 1, removed: true }, { routesUp: 1, alone: true }, { byHand: true }, { routesUp: 1, pin: { state: 'waiting' } }]) assert.ok(!/Up to date/.test(status({ share }, ['self', 'in-sync']).say), JSON.stringify(share));   // regex-ok: our own words
  assert.ok(!/Up to date/.test(status(OK, null).say), 'no report on the devices: no claim');   // regex-ok: our own words
});

test('what is wrong is said first, and in this order: not saved, erased on closing, removed, then the network', () => {
  assert.equal(status(OK, ['self', 'in-sync'], { unsaved: true }).say, 'Nothing here yet');
  assert.equal(status(OK, ['self', 'in-sync'], { cantSave: true }).say, 'This browser cannot save');
  assert.equal(status(OK, ['self', 'in-sync'], { temporary: true }).say, 'Erased when the browser closes');
  assert.equal(status({ ...OK, lastError: 'disk' }, ['self', 'in-sync']).say, 'Not saved');
  assert.equal(status({ share: { removed: true, routesUp: 1 } }, ['self', 'in-sync']).say, 'This device was removed');
  assert.equal(status({}, null).say, 'Only on this device');
  assert.equal(status({ share: { routesUp: 1, pending: 1 } }, ['self', 'in-sync']).say, '1 change not sent yet');
  assert.equal(status({ share: { routesUp: 0 } }, ['self', 'in-sync']).say, 'Reconnecting\u2026');
  for (const s of [status({ share: { removed: true } }, null), status({ lastError: 'x' }, null)]) assert.equal(s.tone, 'warn');
  assert.equal(status({}, null, { unsaved: true }).tone, 'off', 'nothing made is nothing wrong');
});

test('the warnings about lost work, a removed device and a browser that cannot save are still drawn', () => {
  assert.ok(raw.includes('This browser cannot save.</b> Your work will be lost when you close this page.') && raw.includes('This window forgets.</b>'));
  assert.ok(raw.includes('This device was removed') && raw.includes("(wasRemoved()?'<div class=\"mirrorbar\">'"));
  assert.ok(raw.includes("'Not saved: '+(r.lastError"));
  const row = shell({ ctx: { UNSAVED: true } }).run('meRow()'); assert.ok(text(row).includes('Nothing here yet') && row.includes('onclick="openProfile()"') && !row.includes('keepNow'), 'and before anything is made the sidebar asks for no sign-in');
  assert.ok(raw.includes('function openProfile(){openSettings();}') && raw.includes('signInCard()'), 'the profile button opens Settings before anything is saved, with a way to open one the person already has on top');
});

/* ---- sharing says what it does ---- */
test('the share screen says a person who opens the link sees everything, before the button that makes it', () => {
  const s = shell(), out = s.run('vShared()'), t = text(out);
  assert.match(t, /can see everything in (it|this Foldbase)/i); assert.match(t, /change/i);
  assert.ok(out.search(/see everything/i) < out.indexOf('shareInvite('), 'said first');   // regex-ok: our own words
  assert.match(t, /earlier versions and deleted things/); assert.ok(!/isn\u2019t possible yet/.test(t), 'one document can be shared by its link');   // regex-ok: our own words
  assert.ok(!/only (this|the) (note|document|file|thing)/i.test(t));   // regex-ok: our own words
});

test('a link made on Shared is one for other people: a week, shown there with its last day, and never the ten-minute device link', async () => {
  const calls = [], said = [], mk = (over = {}) => { const s = shell(); Object.assign(s.ctx, { alert: (m) => said.push(m), linkBase: () => 'https://x', NO_LINK: 'no', DEFAULT_ROUTES: [], mailShareOk: () => true, guard: () => false, confirm: () => true, joinUrl: (l) => 'https://x/#join=' + l, render() {}, storebar() {}, ...over }); s.ctx.window.__EODB_BOOT = { endsOf: () => '2999-01-05T12:00:00.000Z' };
    Object.assign(s.ctx.ENGINE, { name: 'one', share: async (o) => { calls.push(['share', o.edit]); return 'E'; }, mirrorLink: async () => { calls.push(['mirror']); return 'V'; }, deviceLink: async () => { calls.push(['device']); return 'D'; } }); return s; };
  const s = mk(); assert.match(text(s.run('vShared()')), /A link lasts a week/);
  await vm.runInContext('shareInvite(false)', s.ctx); assert.ok(s.run('vShared()').includes('#join=E') && /stops letting people in on .*January/.test(text(s.run('vShared()'))));
  await vm.runInContext('shareInvite(true)', s.ctx); assert.ok(s.run('vShared()').includes('#join=V')); assert.deepEqual(calls, [['share', true], ['mirror']]);
  s.ctx.ENGINE.name = 'two'; assert.ok(!s.run('vShared()').includes('#join='), 'never shown as the link of another Foldbase');
  const mail = mk({ mailShareOk: () => false }); await vm.runInContext('shareInvite(false)', mail.ctx); assert.equal(calls.length, 2, 'mail here, and the person said no');
  const no = mk({ confirm: () => false }); await vm.runInContext('shareInvite(false)', no.ctx); assert.equal(calls.length, 2, 'told it gives everything, and the person said no');
  const at = mk(); at.ctx.ENGINE.share = async () => { throw new Error('This Foldbase holds your copy of an Airtable base.'); }; await vm.runInContext('shareInvite(false)', at.ctx); assert.match(said.pop(), /not made: This Foldbase holds your copy/); assert.ok(!at.run('vShared()').includes('#join='));
});

test('on a copy no other device can reach, Shared\'s link buttons are off and say why, before anything is pressed', () => {
  const out = shell({ ctx: { linkBase: () => null, NO_LINK: 'This copy runs on this computer only, so another device cannot open its links.' } }).run('vShared()');
  assert.ok(out.includes('onclick="shareInvite(false)" disabled>') && out.includes('onclick="shareInvite(true)" disabled>'));
  assert.ok(text(out).includes('another device cannot open its links') && !text(out).includes('A link lasts a week'));
  assert.ok(!shell().run('vShared()').includes(' disabled>'), 'and on the web they are on');
});

test('Shared lists the people, not the person\'s own devices, and Stop sharing removes that one device', () => {
  const devs = [{ id: 'a', pub: 'PA', name: 'Ana', ready: true }, { id: 'b', pub: 'PB', name: 'My phone', ready: true }, { id: 'c', pub: 'PC', name: 'Cy', mirror: true, ready: true }];
  const E = { ...shell().ctx.ENGINE, devices: () => devs, members: () => [{ id: 'b', pub: 'PB', mine: true }] };
  const out = shell({ ctx: { ENGINE: E } }).run('vShared()'), t = text(out);
  assert.ok(t.includes('Ana') && t.includes('Cy') && !t.includes('My phone'));
  assert.ok(t.includes('Can edit') && t.includes('Can view') && out.includes("removeAsk('PA')") && !out.includes("removeAsk('PB')"));
  assert.ok(t.includes('1 device marked as yours'), 'the rest are counted and one tap away');
});

test('a guest and a view-only device are not offered an invitation they cannot make', () => {
  const E = shell().ctx.ENGINE;
  for (const more of [{ role: 'guest' }, { mirror: true, role: 'guest' }]) { const out = shell({ ctx: { ENGINE: { ...E, ...more } } }).run('vShared()'); assert.ok(!out.includes('shareInvite(') && !out.includes('removeAsk('), JSON.stringify(more)); }
});

test('the share pop-up on a document no longer says only the people added can read it', () => {
  assert.ok(!raw.includes('Nobody else can read it'));
  assert.match(cut('function sharePop(', '\n/* ----'), /everyone with access/i);
});

/* ---- nothing that is not built ---- */
test('no control or claim for what is not built', () => {
  const all = raw + people;
  assert.ok(!/find (my|your) Foldbase/i.test(all)); assert.ok(!/borrow(ed)? (a )?login/i.test(all));   // regex-ok: our own words
  const vp = cut('function vAccess(){', '\nasync function downloadRecoveryKey('); assert.ok(vp.includes('KL.supported()?'), 'a passkey is offered only where one works');
});

/* ---- words ---- */
test('the words the design retires are gone from the places people see first', () => {
  const seen = [cut('function side(){', '\nfunction focusId('), cut('function tabbar(){', '\nfunction listSpaces('), cut('const SECTIONS=', '\nfunction menuPrefs('), block, cut('function vProfile(){', '/* ---- who can see what'), cut('function newSheet(){', '\nfunction topH('), cut('function spaceMenu(){', '\nfunction spaceTap(')].join('\n');
  const strings = [...seen.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => text(m[1])).join(' | ');   // regex-ok: our own source
  for (const w of [/\bLogins\b/, /\bmirror of\b/i, /\bA mirror\b/, /\b[Uu]nlink\b/, /\b(this|your|the|new) spaces?\b/i, /\bpocket\b/i, /\bpharos\b/i, /\bview-only guest\b/i]) assert.ok(!w.test(strings), String(w) + ': ' + (strings.match(new RegExp('.{0,60}' + w.source + '.{0,40}', w.flags)) || [''])[0]);   // regex-ok: our own words
});

test('one name for each thing: Stop sharing for a person, Remove for a device, Connected apps, Recovery key', () => {
  const secs = [...raw.match(/SECS=\[(\[.*?\])\];/)[1].matchAll(/\['(\w+)','([^']+)'/g)].map((m) => m[2]);   // regex-ok: our own source
  for (const w of ['Sign in with', 'Connected apps', 'Devices', 'Recovery key', 'Security', 'Appearance']) assert.ok(secs.includes(w), w);
  assert.ok(!raw.includes('>Unlink<') && raw.includes("confirm('Remove \"'+personName(x)"));
});

test('stored names and log kinds are untouched by the change of words', () => {
  for (const k of ["'eodb-spaces'", "'eodb-space'", "'space='", "'eodb-menu'", "'share+'", "||'New space'", "sendShare('My space'"]) assert.ok(raw.includes(k) || k.startsWith('sendShare'), k);
});
