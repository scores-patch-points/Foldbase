// A browser with no IndexedDB (some private windows) gets a store in memory: saving "succeeds" and all of it goes with the page. The page has to say
// so for as long as that is true. The page's own code is run here against a stand-in document, with the real choice of store (autoBackend).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as B from '../vendor/pharos/browser-store.mjs';
import { autoUpdate } from '../versions.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, `index.html no longer has ${from}`); return page.slice(a, b); };
const source = [
  between('const open=async(opts={})=>{', "import('./vendor/khora-text.js')"),   // how the app opens a space
  between('async function afterOpen(){', 'const DEFAULT_ROUTES='),   // what follows, the look-without-saving mode, and setting a password
  between('function docStat(', '\nasync function '),
  between('function storebar(){', '(async()=>{waitBoot()'),
  between('function offerUpdate(', 'const phone='),                   // how a new version is taken
  between('function vSecurity(', '/* ---- passkeys'),
  between('function vPasskey(', 'async function addPasskey'),
].join('\n');

function browser() {
  const shown = new Map();
  const element = () => ({ id: '', style: {}, textContent: '', innerHTML: '', setAttribute() {}, remove() { shown.delete(this.id); } });
  const closed = { classList: { contains: () => false } };   // the app's sheet, not open
  const document = { querySelectorAll: () => [], activeElement: null, getElementById: (id) => shown.get(id) || (id === 'modal' ? closed : null), createElement: element, body: { appendChild: (e) => shown.set(e.id, e), classList: { toggle() {} } } };
  const engine = () => ({ role: 'solo', mirror: false, blobs: { all: () => [], put() {} }, close() {}, append() {}, onChange() {}, onStatus() {},
    report: () => ({ backend: 'x', entries: 0, unpersisted: 0, damaged: [], gaps: [], lastError: null, share: null }) });
  const window = { EODB_PASSKEY: { record: () => null, supported: () => true } }, nothing = () => {};
  const heard = {}; let reloads = 0, updates = null;
  const ctx = vm.createContext({ addEventListener: (name, f) => { heard[name] = f; }, EODB_VERSIONS: { autoUpdate: (options) => { updates = options; } }, PLAYER: null, VIEW: {}, REC: null, asking: false, FRAMED: null, AWAY_MS: 300000, seenAt: () => 0, staysSignedIn: () => false, opened() {},
    coverNode: () => ({}) /* shared traffic, off: carry.test.mjs */, keepingCheck: () => {} /* asking the browser to keep it: keeping.test.mjs */, guard: () => false, canLock: () => true, forageRoutes: () => {}, setInterval: () => 0, atOpen: () => {} /* the place an address names: settings-urls tests */, openingSpace: () => 'Work', sealsAway: () => false, automationsRunHere: () => false, esc: (x) => x,
    window, document, unlocked: nothing, B, openSpace: async () => engine(), sessionStorage: { setItem: nothing }, history: {}, location: { reload: () => { reloads++; } }, framed: null, join: undefined, besideText: undefined, nearby: null, cells: {}, names: [], spaceName: () => 'Work',
    waitBoot: async () => ({ open: (o) => vm.runInContext('open', ctx)(o) }), askPassphrase: async () => ({ passphrase: 'a long enough pass' }), failOpen: () => { throw new Error('open failed'); },
    bootDone: nothing, bootAnim: nothing, closeM: nothing, refreshLog: nothing, render: nothing, nlgdBar: nothing /* the "no lifeguard" strip has nothing to do with saving; features.test.mjs covers the real one */, stuckChanged: nothing, warmSpeech: nothing, setTimeout: nothing, seedStart: async () => {}, fold: () => ({}), ic: () => '', wcount: () => 2, waiting: (n) => `${n} waiting` });
  vm.runInContext(`let ENGINE=null,D=null,CNT=0,unsentSince=0,savingSince=0;const LOG=[],U={};\n${source}`, ctx);
  const text = () => [...shown.values()].map((e) => `${e.textContent} ${e.innerHTML}`).join(' | ');
  const firstVisit = () => vm.runInContext('(async()=>{ENGINE=await open({unsaved:true});UNSAVED=true;await afterOpen();})()', ctx);
  // would the browser be told to ask before this page is closed or reloaded?
  const leaving = () => { let asked = false; heard.beforeunload?.({ preventDefault: () => { asked = true; } }); return asked; };
  const startUpdates = () => { vm.runInContext('startUpdates()', ctx); return updates; };
  return { ctx, shown, text, firstVisit, leaving, startUpdates, reloads: () => reloads, run: (code) => vm.runInContext(code, ctx) };
}
async function withIndexedDB(descriptor, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  if (descriptor) Object.defineProperty(globalThis, 'indexedDB', { configurable: true, ...descriptor }); else delete globalThis.indexedDB;
  try { await fn(); } finally { if (had) Object.defineProperty(globalThis, 'indexedDB', had); else delete globalThis.indexedDB; }
}
const WARNING = /This browser cannot save\.<\/b> Your work will be lost when you close this page\. To keep it, link another device now, or use a window that is not private\./;

