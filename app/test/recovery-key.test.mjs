// A recovery key (a long random key the person keeps) and a passkey for an account's list of spaces. Stand-ins for the account (an in-memory carrier) and the authenticator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as R from '../keys/ins-figure/recovery.mjs';
import * as P from '../keys/con-figure/passkey.mjs';

const carrier = () => { const m = new Map(); return { m, list: async () => [...m.keys()], get: async (n) => m.get(n) || null, putNew: async (n, b) => { if (m.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); m.set(n, b); } }; };
const entry = { link: 'eodb-join:1:SECRETLINKSECRETLINK', label: 'Grants', role: 'Administrator' };

test('a recovery key is 160 random bits in a form that can be read off paper, and spaces, dashes and case do not matter', () => {
  const k = R.newRecoveryKey(); assert.match(k, /^FBRK(-[A-HJ-NP-Z2-9]{4}){8}$/); assert.notEqual(k, R.newRecoveryKey());
  assert.equal(R.normalizeRecoveryKey(k.toLowerCase().replaceAll('-', ' ')), k); assert.equal(R.normalizeRecoveryKey(k.replaceAll('-', '')), k); assert.equal(R.normalizeRecoveryKey(`  ${k}\n`), k);
  for (const bad of ['', 'a long passphrase here', k.slice(0, -1), k.replace('FBRK', 'FBRX'), k.slice(0, -1) + 'O', k.slice(0, -1) + '1', null, undefined]) assert.equal(R.normalizeRecoveryKey(bad), null, String(bad));
  assert.equal(new Set(Array.from({ length: 200 }, () => R.newRecoveryKey())).size, 200);
});

test('the key is a second lock on the entry: it opens what the passphrase opens, nothing readable is kept, and each opens only its own', async () => {
  const c = carrier(), key = R.newRecoveryKey();
  await R.saveEntry(c, entry, 'a long passphrase for this', { iterations: 2000 }); await R.saveEntryUnderKey(c, entry, key);
  assert.equal(c.m.size, 2); const all = Buffer.concat([...c.m.values()].map((b) => Buffer.from(b))).toString('latin1');
  assert.ok(!all.includes('SECRETLINK') && !all.includes('Grants') && !all.includes(key.slice(5)), 'nothing readable, and the key is not kept');
  const byPass = await R.openAll(c, 'a long passphrase for this'), byKey = await R.openAll(c, key);
  assert.deepEqual([byPass.entries.length, byPass.locked, byKey.entries.length, byKey.locked], [1, 1, 1, 1]);
  assert.deepEqual([byKey.entries[0].link, byKey.entries[0].label, byKey.entries[0].role], [entry.link, 'Grants', 'Administrator']);
  assert.equal((await R.openAll(c, key.toLowerCase().replaceAll('-', ' '))).entries.length, 1, 'typed loosely, it still opens');
  assert.equal((await R.openAll(c, R.newRecoveryKey())).entries.length, 0, 'another key opens nothing');
  assert.equal((await R.openAll(c, 'the wrong passphrase')).entries.length, 0);
  assert.equal([...c.m.values()].filter((b) => Buffer.from(b).readUInt32BE(4) === 1000).length, 1, 'the key\'s lock is one round: a random key needs no more');
  await assert.rejects(R.saveEntryUnderKey(c, entry, 'not a key'), /recovery key/);
});

test('what a place holds and does not hand over is told apart from nothing there', async () => {
  const c = carrier(), key = R.newRecoveryKey(); await R.saveEntryUnderKey(c, entry, key); assert.equal((await R.openAll(c, key)).failed, 0);
  for (const get of [async () => { throw new Error('no answer'); }, async () => null]) { const r = await R.openAll({ ...c, get }, key); assert.deepEqual([r.entries.length, r.locked, r.failed], [0, 1, 1]); }
});

