// Sign in with Google and the app password for the same Gmail are one account, and reach the same one Foldbase: each writes a note and the other has it. A device signed in
// at Google logs in to the same mailbox with a token (XOAUTH2); the desktop app does that in its own process and hands its page locked bytes only. Stand-ins for the mailbox
// (mail-standins.mjs) and for Google's sign-in (google-standin.mjs): nothing here reaches Google.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { folderOf, gmailCarrier, newGmailId } from '../gmail-store.mjs';
import { googleShelf, saveWay, waysIn } from '../google-login.mjs';
import { accountWay } from '../google-one.mjs';
import { keyHandoff, runKey } from '../google-key.mjs';
import { startStandin, consent } from './google-standin.mjs';
import * as S from './mail-standins.mjs';

const require = createRequire(import.meta.url), { createGmail } = require('../../desktop/gmail-signin.cjs');
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const ADDRESS = 'me@example.org', PASS = 'abcdefghijklmnop';
const google = await startStandin(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-oauth-')), servers = [], opened = [];
after(async () => { for (const s of opened) s.close(); for (const s of servers) s.close(); google.close(); fs.rmSync(dir, { recursive: true, force: true }); delete globalThis.EODB_GOOGLE_HOST; delete globalThis.EODB_GOOGLE_TOKEN; });

const issued = new Set();   // tokens a browser's sign-in holds
const mail = S.gmailImap({ tokens: { has: (t) => issued.has(t) || google.state.access.has(t) } });
const port = await new Promise((r) => mail.server.listen(0, '127.0.0.1', () => { servers.push(mail.server); r(mail.server.address().port); })), dial = mail.dial(port);
const byPass = { address: ADDRESS, pass: PASS }, rootOf = (w) => parseJoin(w.link).root;
const device = (signIn) => {
  const stores = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, adapters = { gmail: (uri) => gmailCarrier({ auth: () => signIn, dial, fresh: 0, folder: folderOf(uri.slice('gmail:'.length)) }) };
  return async (o = {}) => { const s = await openSpace({ name: 'home', ...stores, cells, autosync: false, adapters, ...o }); opened.push(s); return s; };
};
const titles = (E) => E.view().filter((e) => e.op === 'doc+').map((e) => e.body.title).sort();
const shelf = (signIn) => googleShelf(signIn, { dial });
const sync = async (...all) => { for (let i = 0; i < 2; i++) for (const E of all) await E.syncOnce(); };

async function together(signIn, note) {
  mail.boxes.clear(); mail.boxes.set('INBOX', []); mail.boxes.set(mail.TRASH, []);
  // the app-password device makes the account's Foldbase
  const a = await device(byPass)(), id = newGmailId();
  await a.setGoogle({ id, ...byPass }); a.append('ws+', { id: 'w1', name: 'db' }); a.append('doc+', { id: 'd101', ws: 'w1', title: 'from the app password', kind: 'note' }); await a.settle(); await a.syncOnce();
  await saveWay(shelf(byPass), { link: await a.ownLink({ refreshable: true }), label: 'My Foldbase', place: id });
  // the other signs in at Google, finds that same one, and opens it
  const way = accountWay((await waysIn(shelf(signIn), { sameAs: (l) => l })).open, rootOf);
  assert.equal(way.place, id, 'the account holds one, and it is this one');
  const b = await device(signIn)({ join: way.link, google: { ...signIn, id: way.place } });
  await sync(b);
  assert.deepEqual(titles(b), ['from the app password']);
  assert.equal(b.rootPub, a.rootPub); assert.deepEqual(b.google(), { id, address: ADDRESS, oauth: true }, 'no password and no token kept with the space');
  b.append('doc+', { id: 'd102', ws: 'w1', title: note, kind: 'note' }); await b.settle(); await sync(b, a, b);
  assert.deepEqual(titles(a), ['from the app password', note].sort(), 'and the other way');
}

test('a browser signed in at Google and an app-password device see each other\'s note', async () => {
  issued.add('browser-token'); globalThis.EODB_GOOGLE_TOKEN = () => 'browser-token';
  await together({ address: ADDRESS, oauth: true }, 'from the browser');
  issued.clear(); const gone = shelf({ address: ADDRESS, oauth: true });
  await assert.rejects(gone.list(), /did not accept|Sign in/, 'a token Google no longer honours reads nothing');
  globalThis.EODB_GOOGLE_TOKEN = () => ''; await assert.rejects(shelf({ address: ADDRESS, oauth: true }).list(), /Sign in to Google/);
});

test('the desktop app signed in at Google and an app-password device see each other\'s note, and the page is given no token', async () => {
  const sealer = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`x${s}`), decryptString: (b) => String(b).slice(1) };
  const G = createGmail({ safeStorage: sealer, fs, path, dir, openExternal: async (url) => { await fetch(await consent(url, 'allow')); }, standin: google.url, callbackPort: 0, imapDial: dial });
  await G.answer('setup', { clientId: '1234-desk.apps.googleusercontent.com', clientSecret: 'GOCSPX-not-real' });
  assert.match((await G.answer('box', { op: 'page', folder: 'Foldbase (locked)', address: ADDRESS })).error, /Sign in/, 'not before the sign-in');
  const signed = await G.answer('signinfull', {});
  assert.equal(signed.address, ADDRESS);
  for (const no of ['INBOX', 'Foldbase (locked)/../INBOX', 'Foldbase (locked)/x']) assert.match((await G.answer('box', { op: 'page', folder: no, address: ADDRESS })).error, /not a folder/, no);
  assert.match((await G.answer('box', { op: 'page', folder: 'Foldbase (locked)', address: 'other@example.org' })).error, /Sign in/, 'another account\'s is not answered');
  const answers = [];
  globalThis.EODB_GOOGLE_HOST = async (ask) => { const r = await G.answer('box', structuredClone(ask)); answers.push(r); if (r.error) throw Object.assign(new Error(r.error), { code: r.code }); return r.value; };
  delete globalThis.EODB_GOOGLE_TOKEN;
  await together({ address: ADDRESS, oauth: true }, 'from the desktop');
  delete globalThis.EODB_GOOGLE_HOST;
  // the desktop app files its key there, and the app-password device is offered it
  assert.deepEqual(await G.answer('key', { do: 'publish', address: ADDRESS, oauth: true, fresh: true }), { filed: true });
  let kept = null; const phone = keyHandoff({ held: async () => kept, keep: async (k) => { kept = k; }, drop: async () => {} });
  assert.deepEqual(await runKey(phone, { do: 'mail', ...byPass }, shelf), { found: true, app: 'Google app 1234' }); assert.equal(kept, null);
  await runKey(phone, { do: 'accept' }, shelf); assert.equal(kept.clientSecret, 'GOCSPX-not-real');
  assert.ok(answers.length > 3); for (const t of google.state.access.keys()) assert.ok(!JSON.stringify(answers).includes(t));
});
