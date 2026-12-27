// The top breadcrumb (index.html crumbSegs/topCrumb) never repeats the space's own name: the sidebar already says that, always on screen (spaceHead's .swname). A lone segment is the
// page's own name, said once; real nesting (a table under its database, a document under its section, a conversation under Chat) still shows both levels. Cut straight from the page and
// run with light stand-ins, the way websearch.test.mjs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, `the page no longer has ${from}`); return page.slice(a, b + to.length); };
const crumbSegsSrc = cut('function crumbSegs(){', '\n return segs;}');

function load({ sel = 'home', data = {}, project = null, src = null, mtab = null } = {}) {
  const U = { sel, project, src, mtab };
  const D = { files: [], ...data };
  const TB = (id) => (D.tb || []).find((t) => t.id === id) || null;
  const DOC = (id) => (D.docs || []).find((d) => d.id === id) || null;
  const PROJ = (id) => (D.projects || []).find((p) => p.id === id) || null;
  const curChat = () => (D.chat || null);
  const ic = () => '';
  const ctx = vm.createContext({ U, D, TB, DOC, PROJ, curChat, ic, console });
  vm.runInContext(`${crumbSegsSrc}\nglobalThis.crumbSegs = crumbSegs;`, ctx);
  // plain host-realm values: a vm context's own Array/Object would otherwise fail deepStrictEqual on identical content (cross-realm, not identical constructors)
  return JSON.parse(JSON.stringify(ctx.crumbSegs()));
}

test('a flat, top-level page is one segment: its own name, nothing ahead of it', () => {
  for (const sel of ['home', 'shared', 'ws', 'docs', 'notes', 'browser', 'videos', 'audio', 'sheets', 'mail', 'calendar', 'contacts', 'profile']) {
    const segs = load({ sel });
    assert.equal(segs.length, 1, sel);
    assert.equal(segs[0].go, null, `${sel}: the one segment is not a link to itself`);
  }
});

test('a page opened from Settings says so, and the way back is a tap', () => {
  for (const [sel, name] of [['storage', 'Storage and resources'], ['auto', 'Automations'], ['sql', 'SQL'], ['log', 'Activity log'], ['cloud', 'My cloud'], ['bin', 'Recycle bin'], ['branches', 'Branches'], ['actions', 'Actions']]) assert.deepEqual(load({ sel }).map((s) => s.label), ['Settings', 'Tools and history', name]);
  assert.deepEqual(load({ sel: 'net' }).map((s) => s.label), ['Settings', 'Devices', 'Connection details']);
});

test('a table is two real levels: its database, then its own name — not the space in front of them', () => {
  const segs = load({ sel: 't1', data: { tb: [{ id: 't1', name: 'Contacts', ws: 'w1' }], ws: [{ id: 'w1', name: 'My database' }] } });
  assert.deepEqual(segs.map((s) => s.label), ['My database', 'Contacts']);
  assert.equal(segs[0].go, "goWs('w1')");
  assert.equal(segs[1].go, null);
});

test('a document is its section, then its own title; a chat is AI Chat, then the conversation', () => {
  assert.deepEqual(load({ sel: 'doc:d1', data: { docs: [{ id: 'd1', title: 'Plan', kind: 'doc' }] } }).map((s) => s.label), ['Documents', 'Plan']);
  assert.deepEqual(load({ sel: 'doc:d2', data: { docs: [{ id: 'd2', title: 'Shopping', kind: 'note' }] } }).map((s) => s.label), ['Notes', 'Shopping']);
  assert.deepEqual(load({ sel: 'chat', data: { chat: { title: 'About the move' } } }).map((s) => s.label), ['AI Chat', 'About the move']);
  assert.deepEqual(load({ sel: 'chat' }).map((s) => s.label), ['AI Chat'], 'no chat open yet: just the one segment');
});

test('nothing in the page still calls the old, misnamed goHome (it went to "All tables", not Home, and nothing needs it once the leading segment is gone)', () => {
  assert.ok(!page.includes('function goHome('), 'goHome should be fully removed, not just unused');
  assert.ok(!page.includes('goHome()'), 'and nothing should still call it');
});

test('the old, second, per-page crumb is gone: every page said its name once (crumbSegs/topCrumb), not twice', () => {
  assert.ok(!page.includes('<div class="crumb">'), 'the duplicate inline crumb div should be fully removed');
});

test('topCrumb: the shallow class still tracks how many real levels there are (now usually true, most pages being one level)', () => {
  assert.match(page, /function topCrumb\(\)\{const segs=crumbSegs\(\),n=segs\.length;/);
  assert.match(page, /n<3\?' shallow':''/);
});

test('Activity log says its name once too, not "Spaces > Activity log" and then "Activity log" again', () => {
  assert.ok(!/<div class="crumb">'\+ic\('hard-drives'\)\+' Spaces '/.test(page), 'the hardcoded duplicate crumb for Activity log should be gone too');
});
