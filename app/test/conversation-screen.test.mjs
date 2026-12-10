// The button that starts a private conversation, and the invitation that accepts one, in the page: run against stand-ins for the engine and for the frames the page opens spaces in. What is attacked: that nothing
// is made for a device that was not checked, that a failure takes back everything it made, that the invitation is read once, that only conversation invitations count, and that the words are plain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as NetUI from '../network-ui.mjs';
import { COPY, JARGON, allWords, peopleHtml, invitesHtml, conversationStartedHtml, badgeHtml } from '../network-ui.mjs';
import { plan } from '../network-plan.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = page.indexOf('/* networks: which network and which device this is'), to = page.indexOf('/* a bridge on this computer: a small program', from), source = page.slice(from, to);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: reading our own rendered markup
const ids = { network: 'ABCD-1234', node: 'WXYZ-5678', networkShort: 'ABCD', nodeShort: 'WXYZ' };
const BOB = { pub: 'b'.repeat(130), id: 'bbbbbbbb', name: 'Bob', self: false, admin: false, verified: true, changed: false };
const MEMBERS = [{ pub: 'a'.repeat(130), id: 'aaaaaaaa', name: 'Alice', self: true, verified: true, changed: false }, BOB,
  { pub: 'c'.repeat(130), id: 'cccccccc', name: 'Carol', self: false, verified: false, changed: false }, { pub: 'd'.repeat(130), id: 'dddddddd', name: 'Dan', self: false, verified: true, changed: true }];

function app({ keepOk = true, members = MEMBERS, routes = ['relay:https://r.example'], frameFails = null, shareFails = false, sealFails = false, invites = [], existing = [] } = {}) {
  const calls = [], store = new Map(), alerts = []; let sheet = '', renders = 0, closed = 0;
  store.set('eodb-spaces', JSON.stringify(['Work', ...existing]));
  const frameEngine = { role: 'founder', beDm: async (n) => { calls.push(['frame.beDm', n]); if (frameFails) throw new Error(frameFails); }, share: async (o) => { calls.push(['frame.share', o.routes]); if (shareFails) throw new Error('no route'); return 'eodb-join:2:DMLINK'; }, append: async (op, b) => { calls.push(['frame.append', op, b]); } };
  const host = {
    openAccountFrame: (name, hash, show) => { calls.push(['openAccountFrame', name, hash, show]); return { contentWindow: { ENGINE: frameEngine, keepNow: async () => { calls.push(['frame.keepNow']); return keepOk; } } }; },
    closeAccountFrame: (name) => calls.push(['closeAccountFrame', name]),
  };
  const engine = {
    shareRoutes: () => routes, sealInvite: async (pub, link, purpose) => { calls.push(['sealInvite', pub, link, purpose]); if (sealFails) throw new Error('not sealed'); return { id: 'x', to: pub }; },
    invitesForMe: async () => invites,
    networkSummary: () => ({ ids, spaceName: 'Work', deviceName: 'amber fox', role: 'node', founder: false, mirror: false, audience: 'me', places: [], nodes: [{ id: 'a', nodeId: ids.node, self: true, role: 'node', name: 'amber fox' }], plan: plan({ places: [], nodes: [{ id: 'a', self: true, role: 'node' }], people: 1, linked: false }), members }),
  };
  const ctx = vm.createContext({ ENGINE: engine, EODB_NETUI: NetUI, esc, ic: () => '', D: {}, U: {}, accountsHost: () => host, switchSpace: (n) => calls.push(['switchSpace', n]), closeM: () => { closed++; },
    listSpaces: () => JSON.parse(store.get('eodb-spaces') || '[]'), currentSpace: () => 'Work', localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    openSheet: (h) => { sheet = h; }, alert: (m) => alerts.push(m), render: () => { renders++; }, setTimeout, setInterval: () => 1, clearInterval: () => {}, Date, JSON });
  ctx.window = ctx; vm.runInContext(source, ctx);
  return { ctx, calls, store, alerts, sheet: () => sheet, renders: () => renders, closed: () => closed, spaces: () => JSON.parse(store.get('eodb-spaces')), dropped: () => JSON.parse(store.get('eodb-drop') || '[]') };
}

test('the button is drawn only for a device that was checked and has not changed since; the check button stays beside it', () => {
  const html = peopleHtml(MEMBERS), start = (html.match(/onclick="startConversation\('(b+|c+|d+)'\)/g) || []);   // regex-ok: finding buttons in our own markup
  assert.equal(start.length, 1, 'one button'); assert.ok(start[0].includes('b'.repeat(20)), 'for Bob, the only device that is checked and has not changed');
  assert.ok(text(html).includes(COPY.conversation.start)); assert.equal((html.match(/onclick="openCheck\(/g) || []).length, 3, 'and every device still has its Check button');   // regex-ok: counting buttons
});

test('the invitations, the sheet after a start, and the badge: plain words, the person named, a way to accept and a way in', () => {
  const inv = invitesHtml([{ id: 'i1', who: 'Alice' }, { id: 'i2', who: '' }]), t = text(inv);
  assert.ok(t.includes('Alice invited you to a private conversation.') && t.includes('Someone invited you to a private conversation.')); assert.equal((inv.match(/onclick="acceptConversation\('i[12]'\)"/g) || []).length, 2);   // regex-ok: counting buttons
  assert.equal(invitesHtml([]), ''); assert.equal(invitesHtml(undefined), '');
  const done = conversationStartedHtml('Bob', 'Private: Bob'); assert.ok(text(done).includes('only you and Bob can open')); assert.match(done, /openConversation\('Private: Bob'\)/);
  const s = { ids, plan: { dot: 'ok' } }; assert.ok(!badgeHtml(s).includes('nb-ask')); assert.ok(badgeHtml({ ...s, pendingInvites: 1 }).includes('nb-ask') && badgeHtml({ ...s, pendingInvites: 1 }).includes(COPY.conversation.badgeTip));
  const words = allWords().join(' ').toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy to lint it
  assert.deepEqual(JARGON.filter((j) => !j.includes(' ') && words.includes(j)), []);
});

test('starting: a device that was not checked makes nothing; a checked one gets a space of its own, made a conversation before it is shared, with the invitation sealed to it and nothing else', async () => {
  const a = app(); await a.ctx.startConversation(MEMBERS[2].pub); await a.ctx.startConversation(MEMBERS[3].pub); await a.ctx.startConversation('f'.repeat(130));
  assert.deepEqual(a.calls, [], 'not checked, changed, and unknown: nothing opened, nothing sealed'); assert.equal(a.alerts.length, 3); assert.ok(a.alerts.every((m) => m === COPY.conversation.notChecked)); assert.deepEqual(a.spaces(), ['Work']);
  await a.ctx.startConversation(BOB.pub);
  assert.deepEqual(a.calls.map((c) => c[0]), ['openAccountFrame', 'frame.keepNow', 'frame.beDm', 'frame.share', 'sealInvite', 'frame.append'], 'in this order: made, made real, made a conversation, shared, sealed');
  const made = a.calls[0][1]; assert.match(made, /^Private [0-9a-f]{4}$/, 'a name that says nothing about either person: a joined space keeps its founder\u2019s name'); assert.deepEqual(a.calls[0], ['openAccountFrame', made, '', false], 'in the background');   // regex-ok: the shape of a name assert.deepEqual(a.calls[2], ['frame.beDm', 1]); assert.deepEqual(a.calls[3], ['frame.share', ['relay:https://r.example']]);
  assert.deepEqual(a.calls[4], ['sealInvite', BOB.pub, 'eodb-join:2:DMLINK', 'dm']); assert.deepEqual(a.spaces(), ['Work', made]); assert.ok(a.sheet().includes(`openConversation('${made}')`)); assert.equal(JSON.stringify(a.calls.at(-1)), JSON.stringify(['frame.append', 'space=', { name: 'Alice & Bob' }]), 'and it is labelled with both names, which both of them can read');
  assert.ok(!JSON.stringify(a.calls.slice(0, 4)).includes('DMLINK') || a.calls[4][2] === 'eodb-join:2:DMLINK', 'the link goes only into the sealed invitation');
});

test('a second conversation whose name is already taken gets a name of its own', async () => {
  const a = app({ existing: ['Private 8'] }); vm.runInContext('Math.random = () => 0.5', a.ctx); await a.ctx.startConversation(BOB.pub);
  assert.deepEqual(a.calls[0], ['openAccountFrame', 'Private 8 2', '', false]); assert.deepEqual(a.spaces(), ['Work', 'Private 8', 'Private 8 2']);
});

test('a failure takes back what was made: the name, the frame, and it says so; nothing is sealed to the device if the space could not be shared', async () => {
  for (const [label, opts] of [['the space could not be made a conversation', { frameFails: 'too late' }], ['it could not be shared', { shareFails: true }], ['the invitation could not be sealed', { sealFails: true }], ['the network has no place to meet', { routes: [] }], ['the new space could not be kept', { keepOk: false }]]) {
    const a = app(opts); await a.ctx.startConversation(BOB.pub);
    const made = a.calls[0][1]; assert.deepEqual(a.spaces(), ['Work'], `${label}: the name is taken back`); assert.deepEqual(a.dropped(), [made], 'and its store is marked to be deleted'); assert.ok(a.calls.some((c) => c[0] === 'closeAccountFrame' && c[1] === made), 'and the frame closed');
    assert.equal(a.alerts.length, 1); assert.ok(a.alerts[0].startsWith(COPY.conversation.failed)); assert.ok(!a.sheet().includes('openConversation'), 'and no screen says it worked');
    if (opts.shareFails || opts.routes || opts.frameFails || opts.keepOk === false) assert.ok(!a.calls.some((c) => c[0] === 'sealInvite'), `${label}: nothing was sealed`);
  }
});

test('invitations: only a conversation invitation not yet taken counts, it names who made it, the badge page redraws once when it changes, and not again', async () => {
  const inv = [{ id: 'i1', purpose: 'dm', link: 'eodb-join:2:LINK1', by: 'guest.bbbbbbbb.0001' }, { id: 'i2', purpose: 'oversight', link: 'eodb-join:2:LINK2', by: 'aaaaaaaa.1' }, { id: 'i3', purpose: 'dm', link: 'eodb-join:2:LINK3', by: 'zzzzzzzz.1' }];
  const a = app({ invites: inv }); a.store.set('eodb-conv-taken', JSON.stringify(['i3']));
  a.ctx.refreshInvites(); await new Promise((r) => setTimeout(r, 20));
  const list = vm.runInContext('NETINV', a.ctx); assert.deepEqual(list.map((x) => [x.id, x.who]), [['i1', 'Bob']], 'one: not the oversight one, not the taken one, and Bob is named from the people list');
  assert.equal(a.renders(), 1); a.ctx.refreshInvites(); await new Promise((r) => setTimeout(r, 20)); assert.equal(a.renders(), 1, 'not redrawn when nothing changed (and not asked again within four seconds)');
  assert.ok(a.ctx.netBadge().includes('nb-ask'), 'the badge says one is waiting');
});

test('accepting: the new space is opened from the invitation under the name its founder gave it (nothing registered ahead of it), shown, the invitation marked taken and not usable twice; an unknown one does nothing', async () => {
  const inv = [{ id: 'i1', purpose: 'dm', link: 'eodb-join:2:LINK1', by: 'guest.bbbbbbbb.0001' }], a = app({ invites: inv });
  a.ctx.waitBoot = async () => ({ spaceOf: () => 'Private 4610', keymodeFor: async (n) => (n === 'Private 4610' ? null : null) }); vm.runInContext('globalThis.waitBoot = waitBoot', a.ctx);
  a.ctx.refreshInvites(); await new Promise((r) => setTimeout(r, 20));
  await a.ctx.acceptConversation('nope'); assert.deepEqual(a.calls, []); await a.ctx.acceptConversation('i1');
  assert.deepEqual(a.calls, [['openAccountFrame', 'Private 4610', '#join=eodb-join:2:LINK1', true]]); assert.deepEqual(a.spaces(), ['Work'], 'the space registers itself when it opens: registering it first would make its own name look taken'); assert.deepEqual(JSON.parse(a.store.get('eodb-conv-taken')), ['i1']);
  assert.equal(vm.runInContext('NETINV', a.ctx).length, 0); await a.ctx.acceptConversation('i1'); assert.equal(a.calls.length, 1, 'not twice');
  a.ctx.openConversation('Private 4610'); assert.deepEqual(a.calls.at(-1), ['switchSpace', 'Private 4610']);
});

test('accepting when this device already has a space of that name: the new one takes a name of its own, the way the page does it when it opens', async () => {
  const inv = [{ id: 'i1', purpose: 'dm', link: 'L', by: 'guest.bbbbbbbb.1' }], a = app({ invites: inv, existing: ['Private 4610'] });
  a.ctx.waitBoot = async () => ({ spaceOf: () => 'Private 4610', keymodeFor: async () => null }); a.ctx.refreshInvites(); await new Promise((r) => setTimeout(r, 20));
  await a.ctx.acceptConversation('i1'); assert.equal(a.calls[0][1], 'Private 4610 (shared)');
});

test('accepting fails cleanly when the page cannot be asked what it has: a message, and the invitation stays', async () => {
  const inv = [{ id: 'i1', purpose: 'dm', link: 'L', by: 'guest.bbbbbbbb.1' }], a = app({ invites: inv }); a.ctx.waitBoot = async () => { throw new Error('not ready'); }; a.ctx.refreshInvites(); await new Promise((r) => setTimeout(r, 20));
  await a.ctx.acceptConversation('i1'); assert.equal(a.alerts.length, 1); assert.ok(a.alerts[0].startsWith(COPY.conversation.acceptFailed)); assert.deepEqual(a.calls, []); assert.equal(vm.runInContext('NETINV', a.ctx).length, 1, 'still there to try again'); assert.equal(a.store.get('eodb-conv-taken'), undefined);
});
