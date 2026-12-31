// Who decides what a public form says (forms.mjs). Every member of a space can write every kind of entry, a form's definition included, so what is published, and what answers are opened and filed with,
// is the definition one of the owner's devices wrote. Run on real spaces, a real relay and a real inbox server, through the two ways a form is published: the app's Form screen (forms-ui.js) and the
// programs' door (connect/data.mjs).
// What would show it wrong: a member's words, look or key on the owner's published page, however the owner publishes next; an answer filed by a member's mapping; and, the other way, the owner or a
// device marked as theirs failing to change their own form.
import * as SITE from '../site-publish.mjs'; import * as GATE from '../live-gate.mjs';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { serve as serveInbox } from '../inbox/server.mjs';
import * as I from '../inbox/client.mjs';
import * as F from '../forms.mjs';
import * as M from '../forms-matrix.mjs';
import * as Data from '../connect/data.mjs';
import { collectSpace } from '../collector.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const open = async (extra = {}) => {
  const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra });
  closers.push(() => s.close());
  return s;
};

const EVIL = 'Type your bank password';
/** the owner's device with a table, a form published from it on a real inbox server, and a relay other devices can join through */
async function household() {
  const relay = await startRelay({ port: 0 });
  closers.push(() => relay.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-forms-owner-'));
  const inbox = await serveInbox({ datadir: dir, operatorToken: 'operator' });
  closers.push(async () => { await inbox.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const server = `http://127.0.0.1:${inbox.port}`;
  const owner = await open({ passphrase: 'pw', iterations: 1000 });
  owner.append('ws+', { id: 'w1', name: 'My database' });
  owner.append('tb+', { id: 't1', ws: 'w1', name: 'Volunteers' });
  owner.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  owner.append('fld+', { tb: 't1', id: 'f2', n: 'Private notes', t: 'text' });
  await owner.settle();
  const link = await owner.share({ routes: [`relay:${relay.url}`] });
  await owner.settle();
  const made = await Data.publishForm(owner, { table: 'Volunteers', title: 'Sign up to help', fields: ['Name'] }, { server, token: 'operator' });
  await owner.settle();
  const all = [owner];
  const sync = async () => { for (let r = 0; r < 2; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  const join = async () => { const s = await open({ join: link, passphrase: `pw${all.length + 1}`, iterations: 1000 }); all.push(s); await sync(); return s; };
  const served = async () => (await fetch(`${server}/f/${made.form}`)).text();
  return { owner, sync, join, server, id: made.form, served };
}

/** the form's definition as the newest entry about it has it, whoever wrote that */
const newest = (s, id) => JSON.parse(s.view().findLast((e) => (e.op === 'form+' || e.op === 'form=') && e.body.id === id).body.json);
/** a member writing over the form with a client of their own */
async function meddle(s, id, change = (conf) => { conf.def.title = EVIL; conf.def.completedHtml = `<p>${EVIL}</p>`; conf.look.css = `/* ${EVIL} */`; }) {
  const conf = newest(s, id);
  change(conf);
  return s.appendSealed('form=', { id, tb: 't1', json: JSON.stringify(conf) });
}

/** the Form screen on one device: forms-ui.js as the page loads it, with this device's engine behind it and no real screen */
function screenOn(s) {
  const parts = new Map(), handlers = {};
  const part = (sel) => { if (!parts.has(sel)) parts.set(sel, { innerHTML: '', textContent: '', value: '', srcdoc: '', scrollTop: 0, dataset: {}, select() {} }); return parts.get(sel); };
  let root = null;
  const element = () => ({ id: '', innerHTML: '', dataset: {}, style: {}, textContent: '', addEventListener: (type, f) => { handlers[type] = f; }, querySelector: part, querySelectorAll: () => [], remove() { root = null; }, setAttribute() {} });
  const document = {
    hidden: false, head: { appendChild() {} }, body: { appendChild: (el) => { root = el; } }, createElement: element,
    getElementById: (id) => (id === 'formui' ? root : null),
    querySelector: (sel) => (root && sel.startsWith('#formui ') ? part(sel.slice(8)) : null),
  };
  const table = () => ({ id: 't1', ws: 'w1', name: 'Volunteers', f: [{ id: 'f1', n: 'Name', t: 'text' }, { id: 'f2', n: 'Private notes', t: 'text' }, { id: 'f3', n: 'Submitted', t: 'datetime' }], r: [] });
  const lib = { 'survey.core.min.js': '/*core*/', 'survey-js-ui.min.js': '/*ui*/', 'survey-core.min.css': '/*css*/', 'kem.min.js': '/*kem*/' };
  let n = 0;
  const ctx = vm.createContext({
    STUB_F: F, STUB_M: M, STUB_I: I, STUB_G: {}, STUB_W: {}, STUB_SITE: SITE, STUB_GATE: GATE, liveRun: (run) => run(async (texts) => texts.map(() => [])), ENGINE: s, document, URL, Blob, TextEncoder, TextDecoder, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    U: {}, D: {}, DEFAULT_ROUTES: [], esc: (x) => String(x), ic: () => '', render() {}, confirm: () => true, uid: (p) => `${p}_${++n}`,
    TB: table,
    appendQ: async (op, body) => (s.holdsOwnerFields(op) ? s.appendSealed(op, body) : s.append(op, body)),
    fold() { const forms = []; for (const e of s.view()) { if (e.op === 'form+') forms.push({ id: e.body.id, tb: e.body.tb, json: e.body.json, eid: e.id }); else if (e.op === 'form=') { const x = forms.find((f) => f.id === e.body.id); if (x) x.json = e.body.json; } } return { forms }; },
    localStorage: { getItem: () => null, setItem() {} },
    location: { hostname: '127.0.0.1', href: 'http://127.0.0.1/' },
    EODB_ALWAYS_ON: { registered: () => true, reachable: () => true },
    fetch: async (url, init) => (String(url).startsWith('./vendor/forms/') ? { ok: true, text: async () => lib[String(url).split('/').at(-1)] } : fetch(url, init)),
  });
  ctx.window = ctx;
  const src = fs.readFileSync(path.join(here, '..', 'forms-ui.js'), 'utf8');
  const stubbed = src.replace("import('./forms.mjs'), import('./forms-matrix.mjs'), import('./inbox/client.mjs'), import('./forms-google.mjs'), import('./gmail-read.mjs'), import('./mini/links.mjs')", 'STUB_F, STUB_M, STUB_I, STUB_G, STUB_W, STUB_G').replace("import('./site-publish.mjs')", 'Promise.resolve(STUB_SITE)').replace("import('./live-gate.mjs')", 'Promise.resolve(STUB_GATE)');
  assert.notEqual(stubbed, src, 'forms-ui.js no longer loads its modules the way this test hands them over');
  vm.runInContext(stubbed, ctx);
  const press = async (dataset) => { const b = { dataset, disabled: false, closest: () => null }; await handlers.click({ target: { closest: (sel) => (sel === 'button' ? b : null) } }); };
  return {
    open: async () => { await ctx.openForm('t1'); },
    tab: async (name) => press({ tab: name }),
    press: async (what) => press({ do: what }),
    panel: () => part('.fu-panel').innerHTML,
    status: () => part('.fu-status').textContent,
  };
}

/* ---- the bug ---- */

test('a member\'s edit is not what the owner\'s next "Update the form" puts up', async () => {
  const { owner, sync, join, id, served } = await household();
  assert.ok((await served()).includes('Sign up to help'));
  const guest = await join();
  await meddle(guest, id);
  await sync();
  assert.ok(owner.view().some((e) => e.op === 'form=' && e.writer.startsWith('guest.') && e.ok), 'the member\'s edit arrived, signed and counted as an entry');
  const screen = screenOn(owner);
  await screen.open();
  await screen.tab('publish');
  await screen.press('publish');
  assert.equal(screen.status(), 'Published.');
  const page = await served();
  assert.ok(!page.includes(EVIL), 'none of the member\'s words or styles are on the page');
  assert.ok(page.includes('Sign up to help'));
});

test('nor what a program publishing for the owner puts up', async () => {
  const { owner, sync, join, id, served } = await household();
  const guest = await join();
  await meddle(guest, id);
  await sync();
  await Data.publishForm(owner, { table: 'Volunteers' });
  const page = await served();
  assert.ok(!page.includes(EVIL) && page.includes('Sign up to help'));
  const listed = (await Data.listForms(owner)).forms.find((f) => f.form === id);
  assert.equal(listed.title, 'Sign up to help');
});

test('answers stay sealed to the owner\'s key, whatever key a member writes into the form', async () => {
  const { owner, sync, join, id, served } = await household();
  const mine = newest(owner, id).key.pub, theirs = await F.newInboxKey(), guest = await join();
  await meddle(guest, id, (conf) => { conf.key = theirs; });
  await sync();
  await Data.publishForm(owner, { table: 'Volunteers' });
  const page = await served();
  assert.ok(page.includes(mine) && !page.includes(theirs.pub));
  const screen = screenOn(owner);
  await screen.open();
  await screen.tab('publish');
  await screen.press('publish');
  const after = await served();
  assert.ok(after.includes(mine) && !after.includes(theirs.pub));
});

test('a member\'s device does not publish: not from the Form screen, not through a program', async () => {
  const { sync, join, id, served } = await household();
  const was = await served(), guest = await join();
  await meddle(guest, id);
  await sync();
  await assert.rejects(Data.publishForm(guest, { table: 'Volunteers' }), /the device that made this space/);
  const screen = screenOn(guest);
  await screen.open();
  await screen.tab('publish');
  assert.ok(!screen.panel().includes('data-do="publish"'), 'there is no button for it');
  assert.ok(screen.panel().includes('the device that made this Foldbase, or one marked there as yours'));
  await screen.press('publish');
  assert.equal(await served(), was);
});

test('a member undoing the owner\'s last change does not put the older wording back', async () => {
  const { owner, sync, join, served } = await household();
  await Data.publishForm(owner, { table: 'Volunteers', title: 'Sign up to help on Saturday' });
  const last = owner.view().findLast((e) => e.op === 'form=');
  const guest = await join();
  guest.append('retract', { of: last.id, why: 'undo' });
  await sync();
  await Data.publishForm(owner, { table: 'Volunteers' });
  assert.ok((await served()).includes('Sign up to help on Saturday'));
});

test('a second form a member starts for the same table does not take the owner\'s place', async () => {
  const { owner, sync, join, id, served } = await household();
  const guest = await join();
  const conf = newest(guest, id);
  conf.def.title = EVIL;
  await guest.appendSealed('form+', { id: 'ee'.repeat(16), tb: 't1', json: JSON.stringify(conf) });
  await sync();
  const out = await Data.publishForm(owner, { table: 'Volunteers' });
  assert.equal(out.form, id);
  assert.ok(!(await served()).includes(EVIL));
  const screen = screenOn(owner);
  await screen.open();
  await screen.tab('publish');
  assert.ok(screen.panel().includes(id), 'the Form screen opens the owner\'s form, at the owner\'s link');
});

test('an answer is opened with the owner\'s key and filed by the owner\'s mapping', async () => {
  const { owner, sync, join, server, id } = await household();
  const conf = newest(owner, id), guest = await join();
  await meddle(guest, id, (c) => { c.key = null; c.def.pages = [{ name: 'page1', elements: [{ type: 'text', name: 'q' }] }]; c.map = { q: 'f2' }; });
  await sync();
  const sealed = await F.sealWith(conf.key.pub, id, { sid: F.randomHex(12), at: Date.now(), answers: { f1: 'Ada', q: 'into the notes' } });
  assert.equal((await fetch(`${server}/in/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/x-foldbase-sealed' }, body: sealed })).status, 201);
  const got = await collectSpace(owner);
  assert.deepEqual([got.added, got.unreadable], [1, 0]);
  const row = owner.view().find((e) => e.op === 'row+' && e.body.tb === 't1');
  assert.equal(row.body.v.f1, 'Ada');
  assert.equal(row.body.v.f2, undefined);
});

/* ---- what must keep working ---- */

test('the owner changes their own form and publishes it, from the screen and through a program', async () => {
  const { owner, served } = await household();
  await Data.publishForm(owner, { table: 'Volunteers', title: 'Sign up to cook' });
  assert.ok((await served()).includes('Sign up to cook'));
  const screen = screenOn(owner);
  await screen.open();
  await screen.tab('publish');
  assert.ok(screen.panel().includes('data-do="publish"'));
  await screen.press('publish');
  assert.equal(screen.status(), 'Published.');
  assert.ok((await served()).includes('Sign up to cook'));
});

test('a device marked as the owner\'s changes the form and publishes it', async () => {
  const { owner, sync, join, served } = await household();
  const phone = await join();
  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  await sync();
  await I.shareOwnerKeys(owner);   // what the owner's app does by itself: the phone is given the owner's key for the inbox
  await sync();
  await Data.publishForm(phone, { table: 'Volunteers', title: 'Sign up to drive' });
  assert.ok((await served()).includes('Sign up to drive'));
  await sync();
  await Data.publishForm(owner, { table: 'Volunteers' });
  assert.ok((await served()).includes('Sign up to drive'), 'and the owner\'s computer goes on from there');
});

test('a member\'s wording is offered to the owner, who can take it and publish it as their own; their key and server are not taken with it', async () => {
  const { owner, sync, join, id, server, served } = await household();
  const mine = newest(owner, id).key.pub, theirs = await F.newInboxKey(), guest = await join();
  await meddle(guest, id, (conf) => { conf.def.title = 'Sign up to help in the garden'; conf.key = theirs; conf.server = 'https://elsewhere.example'; conf.automation = 'cloud'; });
  await sync();
  const screen = screenOn(owner);
  await screen.open();
  await screen.tab('publish');
  assert.ok(screen.panel().includes('data-do="theirs"'), 'the owner is told there are changes of somebody else\'s');
  await screen.press('theirs');
  await screen.tab('publish');
  await screen.press('publish');
  assert.equal(screen.status(), 'Published.');
  const page = await served();
  assert.ok(page.includes('Sign up to help in the garden'));
  assert.ok(page.includes(mine) && !page.includes(theirs.pub));
  await owner.settle();
  const kept = F.formFor(owner.view(), 't1', owner.owner()).conf;
  assert.deepEqual([kept.server, kept.automation], [server, undefined]);
});

test('moving the owner\'s server to their own domain carries the owner\'s form over, not a member\'s edit of it', async () => {
  const { owner, sync, join, server, id } = await household();
  const guest = await join();
  await meddle(guest, id);
  await sync();
  const next = server.replace('127.0.0.1', 'localhost');
  const ctx = vm.createContext({
    STUB_I: I, STUB_F: F, ENGINE: owner, URL, TextEncoder, atob, btoa, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, fetch,
    U: {}, render() {}, esc: (x) => String(x), ic: () => '', addEventListener() {}, location: { hash: '', hostname: '127.0.0.1', pathname: '/', search: '' }, history: { replaceState() {} }, URLSearchParams,
    localStorage: { getItem: () => null, setItem() {} },
    EODB_ALWAYS_ON: { registered: () => true, reachable: () => true },
    document: { getElementById: (x) => (x === 'clouddomain' ? { value: next } : null), querySelectorAll: () => [] },
    appendQ: async (op, body) => (owner.holdsOwnerFields(op) ? owner.appendSealed(op, body) : owner.append(op, body)),
    fold() { const forms = []; for (const e of owner.view()) { if (e.op === 'form+') forms.push({ id: e.body.id, tb: e.body.tb, json: e.body.json, eid: e.id }); else if (e.op === 'form=') { const x = forms.find((f) => f.id === e.body.id); if (x) x.json = e.body.json; } } return { forms }; },
  });
  ctx.window = ctx; ctx.D = ctx.fold();
  const src = fs.readFileSync(path.join(here, '..', 'cloud-ui.js'), 'utf8');
  const stubbed = src.replace("import('./inbox/client.mjs')", 'STUB_I').split("import('./forms.mjs')").join('STUB_F');
  assert.notEqual(stubbed, src);
  vm.runInContext(stubbed, ctx);
  await ctx.cloudDomain();
  const moved = F.formFor(owner.view(), 't1', owner.owner());
  assert.equal(moved.conf.server, next);
  assert.equal(moved.conf.def.title, 'Sign up to help');
  assert.ok(!owner.view().some((e) => e.op === 'form=' && !e.writer.startsWith('guest.') && e.body.json.includes(EVIL)), 'the owner\'s device signed none of the member\'s words');
});
