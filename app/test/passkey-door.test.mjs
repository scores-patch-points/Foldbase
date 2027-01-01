// A passkey for the desktop app, used in the person's browser (passkey-door.mjs, desktop/passkey-door.cjs). The browser is a function that does what passkey.html does, over a real loopback port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as Door from '../passkey-door.mjs';
import * as K from '../keys/ins-pattern/keylogin.mjs';
import * as P from '../keys/con-figure/passkey.mjs';
const { createPasskeyDoor, CHANNEL } = createRequire(import.meta.url)('../../desktop/passkey-door.cjs');

const hex = (b) => Buffer.from(b).toString('hex'), SECRET = crypto.randomBytes(32), ID = crypto.randomBytes(16);
const prf = (salt) => hex(crypto.createHmac('sha256', SECRET).update(Buffer.from(salt, 'hex')).digest());
/** the browser: opens the page's address, answers as the page would. `change` lets a test meddle */
function rig({ said = (a) => ({ id: hex(ID), prf: prf(a.salt) }), change = async (to) => fetch(to), wait = 3000 } = {}) {
  const seen = []; let figures = null, stop = null;
  const door = createPasskeyDoor({ wait, openExternal: async (url) => { const a = Door.readAsk(new URL(url).hash); seen.push({ url, a, there: await Door.figuresOf(a.box, a.state) }); setTimeout(async () => { const v = said(a); if (v) change(Door.backTo(a, await Door.sealAnswer(a, v)), a).catch(() => {}); }, 5); } });
  const credentials = Door.doorCredentials({ host: door, show: (f, cancel) => { figures = f; stop = cancel; return () => {}; } });
  return { seen, o: { credentials, rpId: Door.RP }, figures: () => figures, stop: () => stop() };
}
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

