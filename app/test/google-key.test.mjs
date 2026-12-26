// google-key.mjs: a person's own Google app key reaching their other devices, by a code and by their own mailbox, and every way of planting somebody else's. The relay
// is the real one (relay.mjs) on this computer, the mailbox is the stand-in (mail-standins.mjs). Nothing here reaches Google.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PREFIX, keyHandoff, mailKey, runKey } from '../google-key.mjs';
import { googleShelf, saveWay, waysIn } from '../google-login.mjs';
import { offerCode } from '../keys/ins-figure/link.mjs';
import { saveEntry, wrapLink } from '../keys/ins-figure/recovery.mjs';
import { startRelay } from '../relay.mjs';
import * as S from './mail-standins.mjs';

const MINE = { clientId: '111-mine.apps.googleusercontent.com', clientSecret: 'GOCSPX-mine-not-real' };
const THEIRS = { clientId: '666-theirs.apps.googleusercontent.com', clientSecret: 'GOCSPX-theirs-not-real' };
const ME = { address: 'me@gmail.com', pass: 'abcd efgh ijkl mnop' };
const relay = await startRelay({}), URLBASE = relay.url || `http://127.0.0.1:${(relay.server || relay).address().port}`;
const servers = []; after(() => { if (relay.close) relay.close(); else relay.server.close(); for (const s of servers) s.close(); });

const device = (key = null, more = {}) => {
  const d = { key, kept: 0 };
  d.h = keyHandoff({ held: async () => d.key, keep: async (k) => { d.key = k; d.kept++; }, drop: async () => { d.key = null; }, relay: URLBASE, ...more });
  return d;
};
const mailbox = async () => {
  const g = S.gmailImap(), port = await new Promise((r) => g.server.listen(0, '127.0.0.1', () => r(g.server.address().port))); servers.push(g.server);
  const shelf = (signIn = ME) => googleShelf(signIn, { dial: g.dial(port) });
  return { g, shelf, car: shelf() };
};
const link = 'https://foldbase.org/#join=eodb-join:3:AAAA';

test('a code carries the key to another device, which keeps it only on a yes; the code and the relay show nothing', async () => {
  const bodies = [], real = globalThis.fetch;
  globalThis.fetch = (u, o) => { if (o && o.method === 'PUT') bodies.push(Buffer.from(o.body).toString('latin1')); return real(u, o); };
  let given;
  try { given = await device(MINE).h.give(); } finally { globalThis.fetch = real; }
  assert.equal(given.app, 'Google app 111');
  assert.ok(given.code.startsWith(PREFIX) && !given.code.includes('http') && !given.code.includes('#'), 'not an address: nothing opens by itself');
  for (const shown of [given.code, ...bodies, URLBASE]) assert.ok(!shown.includes(MINE.clientSecret) && !shown.includes('111-mine'), 'sealed');
  assert.equal(bodies.length, 1);
  const to = device(), got = await to.h.take(`  ${given.code}\n`);
  assert.deepEqual(got, { app: 'Google app 111' }); assert.equal(to.key, null, 'shown, not kept');
  await to.h.accept(); assert.deepEqual(to.key, MINE);
  await assert.rejects(device().h.take(given.code), /already used or is more than ten minutes old/);
});

test('planted: a join link, an invitation, an address or a stranger\'s drop never becomes a key', async () => {
  const to = device(MINE);
  for (const text of [link, 'https://foldbase.org/#p=AAAAAAAAAAAAAAAAAAAAAA', 'eodb-join:3:AAAA', JSON.stringify(THEIRS), '']) await assert.rejects(to.h.take(text), /not a key code/, text);
  // an ordinary invitation left on the relay, its code dressed as a key code
  await assert.rejects(to.h.take(PREFIX + await offerCode(link, URLBASE)), /does not carry a Google app key/);
  await assert.rejects(to.h.take(PREFIX + await offerCode(JSON.stringify({ ...THEIRS }), URLBASE)), /does not carry/, 'no kind');
  await assert.rejects(to.h.take(PREFIX + await offerCode(JSON.stringify({ v: 1, kind: 'foldbase-google-app', ...THEIRS, exp: Date.now() - 3600000 }), URLBASE)), /too old/);
  await assert.rejects(to.h.accept(), /Nothing is waiting/);
  assert.deepEqual(to.key, MINE); assert.equal(to.kept, 0);
});

test('planted: a real code from somebody else is named, says what it would replace, and a no keeps the old one', async () => {
  const to = device(MINE), got = await to.h.take((await device(THEIRS).h.give()).code);
  assert.deepEqual(got, { app: 'Google app 666', was: 'Google app 111' }); assert.deepEqual(to.key, MINE, 'never replaced silently');
  to.h.refuse(); await assert.rejects(to.h.accept(), /Nothing is waiting/); assert.deepEqual(to.key, MINE);
  const again = await to.h.take((await device({ ...MINE, clientSecret: 'another' }).h.give()).code);
  assert.deepEqual(again, { app: 'Google app 111', newSecret: true });
});

