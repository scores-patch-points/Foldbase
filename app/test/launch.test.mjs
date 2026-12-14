// Opening the app puts no screen in the way unless the person has asked for a lock. The page's own boot() and keepNow() are run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as Stay from '../keys/sig-figure/stay.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, `index.html no longer has ${from}`); return page.slice(a, b); };
const source = `${between('function staysSignedIn(', 'async function afterOpen(){')}\n${between('function keepNow(', 'const DEFAULT_ROUTES=')}\n${between('function lockNow(', '\n')}`;

test('the kept password comes back only for the space it was kept for, and not after forgetting', async () => {
  const backend = B.memoryBackend();
  assert.equal(await Stay.take(backend, 'Work'), null);
  await Stay.keep(backend, 'Work', 'correct horse battery');
  assert.equal(await Stay.take(backend, 'Work'), 'correct horse battery');
  assert.equal(await Stay.take(backend, 'Other'), null);
  assert.ok(!Buffer.from((await backend.getMeta('stay')).ct).toString().includes('horse'), 'not kept as it is');
  await Stay.forget(backend);
  assert.equal(await Stay.take(backend, 'Work'), null);
});

// a device with one space; `mode` is how it was made ('new' for a first visit), `password` opens it
function device({ mode = 'passphrase', password = 'right', guards = {}, answers = ['right'] } = {}) {
  const backend = B.memoryBackend(), local = new Map(), asked = [], opened = [], waited = [];
  const ctx = vm.createContext({
    window: { EODB_STAY: { keep: (s, p) => { const done = Stay.keep(backend, s, p); waited.push(done); return done; }, take: (s) => Stay.take(backend, s), forget: () => Stay.forget(backend) } },
    localStorage: { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: (k) => local.delete(k) },
    guard: (k) => !!guards[k], sealsAway: () => false, openingSpace: () => 'Work', location: { reload() {} }, document: { getElementById: () => null },
    askPassphrase: async (kind) => { asked.push(kind); return kind === 'set' ? { passphrase: password } : { passphrase: answers.shift() }; },
    bootAnim() {}, closeM() {}, render() {}, refreshLog() {}, fold: () => ({}), failOpen: () => { throw new Error('open failed'); }, afterOpen: async () => { ctx.U.sel = 'home'; },
    currentSpace: () => 'Work', U: { sel: 'files' }, LOG: [],
  });
  const open = async (o = {}) => {
    opened.push(o);
    if (mode === 'passphrase' && o.passphrase !== password) { ctx.window.__ENGINE_ERROR = new Error('wrong passphrase'); return null; }
    return { blobs: { all: () => [], put() {} }, close() {}, append() {} };
  };
  ctx.waitBoot = async () => ({ keymodeFor: async () => (mode === 'new' ? undefined : mode), open });
  vm.runInContext(`let ENGINE=null,LOCKING=false,UNSAVED=false,SAVING=null,WAITING=[];\n${source}`, ctx);
  const launch = async () => { asked.length = 0; opened.length = 0; await vm.runInContext('ENGINE=null;boot()', ctx); await Promise.all(waited); return asked.slice(); };
  return { ctx, launch, asked, opened, run: (code) => vm.runInContext(code, ctx), backend };
}

test('a password is asked for once on a device, then the app opens straight in', async () => {
  const d = device();
  assert.deepEqual(await d.launch(), ['unlock']);
  assert.deepEqual(await d.launch(), []);
  assert.equal(d.opened.length, 1);
});

test('a space with no password, and a first visit, open with no screen', async () => {
  assert.deepEqual(await device({ mode: 'device' }).launch(), []);
  assert.deepEqual(await device({ mode: 'new' }).launch(), []);
});

for (const lock of ['lock', 'askpw']) {
  test(`with the "${lock}" switch on it asks every time and keeps nothing`, async () => {
    const d = device({ guards: { [lock]: true }, answers: ['right', 'right'] });
    assert.deepEqual(await d.launch(), ['unlock']);
    assert.equal(await Stay.take(d.backend, 'Work'), null);
    assert.deepEqual(await d.launch(), ['unlock']);
  });
}

test('locking asks the next time, and only that time', async () => {
  const d = device({ answers: ['right', 'right'] });
  await d.launch();
  d.run("window.__SPACE='Work';lockNow()");
  assert.deepEqual(await d.launch(), ['unlock']);
  assert.deepEqual(await d.launch(), []);
});

test('a kept password that no longer opens the space falls back to asking', async () => {
  const d = device();
  await Stay.keep(d.backend, 'Work', 'an old one');
  assert.deepEqual(await d.launch(), ['unlock']);
  assert.equal(await Stay.take(d.backend, 'Work'), 'right');
});

test('saving for the first time shows no screen and leaves the person where they were; asking to sign in shows it', async () => {
  const d = device({ mode: 'new' });
  d.run('UNSAVED=true;ENGINE={blobs:{all:()=>[]},close(){}}');
  assert.equal(await d.run('keepNow()'), true);
  assert.deepEqual(d.asked, []);
  assert.equal(d.ctx.U.sel, 'files');
  d.run('UNSAVED=true;SAVING=null');
  await d.run('keepNow(true)');
  assert.deepEqual(d.asked, ['set']);
});