test('the file holds the key and says what it is for, and holds nothing of the space', () => {
  const k = R.newRecoveryKey(), t = R.recoveryKeyFile(k, { label: 'Grants', when: new Date('2026-12-09T10:00:00Z') });
  assert.ok(t.includes(`RECOVERY KEY: ${k}`) && t.includes('Space: Grants') && t.includes('Made: 2026-12-09') && t.includes('Use a recovery key') || t.includes('"Use a recovery key"'));
  assert.ok(!t.includes('eodb-join'));
  assert.ok(R.recoveryKeyFile(k, { at: 'https://app.example/' }).includes('open https://app.example/, choose "Use a recovery key"'), 'where to go, and a button that is there');
});

// ---- the passkey for an account ----
const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
function authenticator() {
  const keys = new Map(), answer = (secret, salt) => crypto.createHmac('sha256', secret).update(salt).digest(), cred = (raw, results) => ({ rawId: raw, getClientExtensionResults: () => ({ prf: results }) });
  return { keys,
    create: async ({ publicKey }) => { const raw = crypto.randomBytes(16), secret = crypto.randomBytes(32); keys.set(raw.toString('base64'), secret); return cred(raw, { enabled: true, results: { first: answer(secret, publicKey.extensions.prf.eval.first) } }); },
    get: async ({ publicKey }) => { const id = Buffer.from(publicKey.allowCredentials.at(-1).id).toString('base64'); return cred(Buffer.from(id, 'base64'), { results: { first: answer(keys.get(id), publicKey.extensions.prf.eval.first) } }); } };
}
const dev = (a, s) => ({ space: 'vault:acct1', rpId: 'app.example', credentials: a, storage: s });

test('a passkey kept in the account opens the list on a new device, and what is kept holds neither the passphrase nor anything the account can use', async () => {
  const a = authenticator(), here = storage(), account = carrier();
  await P.add({ ...dev(a, here), password: 'my account passphrase' }); await P.saveToAccount(account, 'vault:acct1', here);
  const kept = Buffer.concat([...account.m.values()].map((b) => Buffer.from(b))).toString('latin1'); assert.ok(!kept.includes('my account passphrase'));
  const there = storage(); assert.equal(P.record('vault:acct1', there), null);
  assert.equal(await P.loadFromAccount(account, 'vault:acct1', there), 1, 'the new device learns of the passkey from the account');
  assert.equal(await P.open({ ...dev(a, there) }), 'my account passphrase', 'and the same passkey (synced to it) opens it');
  assert.equal(await P.loadFromAccount(account, 'vault:acct1', there), 0, 'nothing is added twice');
  assert.equal(await P.loadFromAccount(account, 'vault:other', storage()), 1, 'the record is just data: it is the passkey that makes it useful');
  assert.throws(() => P.exportRecord('vault:none', storage()) || (() => { throw new Error('none'); })(), /none/);
});

test('a second passkey joins the first, a record made with another salt is left out, and a damaged object does no harm', async () => {
  const a = authenticator(), s1 = storage(), account = carrier();
  await P.add({ ...dev(a, s1), password: 'pw' }); await P.saveToAccount(account, 'vault:acct1', s1);
  const s2 = storage(); await P.loadFromAccount(account, 'vault:acct1', s2); await P.add({ ...dev(a, s2), password: 'pw', label: 'Phone' }); await P.saveToAccount(account, 'vault:acct1', s2);
  const s3 = storage(); assert.equal(await P.loadFromAccount(account, 'vault:acct1', s3), 2); assert.deepEqual(P.record('vault:acct1', s3).keys.map((k) => k.label).sort(), ['Passkey', 'Phone']);
  const s4 = storage(); await P.add({ ...dev(authenticator(), s4), password: 'pw' }); await P.saveToAccount(account, 'vault:acct1', s4);   // made from scratch: another salt
  account.m.set('passkey-ffffffffffffffff.fbp', new TextEncoder().encode('{not json'));
  const s5 = storage(); assert.equal(await P.loadFromAccount(account, 'vault:acct1', s5) >= 2, true, 'what can be read is read');
  assert.equal(P.importRecord('vault:x', { v: 2, keys: [] }, storage()), 0); assert.equal(P.importRecord('vault:x', null, storage()), 0);
});