test('the mailbox: a device signed in with the app password is offered the key, and keeps it on a yes', async () => {
  const { car, shelf, g } = await mailbox(), from = device(MINE), to = device();
  assert.deepEqual(await from.h.toMail(car, { fresh: true }), { filed: true });
  assert.ok(!g.plain().includes(MINE.clientSecret), 'locked, not in the clear');
  assert.deepEqual(await to.h.fromMail(shelf()), { found: true, app: 'Google app 111' }); assert.equal(to.key, null, 'not without a yes');
  await to.h.accept(); assert.deepEqual(to.key, MINE);
  assert.equal((await to.h.fromMail(shelf())).same, true); assert.equal((await to.h.toMail(shelf())).filed, false);
  assert.deepEqual((await waysIn(shelf())).open, [], 'a key is never taken for a way into a Foldbase');
});

test('planted: a message sent to the mailbox, even one filtered into the folder, is never believed', async () => {
  const { g, car, shelf } = await mailbox();
  // the very bytes a real one has, but delivered
  const forger = await mailbox(); await device(THEIRS).h.toMail(forger.car, { fresh: true });
  const raw = forger.g.messages[0].raw;
  await car.list(); g.file('Foldbase (locked)', `Received: from evil.example by mx.google.com\r\n${raw}`); g.file('Foldbase (locked)', `Delivered-To: me@gmail.com\r\n${raw}`);
  const to = device();
  assert.deepEqual(await to.h.fromMail(shelf()), { found: false }); assert.equal(to.key, null);
  g.file('INBOX', raw); assert.deepEqual(await to.h.fromMail(shelf()), { found: false }, 'nor one outside the folder');
  g.file('Foldbase (locked)', raw); assert.equal((await to.h.fromMail(shelf())).found, true, 'the control: filed by a signed-in device, it is read');
});

test('planted: nothing else in the folder is a key: a way in, a shared entry, another password\'s lock', async () => {
  const { car } = await mailbox();
  await saveWay(car, { link, label: 'Shared with me', place: '00000000000000aa' });
  await saveEntry(car, { link: JSON.stringify(THEIRS), label: 'x' }, 'foldbase-google/1', { iterations: 1000 });
  await car.putNew('googlekey-00000000000000ff.fbk', await wrapLink(JSON.stringify({ v: 1, kind: 'foldbase-google-app', ...THEIRS, saved: '2999-01-01' }), 'somebody else', { iterations: 1000 }));
  assert.equal(await mailKey(car), null);
});

test('a different key in the mailbox is asked about, and only a key just set up takes its place', async () => {
  const { shelf } = await mailbox(), a = device(MINE), b = device(THEIRS);
  await a.h.toMail(shelf(), { fresh: true });
  assert.equal((await b.h.toMail(shelf())).filed, false, 'not over another by itself');
  assert.deepEqual(await b.h.fromMail(shelf()), { found: true, app: 'Google app 111', was: 'Google app 666' }); assert.deepEqual(b.key, THEIRS);
  assert.equal((await b.h.toMail(shelf(), { fresh: true })).filed, true); assert.equal((await mailKey(shelf())).clientId, THEIRS.clientId);
  assert.equal((await shelf().list()).filter((n) => n.startsWith('googlekey-')).length, 1, 'one, the newest');
});

test('removing the key takes it out of the mailbox too, and no other device files it again by itself', async () => {
  const { shelf, g } = await mailbox(), a = device(MINE), b = device(MINE);
  await a.h.toMail(shelf(), { fresh: true });
  assert.deepEqual(await a.h.remove(shelf()), {}); assert.equal(a.key, null);
  assert.equal((await mailKey(shelf())).clientSecret, undefined); assert.ok(!g.messages.some((m) => m.raw.includes(MINE.clientSecret)));
  const fresh = device(); assert.deepEqual(await fresh.h.fromMail(shelf()), { found: false }); assert.equal(fresh.key, null);
  assert.equal((await b.h.toMail(shelf())).filed, false);
  assert.equal((await b.h.toMail(shelf(), { fresh: true })).filed, true, 'set up again by the person');
});

test('what a page asks by name: the mailbox only with an app password, and no other name', async () => {
  const { shelf } = await mailbox(), d = device(MINE);
  assert.deepEqual(await runKey(d.h, { do: 'have' }, shelf), { app: 'Google app 111' });
  assert.deepEqual(await runKey(d.h, { do: 'publish', ...ME, fresh: true }, shelf), { filed: true });
  assert.deepEqual(await runKey(device().h, { do: 'mail' }, shelf), { found: false });
  await assert.rejects(runKey(d.h, { do: 'export' }, shelf), /not something Foldbase does/);
});
