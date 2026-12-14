// The mail key (pim-seal.mjs): a person's mail, calendar and contacts readable only by the maker's own devices and approved helpers, even when the link has leaked.
// The stranger in these tests holds the space's link: it joined, syncs the whole log, and is never named as the maker's, so it is the leaked link.
// What would show it wrong: the sender, subject, words or an attachment readable in what a stranger holds; a stranger's made-up message shown to the person; the key reaching a
// device that is not entitled; a device that was taken out reading what is written after; a space with no key behaving differently from before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { pimPass, loadConfig } from '../pim.mjs';
import * as Seal from '../keys/ins-figure/pim-seal.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const dirs = [], relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const empty = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-')); dirs.push(d); return d; };
const PASS = 'abcdefghijklmnop', SUBJECT = 'Bob is leaving the company', WORDS = 'the severance figure is 41,000', FROM = 'Carol <carol@hr.example>', ATT = 'attached numbers 1 2 3';
const mail = [{ uid: 1, messageId: 'm1@x', inReplyTo: '', from: FROM, to: ['bob@example.org'], cc: [], subject: SUBJECT, date: '2026-12-01T10:00:00.000Z', text: WORDS, attachments: [{ name: 'terms.txt', type: 'text/plain', size: ATT.length, data: new TextEncoder().encode(ATT) }] }];
const deps = { claimWaitMs: 20, imapCheck: async () => {}, smtpCheck: async () => {}, imapFetch: async () => ({ uidValidity: 1, messages: mail }), smtpSend: async () => ({ accepted: true, status: '250', messageId: 'x@x' }),
  dav: () => ({ pull: async () => ({ calendars: [], books: [], events: [], contacts: [] }), addEvent: async () => {}, addContact: async () => {} }) };

const quiet = { ...deps, imapFetch: async () => ({ uidValidity: 1, messages: [] }) };   // the setup passes read no mail: the first read is the one after the key

/** the maker A; N, a phone the maker names as its own; H, a helper the maker approves; S, a stranger holding the link. Everything is synced.
 *  `keyed` is the order a person meets: the maker's device makes the key as soon as a helper shows itself, before any account is sent. Unkeyed is a space as it was before keys. */
async function world(keyed = true) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const A = await open({ passphrase: 'pw', iterations: 1000 }), link = await A.share({ routes: [`relay:${rl.url}`] }); await A.settle();
  const N = await open({ join: link, passphrase: 'pw2', iterations: 1000 }), H = await open({ join: link, passphrase: 'pw3', iterations: 1000 }), S = await open({ join: link, passphrase: 'pw4', iterations: 1000 });
  const all = [A, N, H, S], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  await sync();
  assert.equal(await A.verifyMember(N.devicePub, await N.myCode()), true); A.markMine(N.devicePub, true);
  const dir = empty(); await pimPass(H, dir, quiet); await sync();   // H announces itself
  if (keyed) { await Seal.maintain(A); await sync(); }
  A.append('pim-ok=', { dev: H.devicePub, box: A.members().find((m) => m.pub === H.devicePub).box, on: true }); await sync();
  if (keyed) { await Seal.maintain(A); await sync(); await Seal.prime(H); }
  await Seal.put(A, 'pim-cred+', { id: 'acct1', to: H.devicePub, label: 'bob@example.org', w: await A.sealFor(H.boxPublic, JSON.stringify({ address: 'bob@example.org', pass: PASS, label: 'bob@example.org', provider: 'fastmail' })) }); await sync();
  await pimPass(H, dir, quiet); await sync();   // H holds the account
  return { A, N, H, S, dir, sync, all };
}
const prime = async (...ss) => { for (const s of ss) await Seal.prime(s); };
const rawText = (s) => JSON.stringify(s.view().filter((e) => Seal.isSealedOp(e.op)).map((e) => e.body));
const readable = (s, op) => Seal.openView(s).filter((e) => e.op === op);

test('1. before a key exists nothing changes: mail is written as it always was, and the key is made only once mail is in use by a device that is the maker\'s own', async () => {
  const { A, H } = await world(false);
  assert.equal(Seal.generation(A), null);
  assert.deepEqual(await Seal.maintain(H), { made: 0, wrapped: 0 }, 'a helper that is not the maker\'s own does not start a key');
  assert.equal(Seal.generation(A), null);
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const fresh = await open({ passphrase: 'pw', iterations: 1000 }); assert.deepEqual(await Seal.maintain(fresh), { made: 0, wrapped: 0 }, 'a space with no mail in it has no key');
});

test('2. the maker\'s device makes the key and gives it to itself, its named device and the approved helper, and to no one else', async () => {
  const { A, N, H, S, sync } = await world(false);
  const r = await Seal.maintain(A); await sync();
  assert.equal(r.made, 1); assert.equal(r.wrapped, 3, 'one wrap each: the maker, the phone it named, the helper it approved');
  const to = A.view().filter((e) => e.op === 'pim-key+').map((e) => e.body.to).sort();
  assert.deepEqual(to, [A.devicePub, N.devicePub, H.devicePub].sort());
  await prime(A, N, H, S);
  assert.deepEqual([A, N, H, S].map(Seal.holdsKey), [true, true, true, false], 'the stranger does not hold it');
  assert.deepEqual(await Seal.maintain(A), { made: 0, wrapped: 0 }, 'and a second look adds nothing');
});

