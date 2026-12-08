// A browser with no IndexedDB (some private windows) gets a store in memory: saving "succeeds" and all of it goes with the page. The page has to say
// so for as long as that is true. The page's own code is run here against a stand-in document, with the real choice of store (autoBackend).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as B from '../vendor/pharos/browser-store.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, `index.html no longer has ${from}`); return page.slice(a, b); };
const source = [
  between('const open=async(opts={})=>{', 'import * as KhoraText'),   // how the app opens a space
  between('async function afterOpen(){', 'const DEFAULT_ROUTES='),   // what follows, the look-without-saving mode, and setting a password
  between('function docStat(', '\nasync function '),
  between('function storebar(){', '(async()=>{await boot()'),
].join('\n');

function browser() {
  const shown = new Map();
  const element = () => ({ id: '', style: {}, textContent: '', innerHTML: '', setAttribute() {}, remove() { shown.delete(this.id); } });
  const document = { getElementById: (id) => shown.get(id) || null, createElement: element, body: { appendChild: (e) => shown.set(e.id, e), classList: { toggle() {} } } };
  const engine = () => ({ role: 'solo', mirror: false, blobs: { all: () => [], put() {} }, close() {}, append() {}, onChange() {}, onStatus() {},
    report: () => ({ backend: 'x', entries: 0, unpersisted: 0, damaged: [], gaps: [], lastError: null, share: null }) });
  const window = {}, nothing = () => {};
  const ctx = vm.createContext({ window, document, B, openSpace: async () => engine(), sessionStorage: { setItem: nothing }, history: {}, location: {}, framed: null, join: undefined, nearby: null, cells: {}, names: [], spaceName: () => 'Work',
    waitBoot: async () => ({ open: (o) => vm.runInContext('open', ctx)(o) }), askPassphrase: async () => ({ passphrase: 'a long enough pass' }), failOpen: () => { throw new Error('open failed'); },
    bootDone: nothing, bootAnim: nothing, closeM: nothing, refreshLog: nothing, render: nothing, stuckChanged: nothing, warmSpeech: nothing, setTimeout: nothing, seedStart: async () => {}, fold: () => ({}), ic: () => '', wcount: () => 2, waiting: (n) => `${n} waiting` });
  vm.runInContext(`let ENGINE=null,D=null,CNT=0,unsentSince=0,savingSince=0;const LOG=[],U={};\n${source}`, ctx);
  const text = () => [...shown.values()].map((e) => `${e.textContent} ${e.innerHTML}`).join(' | ');
  const firstVisit = () => vm.runInContext('(async()=>{ENGINE=await open({unsaved:true});UNSAVED=true;await afterOpen();})()', ctx);
  return { ctx, shown, text, firstVisit, run: (code) => vm.runInContext(code, ctx) };
}
async function withIndexedDB(descriptor, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  if (descriptor) Object.defineProperty(globalThis, 'indexedDB', { configurable: true, ...descriptor }); else delete globalThis.indexedDB;
  try { await fn(); } finally { if (had) Object.defineProperty(globalThis, 'indexedDB', had); else delete globalThis.indexedDB; }
}
const WARNING = /This browser cannot save\.<\/b> Your work will be lost when you close this page\./;

for (const [how, descriptor] of [['missing', null], ['throwing', { get() { throw new Error('SecurityError'); } }]]) {
  test(`with indexedDB ${how}, the warning is there before a password is set and stays after`, () => withIndexedDB(descriptor, async () => {
    assert.equal((await B.autoBackend('x')).kind, 'memory');
    const b = browser();
    await b.firstVisit();
    assert.match(b.text(), WARNING);
    assert.match(b.text(), /Sign in/, 'there is still a way to sign in or link a device');
    assert.doesNotMatch(b.text(), /Nothing is saved yet/, 'it is not offered as something that can be saved');
    assert.equal(await b.run('keepNow()'), true);
    assert.equal(b.run('UNSAVED'), false);
    assert.match(b.text(), WARNING, 'setting a password saves nothing here, so it stays');
    assert.doesNotMatch(b.text(), /Sign in/);
  }));
}

test('with indexedDB missing, nothing else on the page says the work is saved', () => withIndexedDB(null, async () => {
  const b = browser();
  await b.firstVisit(); await b.run('keepNow()');
  assert.match(b.run("U.full='d1';docStat({id:'d1',kind:'doc'},false)"), /^Not saved · 2 words$/);
  assert.equal(b.run("docStat({id:'d1',kind:'sheet'},false)"), 'Not saved');
  b.run("ENGINE.report=()=>({damaged:[],gaps:[],unpersisted:0,share:{pending:3,error:'offline'}});storebar()");
  assert.match(b.shown.get('storebar').textContent, /Not saved here/);
}));

test('a browser that can save gets no such warning', () => withIndexedDB({ value: {} }, async () => {
  const b = browser();
  await b.firstVisit();
  assert.match(b.text(), /Nothing is saved yet/);
  assert.doesNotMatch(b.text(), /cannot save/);
  await b.run('keepNow()');
  assert.equal(b.shown.size, 0, 'once there is a password, nothing is left to say');
  assert.equal(b.run("U.full='d1';docStat({id:'d1',kind:'sheet'},false)"), 'Saved');
}));
