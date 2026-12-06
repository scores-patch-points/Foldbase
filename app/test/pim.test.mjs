// The helper device: it pulls mail, events and contacts into the space once each, sends a requested message exactly once even when two helpers run,
// reports a failure without the password in it, and keeps the password out of the space.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { pimPass, saveConfig, configFor, idOf } from '../pim.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const dirs = [], relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const PASS = 'abcd efgh ijkl mnop';
const home = (over = {}) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pim-')); dirs.push(d); saveConfig(d, { mail: { user: 'me@example.org', pass: PASS, from: 'me@example.org', imap: { host: 'imap.example.org', port: 993 }, smtp: { host: 'smtp.example.org', port: 465 } }, dav: { url: 'https://dav.example.org/', user: 'me@example.org', pass: PASS }, ...over }); return d; };
const inbox = [{ uid: 4, messageId: 'a@x', inReplyTo: '', from: 'Ada <ada@x.org>', to: ['me@example.org'], cc: [], subject: 'Hello', date: '2026-12-01T10:00:00.000Z', text: 'Hi there', attachments: [] }];
function fakes({ failSend = false, mail = inbox } = {}) {
  const calls = { sent: [], imap: [], added: [] };
  return { calls, deps: {
    claimWaitMs: 400,
    imapFetch: async (o) => { calls.imap.push(o.sinceUid); return { uidValidity: 7, messages: mail.filter((m) => m.uid > o.sinceUid) }; },
    smtpSend: async (o) => { if (failSend) throw new Error(`login failed for ${o.pass}`); calls.sent.push(o); return { accepted: true, status: '250 ok', messageId: `sent${calls.sent.length}@x` }; },
    dav: () => ({ pull: async () => ({ calendars: [{ href: '/cal/home/', name: 'Home' }], books: [{ href: '/card/main/', name: 'People' }], events: [{ uid: 'e1', title: 'Stand-up', start: '2026-12-15T14:00:00.000Z', end: '', allDay: false, place: '', notes: '', repeats: '', cancelled: false, calendar: 'Home' }], contacts: [{ uid: 'c1', name: 'Ada', emails: ['ada@x.org'], phones: [], org: '', notes: '', book: 'People' }] }),
      addEvent: async (cal, ev) => { calls.added.push(['event', cal, ev.title]); }, addContact: async (b, c) => { calls.added.push(['contact', b, c.name]); } }),
  } };
}
const ops = (s, op) => s.view().filter((e) => e.op === op);

test('1. mail, events and contacts come into the space once, and the next pass adds only what is new', async () => {
  const s = await open(), dir = home(), f = fakes();
  const r1 = await pimPass(s, dir, f.deps); assert.equal(r1.mail, 1); assert.deepEqual(r1.dav, { events: 1, contacts: 1 });
  const again = await pimPass(s, dir, f.deps); assert.equal(again.mail, 0); assert.deepEqual(again.dav, { events: 0, contacts: 0 });
  assert.deepEqual(f.calls.imap, [0, 4], 'the second read asked only for mail after the last one');
  assert.equal(ops(s, 'mail+').length, 1); assert.equal(ops(s, 'mail+')[0].body.text, 'Hi there');
  assert.ok(![...JSON.stringify(s.view())].join('').includes('abcd efgh'), 'the app password is nowhere in the space');
  f.deps.dav = () => ({ pull: async () => ({ calendars: [], books: [], events: [{ uid: 'e1', title: 'Stand-up moved', start: '2026-12-15T15:00:00.000Z', end: '', allDay: false, place: '', notes: '', repeats: '', cancelled: false, calendar: 'Home' }], contacts: [] }) });
  assert.equal((await pimPass(s, dir, f.deps)).dav.events, 1, 'a changed event is a new entry; the old one stays in the log');
});

test('2. a requested message is sent once, and two helpers on one space do not both send it', async () => {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const A = await open({ passphrase: 'pw', iterations: 1000 }); const link = await A.share({ routes: [`relay:${rl.url}`] }); await A.settle();
  const Bs = await open({ join: link, passphrase: 'pw2', iterations: 1000 });
  const phone = await open({ join: link, passphrase: 'pw3', iterations: 1000 });
  phone.append('mail-out+', { id: 'o1', to: ['grace@navy.mil'], cc: [], subj: 'Hi', text: 'hello', re: '' }); await phone.syncOnce(); await A.syncOnce(); await Bs.syncOnce();
  const fa = fakes(), fb = fakes(), da = home(), db = home();
  await Promise.all([pimPass(A, da, fa.deps), pimPass(Bs, db, fb.deps)]); await A.syncOnce(); await Bs.syncOnce(); await pimPass(A, da, fa.deps); await pimPass(Bs, db, fb.deps);
  assert.equal(fa.calls.sent.length + fb.calls.sent.length, 1, 'sent exactly once across both helpers');
  const done = ops(A, 'pim-done+').filter((e) => e.body.of === 'o1'); assert.ok(done.length >= 1 && done.every((e) => e.body.ok));
  assert.deepEqual((fa.calls.sent[0] || fb.calls.sent[0]).to, ['grace@navy.mil']);
});

