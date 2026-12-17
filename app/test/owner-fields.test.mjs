// What only the owner's devices may read (owner-fields.mjs), through the real engine and a real relay. The question each test asks is what a guest HOLDS, not what a screen shows: their whole log is searched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { filenSession } from '../filen.mjs';
import { isSealed } from '../owner-fields.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const rounds = async (...ss) => { for (let i = 0; i < 3; i++) for (const s of ss) await s.syncOnce(); };
const relay = async () => { const r = await startRelay(); relays.push(r); return [`relay:${r.url}`]; };
const holds = (s, text) => JSON.stringify(s.raw()).includes(text) || JSON.stringify(s.viewAll()).includes(text);

const SESSION = { apiKey: 'filen-api-key-for-tests', masterKeys: ['filen-master-key-for-tests'], email: 'owner@example.test' };
const form = (extra = {}) => ({ id: 'f1', tb: 't1', json: JSON.stringify({ server: 'https://inbox.example.test', title: 'Sign up', key: { pub: { x: 'public-part' }, priv: { d: 'form-private-key-for-tests' } }, ...extra }) });
const inbox = () => ({ id: 'i1', json: JSON.stringify({ server: 'https://inbox.example.test', id: 'i1', secret: 'inbox-collect-secret-for-tests', pub: 'public-part', priv: 'inbox-private-key-for-tests', addresses: {} }) });
const SECRETS = ['filen-api-key-for-tests', 'filen-master-key-for-tests', 'form-private-key-for-tests', 'inbox-collect-secret-for-tests', 'inbox-private-key-for-tests'];

test('a view-only guest and an edit guest hold none of it', async () => {
  const routes = await relay(), O = await open();
  const view = await O.mirrorLink({ routes });
  await O.appendSealed('filen=', { json: JSON.stringify(SESSION) });
  await O.appendSealed('form+', form());
  await O.appendSealed('inbox+', inbox());
  await O.settle(); await O.syncOnce();
  const V = await open({ join: view }), E = await open({ join: await O.share({ routes }) }); await rounds(O, V, E);
  for (const [who, s] of [['view-only', V], ['edit', E]]) {
    assert.ok(s.viewAll().some((e) => e.op === 'form+'), `${who}: the form itself arrived`);
    for (const secret of SECRETS) assert.ok(!holds(s, secret), `${who} holds ${secret}`);
    assert.equal(filenSession(s.view()), null, who);
    const conf = JSON.parse(s.viewAll().find((e) => e.op === 'form+').body.json);
    assert.ok(isSealed(conf.key.priv), `${who} is handed the seal`);
    assert.equal(conf.title, 'Sign up', `${who} reads the rest of the form`);
  }
});

test('the owner reads all of it, at once and after opening again', async () => {
  const backend = B.memoryBackend(), blobBackend = B.memoryBackend(), O = await open({ backend, blobBackend });
  const e = await O.appendSealed('filen=', { json: JSON.stringify(SESSION) });
  assert.deepEqual(JSON.parse(e.body.json), SESSION);
  await O.appendSealed('form+', form()); await O.appendSealed('inbox+', inbox());
  const check = (s) => {
    assert.deepEqual(filenSession(s.view()), SESSION);
    assert.equal(JSON.parse(s.viewAll().find((x) => x.op === 'form+').body.json).key.priv.d, 'form-private-key-for-tests');
    const acct = JSON.parse(s.viewAll().find((x) => x.op === 'inbox+').body.json);
    assert.equal(acct.secret, 'inbox-collect-secret-for-tests'); assert.equal(acct.priv, 'inbox-private-key-for-tests');
  };
  await O.settle();
  check(O);
  for (const secret of SECRETS) assert.ok(!JSON.stringify(O.raw()).includes(secret), `the owner's own log has ${secret} in the clear`);
  await O.settle(); O.close();
  check(await open({ backend, blobBackend }));
});

test('there is no way to write one in the clear', async () => {
  const O = await open();
  for (const [op, body] of [['filen=', { json: JSON.stringify(SESSION) }], ['form+', form()], ['form=', form()], ['inbox+', inbox()], ['inbox=', inbox()]]) {
    assert.throws(() => O.append(op, body), (x) => x.code === 'SECRET_IN_THE_CLEAR', op);
  }
  assert.ok(!holds(O, 'for-tests'));
  O.append('filen=', { json: '' });   // disconnecting says nothing secret
  O.append('form+', { id: 'f2', tb: 't1', json: JSON.stringify({ title: 'no key yet' }) });
});

test('somebody with an edit link can change the form without reading its key, and the owner still has the key', async () => {
  const routes = await relay(), O = await open();
  const link = await O.share({ routes });
  await O.appendSealed('form+', form()); await O.settle(); await O.syncOnce();
  const E = await open({ join: link }); await rounds(O, E);
  const conf = JSON.parse(E.viewAll().find((e) => e.op === 'form+').body.json);
  await E.appendSealed('form=', { id: 'f1', tb: 't1', json: JSON.stringify({ ...conf, title: 'Sign up today' }) });
  await E.settle(); await rounds(E, O);
  const after_ = JSON.parse(O.viewAll().find((e) => e.op === 'form=').body.json);
  assert.equal(after_.title, 'Sign up today'); assert.equal(after_.key.priv.d, 'form-private-key-for-tests');
});

test('a seal copied into another field or another address opens as nothing', async () => {
  const routes = await relay(), O = await open();
  const link = await O.share({ routes });
  await O.appendSealed('filen=', { json: JSON.stringify(SESSION) });
  await O.appendSealed('inbox+', inbox()); await O.settle(); await O.syncOnce();
  const E = await open({ join: link }); await rounds(O, E);
  const filenSeal = E.viewAll().find((e) => e.op === 'filen=').body.json;
  const acct = JSON.parse(E.viewAll().find((e) => e.op === 'inbox+').body.json);
  // the sign-in, dressed as a form's key; and the inbox's secret, pointed at somebody else's server
  E.append('form+', { id: 'f9', tb: 't1', json: JSON.stringify({ key: { priv: filenSeal } }) });
  E.append('inbox=', { id: 'i1', json: JSON.stringify({ ...acct, server: 'https://elsewhere.example.test' }) });
  await E.settle(); await rounds(E, O);
  const f = JSON.parse(O.viewAll().find((e) => e.op === 'form+' && e.body.id === 'f9').body.json);
  assert.ok(isSealed(f.key.priv), 'still a seal on the owner device');
  const moved = JSON.parse(O.viewAll().find((e) => e.op === 'inbox=').body.json);
  assert.ok(isSealed(moved.secret) && isSealed(moved.priv), 'nothing to send to that server');
});

test('a device marked as the owner\'s reads it', async () => {
  const routes = await relay(), O = await open();
  const link = await O.share({ routes });
  const P = await open({ join: link }); await rounds(O, P);
  assert.equal(await O.verifyMember(P.devicePub, await P.myCode()), true); O.markMine(P.devicePub);
  await O.settle(); await rounds(O, P);
  await O.appendSealed('form+', form()); await O.settle(); await rounds(O, P);
  assert.equal(JSON.parse(P.viewAll().find((e) => e.op === 'form+').body.json).key.priv.d, 'form-private-key-for-tests');
});

test('a Filen sign-in written before this, readable by everyone, is not used again', async () => {
  const O = await open();
  O.weaveRaw({ cell: 'DEF·Figure', kind: 'filen-set', addr: 'filen:space', body: { json: JSON.stringify(SESSION) } });
  assert.equal(filenSession(O.view()), null);
});
