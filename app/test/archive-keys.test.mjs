// The desktop window that gets a person's archive.org upload keys (desktop/archive-keys.cjs), with stand-ins for Electron and archive.org.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import { EventEmitter } from 'node:events'; import { createRequire } from 'node:module';
const { archiveKeys, theirs } = createRequire(import.meta.url)('../../desktop/archive-keys.cjs');
function electron({ answers }) {
  const it = { signedIn: false, asked: [], loaded: [], wiped: 0, part: '', win: null };
  const ses = { setPermissionRequestHandler() {}, clearStorageData: async () => { it.wiped++; }, cookies: { get: async () => (it.signedIn ? [{}] : []) }, fetch: async (u) => { it.asked.push(u); return new Response(JSON.stringify(answers.length > 1 ? answers.shift() : answers[0])); } };
  class BrowserWindow extends EventEmitter { constructor(o) { super(); it.win = this; it.o = o; this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: (f) => { it.popup = f; } }); } loadURL(u) { it.loaded.push(u); return Promise.resolve(); } isDestroyed() { return !!this.gone; } destroy() { this.gone = true; this.emit('closed'); } }
  return { it, go: () => archiveKeys({ BrowserWindow, session: { fromPartition: (p) => { it.part = p; return ses; } }, everyMs: 5 }) };
}
const key = { s3accesskey: 'abcdefgh12345678', s3secretkey: 'hgfedcba87654321' }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('nothing is asked before the person has signed in; then the keys come, the window closes and the sign-in is wiped', async () => {
  const e = electron({ answers: [{ success: 1, key }] }), p = e.go(); await wait(30); assert.deepEqual(e.it.asked, []); assert.deepEqual(e.it.loaded, ['https://archive.org/login']); assert.ok(!e.it.part.startsWith('persist:')); assert.ok(e.it.o.webPreferences.sandbox && !e.it.o.webPreferences.preload);
  e.it.signedIn = true; assert.deepEqual(await p, { access: key.s3accesskey, secret: key.s3secretkey }); assert.ok(e.it.win.gone); assert.equal(e.it.wiped, 1);
});
test('an account without keys is taken once to the page that makes them, and goes on from there', async () => {
  const e = electron({ answers: [{ success: 1, key: {} }, { success: 1, key: { s3accesskey: '' } }, { success: 1, key }] }); e.it.signedIn = true; assert.ok((await e.go()).access); assert.deepEqual(e.it.loaded, ['https://archive.org/login', 'https://archive.org/account/s3.php']);
});
test('closing the window is no error, no answer is one, and it stays on archive.org', async () => {
  const a = electron({ answers: [{}] }), p = a.go(); let kept = 0; for (const m of ['will-navigate', 'will-redirect']) a.it.win.webContents.emit(m, { preventDefault: () => kept++ }, 'https://archive.org.evil.example/login'); assert.equal(kept, 2); a.it.win.webContents.emit('will-navigate', { preventDefault: () => assert.fail('held back') }, 'https://archive.org/signup');
  assert.deepEqual(a.it.popup({ url: 'https://evil.example/' }), { action: 'deny' }); assert.equal(a.it.loaded.length, 1); a.it.win.destroy(); assert.deepEqual(await p, { stopped: true });
  const b = electron({ answers: [{}] }), q = b.go(); b.it.win.webContents.emit('did-fail-load', {}, -3, '', '', true); b.it.win.webContents.emit('did-fail-load', {}, -105, '', '', true); assert.match((await q).error, /did not answer/);
  for (const u of ['http://archive.org/', 'https://xarchive.org/', 'javascript:1', 'file:///x']) assert.ok(!theirs(u), u);
});