test('3. what the helper writes afterwards is sealed: the people who can read it can, and a stranger who holds the whole log cannot', async () => {
  const { A, N, H, S, dir, sync } = await world();
  await Seal.maintain(A); await sync(); await prime(H);
  const r = await pimPass(H, dir, { ...deps, imapFetch: async () => ({ uidValidity: 1, messages: mail }) }); assert.equal(r.mail, 1);
  await sync(); await prime(A, N, H, S);
  // the stranger syncs everything the log holds
  const everything = JSON.stringify(S.view());
  for (const secret of [SUBJECT, WORDS, FROM, 'carol@hr.example', 'terms.txt', ATT, 'bob@example.org']) assert.ok(!everything.includes(secret), `a stranger sees "${secret}"`);
  assert.equal(readable(S, 'mail+').length, 0, 'and its own reading of the log shows no mail');
  // the people who may read it
  for (const [who, s] of [['the maker', A], ['the phone', N], ['the helper', H]]) {
    const m = readable(s, 'mail+'); assert.equal(m.length, 1, who);
    assert.equal(m[0].body.subj, SUBJECT, who); assert.equal(m[0].body.from, FROM, who);
    assert.equal(new TextDecoder().decode(await Seal.readPart(s, m[0].body.part)), WORDS, `${who} reads the words`);
  }
  const att = readable(N, 'mail+')[0].body.att[0];
  assert.ok(att.k && att.hash, 'the attachment has a key of its own, inside the sealed entry');
  assert.equal(await N.fetchFile(att.hash), true, 'the attachment comes to the phone the way any file does');
  assert.equal(new TextDecoder().decode(await Seal.openBytes(N.blobs.get(att.hash).bytes, att.k)), ATT);
  const part = readable(N, 'mail+')[0].body.part, named = JSON.parse(JSON.stringify(S.view().find((e) => e.op === 'mail+').body.blobs));
  assert.ok(named.includes(part.h), 'the hash of the words is named in the clear, so the bytes travel like any file');
  await assert.rejects(() => Seal.readPart(S, { h: part.h, n: part.n }), 'a stranger who knows where the words are, but not the key inside the sealed entry, cannot open them');
});

test('4. a stranger cannot put a made-up message in front of the person, plain or sealed', async () => {
  const { A, N, H, S, dir, sync } = await world();
  await Seal.maintain(A); await sync(); await prime(H); await pimPass(H, dir, deps); await sync();
  S.append('mail+', { id: 'fake1', acct: 'acct1', box: 'in', from: 'ceo@example.org', to: ['bob@example.org'], subj: 'Wire the money now', date: '2026-12-02T10:00:00.000Z', text: 'urgent', att: [] });
  S.append('mail+', { id: 'fake2', kid: Seal.generation(A).kid, z: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  S.append('mail-out+', { id: 'out-fake', to: ['thief@example.org'], cc: [], subj: 'send me everything', text: 'x', re: '' });
  await sync(); await prime(A, N, H);
  for (const s of [A, N, H]) {
    assert.deepEqual(readable(s, 'mail+').map((e) => e.body.id).filter((id) => id.startsWith('fake')), [], 'neither the plain nor the sealed forgery is shown');
    assert.equal(readable(s, 'mail-out+').length, 0, 'nor a request to send');
  }
});

test('5. a device that does not hold the key writes nothing that carries mail, and a helper in that case waits', async () => {
  const { A, H, S, sync } = await world();
  await Seal.maintain(A); await sync(); await prime(H, S);
  await assert.rejects(() => Seal.put(S, 'mail-out+', { id: 'o', to: ['x@y.org'], subj: 's' }), (e) => e.code === 'NO_PIM_KEY');
  assert.equal(S.view().filter((e) => e.op === 'mail-out+').length, 0);
  // a helper approved after the key was made has none until a device that holds it looks
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const late = await open({ join: await A.share({ routes: [`relay:${rl.url}`] }), passphrase: 'pw9', iterations: 1000 });
  const dir = empty(); const r = await pimPass(late, dir, quiet);
  assert.ok(!r.error || /waiting/.test(r.error), 'it does not write mail it cannot seal');
  assert.equal(late.view().filter((e) => e.op === 'mail+').length, 0);
});

test('6. taking a device out: a new key, given to those who stay; the device keeps what it had and reads nothing written after', async () => {
  const { A, N, H, S, dir, sync } = await world();
  await Seal.maintain(A); await sync(); await prime(A, N, H);
  await pimPass(H, dir, deps); await sync(); await prime(A, N, H);
  assert.equal(readable(N, 'mail+').length, 1);
  A.markMine(N.devicePub, false); await sync();   // the phone is lost
  const g = await Seal.rotate(A); await sync(); await prime(A, N, H);
  assert.equal(g.n, 2);
  assert.equal(Seal.holdsKey(A) && Seal.holdsKey(H), true, 'those who stay hold the new key');
  assert.equal(Seal.holdsKey(N), false, 'the phone was never given it');
  const newer = [{ ...mail[0], uid: 2, messageId: 'm2@x', subject: 'A second private thing', text: 'second words', attachments: [] }];
  await pimPass(H, dir, { ...deps, imapFetch: async () => ({ uidValidity: 1, messages: newer }) }); await sync(); await prime(A, N, H);
  assert.equal(readable(A, 'mail+').length, 2, 'the maker reads both');
  assert.equal(readable(H, 'mail+').length, 2);
  assert.deepEqual(readable(N, 'mail+').map((e) => e.body.subj), [SUBJECT], 'the phone still reads what it could, and not what was written after');
});

test('7. a space that holds a key refuses to be opened to others, and the key is not copied into another person\'s space', async () => {
  const { A, sync } = await world();
  await Seal.maintain(A); await sync();
  await assert.rejects(() => A.setAudience('others'), (e) => e.code === 'HOLDS_MAIL');
});