test('3. a failed send is reported on the request, without the password, and is not retried forever', async () => {
  const s = await open(), dir = home(), f = fakes({ failSend: true });
  s.append('mail-out+', { id: 'o2', to: ['a@x.org'], cc: [], subj: 's', text: 't', re: '' });
  const r = await pimPass(s, dir, f.deps); assert.equal(r.sent.failed, 1);
  const done = ops(s, 'pim-done+')[0].body; assert.equal(done.ok, false); assert.ok(!done.err.includes(PASS) && done.err.includes('…'));
  await pimPass(s, dir, f.deps); assert.equal(ops(s, 'pim-done+').length, 1, 'a request that has an answer is not tried again');
});

test('4. events and contacts the person adds are written to their provider; the settings file is private to its owner', async () => {
  const s = await open(), dir = home(), f = fakes();
  s.append('cal-out+', { id: 'ev1', title: 'Lunch', start: '2026-12-20T12:00:00.000Z', end: '', allDay: false, place: '', notes: '', cal: 'Home' });
  s.append('ct-out+', { id: 'ct1', name: 'Grace', emails: ['g@x.org'], phones: [], book: 'People' });
  await pimPass(s, dir, f.deps); assert.deepEqual(f.calls.added, [['event', '/cal/home/', 'Lunch'], ['contact', '/card/main/', 'Grace']]);
  assert.equal(fs.statSync(path.join(dir, 'pim.json')).mode & 0o077, 0, 'no one else can read the password file');
  assert.equal(configFor('me@icloud.com', 'x').dav.url, 'https://caldav.icloud.com/'); assert.equal(configFor('me@gmail.com', 'x').dav, null, 'Google needs a different sign-in for calendar and contacts');
  assert.match(idOf('m', 'a@x'), /^m[0-9a-f]{14}$/);
});

test('5. an attachment is kept as a file in the space when small enough, listed when not; one to be sent is read from the space', async () => {
  const s = await open(), dir = home(), data = Uint8Array.from([1, 2, 3, 4, 5]);
  const f = fakes({ mail: [{ uid: 1, messageId: 'att@x', inReplyTo: '', from: 'Ada <ada@x.org>', to: ['me@example.org'], cc: [], subject: 'files', date: '2026-12-01T10:00:00.000Z', text: 'see', attachments: [{ name: 'a.bin', type: 'application/octet-stream', size: 5, data }, { name: 'huge.iso', type: 'application/x-iso', size: 99999999 }] }] });
  await pimPass(s, dir, f.deps);
  const att = ops(s, 'mail+')[0].body.att; assert.equal(att[0].name, 'a.bin'); assert.ok(att[0].hash); assert.equal(att[1].hash, undefined);
  assert.deepEqual([...s.blobs.get(att[0].hash).bytes], [1, 2, 3, 4, 5], 'the bytes are in the space, under their hash');
  // sending: the file is read from the space; one that has not arrived yet waits for the next pass
  const h = 'f'.repeat(64); s.append('mail-out+', { id: 'o9', to: ['x@y.org'], cc: [], subj: 's', text: 't', re: '', att: [{ hash: h, name: 'b.bin', type: 'application/octet-stream' }] });
  await pimPass(s, dir, f.deps); assert.equal(f.calls.sent.length, 0, 'not sent without its file'); assert.equal(ops(s, 'pim-done+').length, 0);
  s.blobs.put(h, Uint8Array.from([9, 9]), 'application/octet-stream'); await pimPass(s, dir, f.deps);
  assert.equal(f.calls.sent.length, 1); assert.deepEqual([...f.calls.sent[0].attachments[0].bytes], [9, 9]); assert.equal(f.calls.sent[0].attachments[0].name, 'b.bin');
});

test('6. a rule about a sender archives their mail or files it as a row, once, and says nothing about the words in it', async () => {
  const s = await open(), dir = home();
  s.append('tb+', { id: 't1', ws: 'w1', name: 'Invoices' }); for (const [id, n] of [['fa', 'From'], ['fb', 'Subject']]) s.append('fld+', { tb: 't1', id, n, t: 'text' });
  s.append('rule+', { id: 'r1', from: '@billing.example', do: 'table', table: 't1', fields: { from: 'fa', subject: 'fb' } }); s.append('rule+', { id: 'r2', from: 'noise@x.org', do: 'archive' });
  const mail = [{ uid: 1, messageId: 'i1@x', inReplyTo: '', from: 'Billing <pay@billing.example>', to: [], cc: [], subject: 'Invoice 7', date: '2026-12-01T10:00:00.000Z', text: 'x', attachments: [] }, { uid: 2, messageId: 'n1@x', inReplyTo: '', from: 'noise@x.org', to: [], cc: [], subject: 'Sale!', date: '2026-12-01T10:00:00.000Z', text: 'x', attachments: [] }, { uid: 3, messageId: 'o1@x', inReplyTo: '', from: 'Ada <ada@x.org>', to: [], cc: [], subject: 'Hello', date: '2026-12-01T10:00:00.000Z', text: 'invoice', attachments: [] }];
  const f = fakes({ mail }); await pimPass(s, dir, f.deps); await pimPass(s, dir, f.deps);
  const rows = ops(s, 'rows+').flatMap((e) => e.body.rows); assert.equal(rows.length, 1); assert.deepEqual(rows[0].v, { fa: 'Billing <pay@billing.example>', fb: 'Invoice 7' });
  const arch = ops(s, 'mail-st+'); assert.equal(arch.length, 1); assert.equal(arch[0].body.s, 'archived'); assert.equal(arch[0].body.of, idOf('m', 'n1@x'));
});