/** the real update check, on a tab that is away, when a new version appears */
async function newVersion(options) {
  const had = new Map();
  const put = (name, value) => { had.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
  let sha = 'a', reloaded = false;
  put('addEventListener', () => {}); put('document', { hidden: true, addEventListener() {} }); put('location', { reload: () => { reloaded = true; } }); put('navigator', {});
  put('setInterval', () => 0); put('fetch', async () => ({ ok: true, json: async () => ({ sha }) })); put('caches', { open: async () => ({ match: async () => undefined }) });
  try { const check = autoUpdate(options); await check(); sha = 'b'; await check(); return reloaded; }
  finally { for (const [name, d] of had) if (d) Object.defineProperty(globalThis, name, d); else delete globalThis[name]; }
}

for (const [how, descriptor] of [['missing', null], ['throwing', { get() { throw new Error('SecurityError'); } }]]) {
  test(`with indexedDB ${how}, the warning is there before a password is set and stays after`, () => withIndexedDB(descriptor, async () => {
    assert.equal((await B.autoBackend('x')).kind, 'memory');
    const b = browser();
    await b.firstVisit();
    assert.match(b.text(), WARNING);
    assert.match(b.text(), /Sign in/, 'there is still a way to sign in or link a device');
    assert.doesNotMatch(b.text(), /Nothing here yet/, 'it is not offered as something that can be saved');
    assert.equal(await b.run('keepNow(true)'), true);
    assert.equal(b.run('UNSAVED'), false);
    assert.match(b.text(), WARNING, 'setting a password saves nothing here, so it stays');
    assert.doesNotMatch(b.text(), /Sign in/);
  }));
}

test('with indexedDB missing, nothing else on the page says the work is saved', () => withIndexedDB(null, async () => {
  const b = browser();
  await b.firstVisit(); await b.run('keepNow(true)');
  assert.match(b.run("U.full='d1';docStat({id:'d1',kind:'doc'},false)"), /^Not saved · 2 words$/);
  assert.equal(b.run("docStat({id:'d1',kind:'sheet'},false)"), 'Not saved');
  b.run("ENGINE.report=()=>({damaged:[],gaps:[],unpersisted:0,share:{pending:3,error:'offline'}});storebar()");
  assert.match(b.shown.get('storebar').textContent, /Not saved here/);
}));

test('a browser that can save gets no such warning', () => withIndexedDB({ value: {} }, async () => {
  const b = browser();
  await b.firstVisit();
  assert.equal(b.run('UNSAVED'), true, 'nothing is kept yet');
  assert.equal(b.shown.size, 0, 'and nothing floats over the page to say so: it covered what was being read');
  assert.doesNotMatch(b.text(), /cannot save/);
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(page.includes("if(f.unsaved)return say('Nothing here yet','off');") && page.includes("await askPassphrase('set',null,null,true,ask==='mine')"), 'it is said in the sidebar\'s foot');
  assert.ok(!page.includes("b.id='unsaved'"), 'the floating button is gone');
  await b.run('keepNow(true)');
  assert.equal(b.shown.size, 0, 'once there is a password, nothing is left to say');
  assert.equal(b.run("U.full='d1';docStat({id:'d1',kind:'sheet'},false)"), 'Saved');
}));

test('where nothing can be saved, closing or reloading asks first once there is something to lose, and a lock does not ask', () => withIndexedDB(null, async () => {
  const b = browser();
  await b.firstVisit();
  assert.equal(b.leaving(), false, 'nothing has been kept yet: no question');
  await b.run('keepNow(true)');
  assert.equal(b.leaving(), true);
  b.run('lockNow()');
  assert.equal(b.reloads(), 1);
  assert.equal(b.leaving(), false, 'locking is meant to go through');
}));

test('a device that joined by link is not told to link others, which only the maker can', () => withIndexedDB(null, async () => {
  const b = browser();
  await b.firstVisit(); await b.run('keepNow(true)');
  b.run("ENGINE.role='guest';warnCantSave()");
  assert.match(b.text(), /open your link in a window that is not private/);
  assert.doesNotMatch(b.text(), /link another device/);
}));

test('a new version never reloads such a page by itself: it is offered, and says what updating costs', () => withIndexedDB(null, async () => {
  const b = browser();
  await b.firstVisit(); await b.run('keepNow(true)');
  assert.equal(await newVersion(b.startUpdates()), false, 'a reload would erase everything');
  assert.match(b.shown.get('upbar').textContent, /Updating erases what is on this page/);
}));

test('nothing is offered as protecting a space that will not be there, and the locks say what they cost', () => withIndexedDB(null, async () => {
  const b = browser();
  await b.firstVisit(); await b.run('keepNow(true)');
  assert.match(b.run('setScreenNote()'), /will not be here next time/);
  assert.doesNotMatch(b.run('vPasskey()'), /Add a passkey/);
  assert.match(b.run('vPasskey()'), /nothing here to open next time/);
  assert.equal(b.run("vSecurity()+vSecurity('more')").split('locking also erases this page').length - 1, 2, 'both locks say it, whether on the page or under Advanced');
}));

test('a browser that can save keeps its old behaviour: no question, updates by itself, passkeys offered', () => withIndexedDB({ value: {} }, async () => {
  const b = browser();
  await b.firstVisit(); await b.run('keepNow(true)');
  assert.equal(b.leaving(), false);
  assert.equal(await newVersion(b.startUpdates()), true);
  assert.match(b.run('setScreenNote()'), /^Choose a password\./);
  assert.match(b.run('vPasskey()'), /Add a passkey/);
  assert.doesNotMatch(b.run("vSecurity()+vSecurity('more')"), /erases/);
}));

// Firefox private windows, so every Tor Browser window: IndexedDB works, but all of it goes when the browser closes. It shows by refusing private files.
test('a window that forgets on close says so once there is a space, and asks before closing what is only here', () => withIndexedDB({ value: {} }, async () => {
  const b = browser();
  b.ctx.navigator = { storage: { getDirectory: async () => { const e = new Error('blocked'); e.name = 'SecurityError'; throw e; } } };
  const settle = () => new Promise((r) => setImmediate(r));
  await b.firstVisit(); await settle();
  assert.doesNotMatch(b.text(), /This window forgets/, 'nothing is kept yet');
  await b.run('keepNow(true)'); await settle();
  assert.match(b.text(), /This window forgets\.<\/b> What is here is erased when the browser closes\. To keep it, link another device/);
  assert.equal(b.run("U.full='d1';docStat({id:'d1',kind:'sheet'},false)"), 'Saved for now');
  assert.equal(b.leaving(), true, 'only this window has it');
  assert.equal(await newVersion(b.startUpdates()), false, 'the update is offered rather than reloading into that question');
  b.run('ENGINE.report=()=>({share:{pending:0}})');
  assert.equal(b.leaving(), false, 'another device has all of it');
}));

test('a first write that lands while the starter page is being made is kept too, and the starter page alone saves nothing', async () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), line = html.split('\n').find((l) => l.startsWith('async function appendQ('));
  const asked = [], ctx = vm.createContext({ asked, ENGINE: {}, window: {}, wasRemoved: () => false, UNSAVED: true, SEEDING: true, keepNow: async () => { asked.push(1); return false; } });
  const wrote = (op) => vm.runInContext(`(async()=>{try{return await appendQ('${op}',{id:'x'});}catch(e){return 'went on';}})()`, vm.runInContext(`${line};this`, ctx) && ctx);
  await wrote('ws+'); assert.equal(asked.length, 0, 'the starter page is not a reason to save');
  await wrote('doc+'); assert.equal(asked.length, 1, 'what a person writes is');
});

test('a full disk: leaving is asked about while something is not saved, and not while a save is only on its way', () => withIndexedDB(null, async () => {
  const b = browser(); await b.firstVisit(); b.run('UNSAVED=false;window.EODB_CANT_SAVE=false;window.EODB_TEMPORARY=false'); assert.equal(b.leaving(), false);
  const says = (unpersisted, lastError) => { b.ctx.said = { unpersisted, lastError, share: null }; b.run('ENGINE.report=()=>said'); return b.leaving(); };
  assert.equal(says(1, null), false); assert.equal(says(1, 'QuotaExceededError'), true); assert.equal(says(0, null), false);
}));
