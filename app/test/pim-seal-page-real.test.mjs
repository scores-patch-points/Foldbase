// The page's mail view (people.js PIM()) over a real engine and the real mail key: a device that holds the key sees the mail, a device that holds the whole log but not the key sees none.
// This is the page's own path (LOG = ENGINE.view(), PIM_SEAL.openView), which pim-seal.test.mjs does not take and pim-seal-page.test.mjs stands in for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { pimPass } from '../pim.mjs';
import * as Seal from '../keys/ins-figure/pim-seal.mjs';
import * as Trust from '../pim-trust.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const source = fs.readFileSync(path.join(here, '..', 'people.js'), 'utf8');
const dirs = [], relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const SUBJECT = 'Bob is leaving the company';
const mail = [{ uid: 1, messageId: 'm1@x', inReplyTo: '', from: 'Carol <carol@hr.example>', to: ['bob@example.org'], cc: [], subject: SUBJECT, date: '2026-12-01T10:00:00.000Z', text: 'the severance figure is 41,000', attachments: [] }];
const deps = { claimWaitMs: 20, imapCheck: async () => {}, smtpCheck: async () => {}, imapFetch: async () => ({ uidValidity: 1, messages: mail }), smtpSend: async () => ({ accepted: true, status: '250', messageId: 'x@x' }),
  dav: () => ({ pull: async () => ({ calendars: [], books: [], events: [], contacts: [] }), addEvent: async () => {}, addContact: async () => {} }) };

/** the page of one device, over its real engine */
function page(ENGINE) {
  const window = { addEventListener() {}, PIM_SEAL: Seal, PIM_TRUST: Trust }; window.parent = window;
  const ctx = vm.createContext({ console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, addEventListener() {}, removeEventListener() {}, window, PIM_SEAL: Seal, PIM_TRUST: Trust, LOG: [], D: {}, U: {}, location: {}, navigator: {},
    document: { getElementById: () => null }, ENGINE, appendQ: async () => ({}), refreshLog() {}, fold: () => ({}), render() {}, bottomSheet() {}, esc: (x) => String(x), ic: () => '', say() {}, closeM() {}, snack() {}, uid: () => 'x', focusId() {} });
  vm.runInContext(source, ctx);
  return { pim: () => { ctx.LOG.length = 0; ctx.LOG.push(...ENGINE.view()); return vm.runInContext('PIM()', ctx); } };
}

test('the page shows the mail to a device that holds the key, and none to one that holds only the log', async () => {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const A = await open({ passphrase: 'pw', iterations: 1000 }), link = await A.share({ routes: [`relay:${rl.url}`] }); await A.settle();
  const N = await open({ join: link, passphrase: 'pw2', iterations: 1000 }), H = await open({ join: link, passphrase: 'pw3', iterations: 1000 }), S = await open({ join: link, passphrase: 'pw4', iterations: 1000 });
  const all = [A, N, H, S], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  await sync();
  assert.equal(await A.verifyMember(N.devicePub, await N.myCode()), true); A.markMine(N.devicePub, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-')); dirs.push(dir);
  const quiet = { ...deps, imapFetch: async () => ({ uidValidity: 1, messages: [] }) };
  await pimPass(H, dir, quiet); await sync(); await Seal.maintain(A); await sync();
  A.append('pim-ok=', { dev: H.devicePub, box: A.members().find((m) => m.pub === H.devicePub).box, on: true }); await sync(); await Seal.maintain(A); await sync(); await Seal.prime(H);
  await Seal.put(A, 'pim-cred+', { id: 'acct1', to: H.devicePub, label: 'bob@example.org', w: await A.sealFor(H.boxPublic, JSON.stringify({ address: 'bob@example.org', pass: 'abcdefghijklmnop', label: 'bob@example.org', provider: 'fastmail' })) }); await sync();
  await pimPass(H, dir, quiet); await sync();
  assert.equal((await pimPass(H, dir, deps)).mail, 1); await sync();
  await Seal.prime(A); await Seal.prime(N); await Seal.prime(S);
  for (const [who, ENGINE] of [['the maker', A], ['its marked phone', N]]) {
    const P = page(ENGINE).pim();
    assert.equal(P.mail.length, 1, who); assert.equal(P.mail[0].subj, SUBJECT, who); assert.equal(P.threads.length, 1, who);
  }
  const stranger = page(S).pim();
  assert.equal(stranger.mail.length, 0, 'a stranger who holds the whole log sees no mail in the page');
  assert.equal(stranger.threads.length, 0);
  assert.equal(stranger.accts.size, 0, 'nor any account');
});