test('the same passkey gives the same secret made or used, both screens show the same figures, and the address carries nothing secret', async () => {
  const r = rig(), a = await K.passkeyCreate(r.o); const first = r.figures(), b = await K.passkeyGet(r.o);
  assert.deepEqual([...a], [...b]); assert.equal(r.seen[0].there, first); assert.match(first, /^\d{4}$/); assert.equal(r.seen[1].there, r.figures());
  for (const s of r.seen) { assert.ok(s.url.startsWith('https://foldbase.org/passkey.html#')); assert.ok(!s.url.includes(hex(a))); }
  assert.notEqual(r.seen[0].a.box, r.seen[1].a.box, 'a new key for each ask');
});
test('a locked Foldbase opens with it', async () => {
  const r = rig(), storage = store(); await P.add({ space: 'home', password: 'nine patient otters', storage, ...r.o });
  assert.equal(await P.open({ space: 'home', storage, ...r.o }), 'nine patient otters'); assert.deepEqual(r.seen.at(-1).a.ids, [hex(ID)]);
});
test('the answer goes to this computer and nowhere else', () => {
  const a = { op: 'get', state: 'a'.repeat(32), box: 'xw1.' + 'b'.repeat(2432), salt: 'cc', ids: [], not: [], port: 4000 };
  assert.equal(new URL(Door.backTo(Door.readAsk(Door.askText(a)), 'x')).origin, 'http://127.0.0.1:4000');
  for (const port of ['4000@evil.example', '80', '4000/x', '', '99999']) assert.equal(Door.readAsk(Door.askText({ ...a, port })), null, port);
  for (const bad of [{ op: 'steal' }, { state: '' }, { box: 'xw1.00' }, { salt: 'zz' }, { ids: ['../x'] }]) assert.equal(Door.readAsk(Door.askText({ ...a, ...bad })), null, JSON.stringify(bad));
  assert.deepEqual(Door.readAsk(Door.askText({ ...a, largeBlob: { read: true } })).largeBlob, { read: true });
  assert.deepEqual(Door.readAsk(Door.askText({ ...a, largeBlob: { write: 'cc' } })).largeBlob, { write: 'cc' });
  assert.equal(Door.readAsk(Door.askText({ ...a, largeBlob: { write: 'zz' } })), null);
});
test('an answer sealed for another ask, or with another mark, opens nothing', async () => {
  let old = null; const r = rig({ change: async (to) => { const u = new URL(to); if (!old) { old = u.searchParams.get('sealed'); return fetch(to); } u.searchParams.set('sealed', old); return fetch(u); } });
  await K.passkeyGet(r.o); await assert.rejects(K.passkeyGet(r.o), /not made for this ask/);
  const said = []; const q = rig({ wait: 400, change: async (to) => { const u = new URL(to); u.searchParams.set('state', '0'.repeat(32)); said.push((await fetch(u)).status); } });
  await assert.rejects(K.passkeyGet(q.o), { name: 'NotAllowedError' }); assert.deepEqual(said, [404]);
});
test('stopped here, stopped in the browser, never answered, or no secret given: said as such', async () => {
  const quiet = rig({ said: () => null, wait: 200 }); await assert.rejects(K.passkeyGet(quiet.o), { name: 'NotAllowedError' });
  const here = rig({ said: () => null }), going = K.passkeyGet(here.o); going.catch(() => {}); while (!here.seen.length) await new Promise((ok) => setTimeout(ok, 10)); here.stop(); await assert.rejects(going, { name: 'NotAllowedError' });
  await assert.rejects(K.passkeyGet(rig({ said: () => ({ no: 'You stopped it in the browser.' }) }).o), { name: 'NotAllowedError' });
  await assert.rejects(K.passkeyGet(rig({ said: () => ({ id: hex(ID), prf: '' }) }).o), { code: 'NO_PRF' });
});
test('only the app\'s own page may ask', async () => {
  let handle; const opened = [], win = { webContents: {} }; createPasskeyDoor({ openExternal: async (u) => { opened.push(u); } }).register({ handle: (c, f) => { assert.equal(c, CHANNEL); handle = f; } }, { from: () => win, own: (u) => u === 'mine' });
  assert.equal(await handle({ sender: win.webContents, senderFrame: { url: 'other' } }, 'ask', {}), null); assert.equal(await handle({ sender: {}, senderFrame: { url: 'mine' } }, 'ask', {}), null); assert.deepEqual(opened, []);
  assert.ok((await handle({ sender: win.webContents, senderFrame: { url: 'mine' } }, 'ask', { op: 'steal' })).error); assert.deepEqual(opened, []);
});
test('a passkey without PRF signs in on the device through the door, and one carrying a blob signs in anywhere', async () => {
  let id = '', blob = '';
  const said = (a) => {
    if (a.op === 'create') { id = hex(crypto.randomBytes(16)); return { id, prf: '', prfEnabled: false, largeBlobSupported: true }; }
    if (a.largeBlob?.write) { blob = a.largeBlob.write; return { id, prf: '', prfEnabled: false, written: true }; }
    if (a.largeBlob?.read && blob) return { id, prf: '', prfEnabled: false, blob };
    return { id, prf: '', prfEnabled: false };
  };
  const r = rig({ said }); const s1 = store(), s2 = store();
  const secret = await K.passkeyCreate({ ...r.o, storage: s1 });
  assert.deepEqual([...await K.passkeyGet({ ...r.o, storage: s1 })], [...secret]);
  assert.deepEqual([...await K.passkeyGet({ ...r.o, storage: s2 })], [...secret], 'the blob travels with the passkey');
});
test('a copy with the door has passkeys, a page at a bare address without it has none', () => {
  const g = { location: { hostname: '127.0.0.1' }, isSecureContext: true, PublicKeyCredential: class {}, navigator: { credentials: {} } };
  assert.equal(K.supported(g), false); assert.equal(K.supported({ ...g, foldbaseHost: { passkey: {} } }), true);
});
