// Signing in to an account should find every space that account can open: one search over every place the account reaches, the password the only
// thing that opens a copy, and an account with nothing kept in it told nothing. Run against stand-ins (never a real service).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHeld, openHeld, saveEntryInEvery } from '../keys/ins-figure/recovery.mjs';
import { matrixCarrier, login } from '../matrix-shelf.mjs';
import { standin } from './matrix-standin.mjs';
import { graph } from './mail-standins.mjs';
import { filen } from './filen-standin.mjs';
import { filenLogin } from '../filen.mjs';
import { microsoftPlaces, storagePlaces, filenPlaces } from '../account-places.mjs';

globalThis.sessionStorage = undefined;   // the module degrades to nothing without it
const ROUNDS = { iterations: 1000 };     // the fewest rounds a reader accepts: these tests are about where copies are, not about how slow the lock is
const box = (name) => { const m = new Map(); return { name, m, carrier: { list: async () => [...m.keys()], get: async (n) => m.get(n) || null, putNew: async (n, b) => { m.set(n, b); } } }; };
const entry = { link: 'eodb-join:3:aaaa', label: 'Field notes', role: 'Administrator' };

test('one search looks in every place: a copy in any one of them is found, the same space kept twice is offered once', async () => {
  const mail = box('Microsoft mail'), drive = box('OneDrive'), bucket = box('Bucket');
  await saveEntryInEvery([mail, bucket], entry, 'long enough password', ROUNDS);
  await saveEntryInEvery([bucket], { ...entry, link: 'eodb-join:3:bbbb', label: 'Other space' }, 'long enough password', ROUNDS);
  const { held, failed } = await findHeld([mail, drive, bucket]);
  assert.equal(held.length, 3, 'control: three locked copies across two places');
  assert.deepEqual(failed, []);
  const { entries, locked } = await openHeld(held, 'long enough password');
  assert.deepEqual(entries.map((e) => e.label).sort(), ['Field notes', 'Other space']);
  assert.deepEqual(entries.find((e) => e.label === 'Field notes').places.sort(), ['Bucket', 'Microsoft mail']);
  assert.equal(locked, 0);
});

test('a space kept again with a newer link is offered once, as the newest', async () => {
  const mail = box('Mail');
  await saveEntryInEvery([mail], { ...entry, link: 'eodb-join:3:old', label: 'Before' }, 'long enough password', ROUNDS);
  await new Promise((r) => setTimeout(r, 5));
  await saveEntryInEvery([mail], { ...entry, link: 'eodb-join:3:new', label: 'After' }, 'long enough password', ROUNDS);
  const { held } = await findHeld([mail]);
  assert.equal((await openHeld(held, 'long enough password')).entries.length, 2, 'control: as two links they would be two');
  const { entries } = await openHeld(held, 'long enough password', { sameAs: () => 'one space' });
  assert.deepEqual(entries.map((e) => e.label), ['After']);
});

test('a place that cannot be read does not hide the others, and is named', async () => {
  const good = box('Fastmail');
  await saveEntryInEvery([good], entry, 'long enough password', ROUNDS);
  const broken = { name: 'OneDrive', carrier: { list: async () => { throw new Error('consent needed'); }, get: async () => null } };
  const { held, failed } = await findHeld([broken, good]);
  assert.equal(held.length, 1);
  assert.deepEqual(failed.map((f) => [f.name, f.error.message]), [['OneDrive', 'consent needed']]);
});

test('the password is what opens: a wrong one opens nothing and says nothing about what is there; an account with nothing kept holds nothing', async () => {
  const mail = box('Microsoft mail');
  await saveEntryInEvery([mail], entry, 'long enough password', ROUNDS);
  const wrong = await openHeld((await findHeld([mail])).held, 'not the password');
  assert.deepEqual(wrong.entries, []);
  assert.equal(wrong.locked, 1);
  const empty = await findHeld([box('Somebody else')]);
  assert.deepEqual(empty.held, []);
});

test('saving keeps going when one place refuses, and says which', async () => {
  const good = box('Bucket'), full = { name: 'Full', carrier: { list: async () => [], get: async () => null, putNew: async () => { throw new Error('it is full'); } } };
  const out = await saveEntryInEvery([full, good], entry, 'long enough password', ROUNDS);
  assert.deepEqual(out.saved, ['Bucket']);
  assert.deepEqual(out.failed.map((f) => f.name), ['Full']);
  await assert.rejects(saveEntryInEvery([full], entry, 'long enough password', ROUNDS), /it is full/);
});

/* ---- Matrix, against a stand-in that behaves like a homeserver where it matters: aliases are server-wide, media needs a token ---- */
const shelfFor = async (url, user, password) => {
  const s = await login({ hs: url, user, password });
  return matrixCarrier({ hs: s.hs, token: async () => s.token, userId: s.userId });
};

test('Matrix: two people on one server each get their own shelf, and neither sees the other\'s', async () => {
  const srv = await standin({ accounts: { ana: 'pw-ana', ben: 'pw-ben' } });
  try {
    const ana = await shelfFor(srv.url, 'ana', 'pw-ana');
    await saveEntryInEvery([{ name: 'Matrix', carrier: ana }], entry, 'long enough password', ROUNDS);
    const ben = await shelfFor(srv.url, 'ben', 'pw-ben');
    assert.deepEqual(await ben.list(), [], 'ben has nothing kept: ana\'s shelf is not offered to them');
    assert.equal(srv.rooms.size, 1, 'and only searching left ben\'s account as it was');
    await saveEntryInEvery([{ name: 'Matrix', carrier: ben }], { ...entry, link: 'eodb-join:3:cccc', label: 'Ben\'s' }, 'ben password here', ROUNDS);
    const again = await shelfFor(srv.url, 'ana', 'pw-ana');
    const { entries } = await openHeld((await findHeld([{ name: 'Matrix', carrier: again }])).held, 'long enough password');
    assert.deepEqual(entries.map((e) => e.label), ['Field notes']);
    assert.equal([...srv.rooms.values()].length, 2);
  } finally { await srv.close(); }
});

test('Matrix: a second device of the same account reads what the first kept, from a server that only serves media to a token', async () => {
  const srv = await standin({ accounts: { ana: 'pw-ana' } });
  try {
    await (await shelfFor(srv.url, 'ana', 'pw-ana')).putNew('a', new Uint8Array([1, 2, 3]));
    assert.deepEqual(await (await shelfFor(srv.url, 'ana', 'pw-ana')).get('a'), new Uint8Array([1, 2, 3]));
  } finally { await srv.close(); }
});

test('Matrix: an older server that only has the old media address still reads', async () => {
  const srv = await standin({ accounts: { ana: 'pw-ana' }, oldMedia: true });
  try {
    await (await shelfFor(srv.url, 'ana', 'pw-ana')).putNew('a', new Uint8Array([4]));
    assert.deepEqual(await (await shelfFor(srv.url, 'ana', 'pw-ana')).get('a'), new Uint8Array([4]));
  } finally { await srv.close(); }
});

test('Matrix: a shelf made the old way, under the server-wide name, is still found by the account that is in it, and by nobody else', async () => {
  const srv = await standin({ accounts: { ana: 'pw-ana', ben: 'pw-ben' } });
  try {
    const s = await login({ hs: srv.url, user: 'ana', password: 'pw-ana' });
    const auth = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' };
    const made = await (await fetch(`${s.hs}/_matrix/client/v3/createRoom`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Foldbase shelf (locked)', room_alias_name: 'foldbase-shelf' }) })).json();
    await (await shelfFor(srv.url, 'ana', 'pw-ana')).putNew('a', new Uint8Array([5]));
    assert.deepEqual([...srv.rooms.keys()], [made.room_id], 'the old shelf is the one used');
    assert.deepEqual(await (await shelfFor(srv.url, 'ben', 'pw-ben')).list(), []);
  } finally { await srv.close(); }
});

/* ---- one login, every place it reaches: stand-ins for Microsoft Graph, Dropbox and an S3 bucket ---- */
const PASS = 'long enough password';
const keepAndFind = async (places, label) => {
  await saveEntryInEvery(places, { ...entry, link: `eodb-join:3:${label}`, label }, PASS, ROUNDS);
  const { held, failed } = await findHeld(places);
  assert.deepEqual(failed, [], 'every place could be read');
  return openHeld(held, PASS);
};

test('a Microsoft sign-in looks in both the mail folder and the app\'s own OneDrive folder', async () => {
  const g = graph();
  await new Promise((r) => g.server.listen(0, '127.0.0.1', r));
  try {
    const api = `http://127.0.0.1:${g.server.address().port}/v1.0`, token = async () => 'ok';
    const places = () => microsoftPlaces('11111111-2222-3333-4444-555555555555', { mail: { api, token }, drive: { api, token } });
    await saveEntryInEvery([places()[1]], { ...entry, link: 'eodb-join:3:drive', label: 'Only in OneDrive' }, PASS, ROUNDS);
    await saveEntryInEvery([places()[0]], { ...entry, link: 'eodb-join:3:mail', label: 'Only in mail' }, PASS, ROUNDS);
    assert.equal(g.drive.size, 1, 'control: one copy went to the drive');
    assert.equal(g.messages.length >= 1, true, 'control: one went to mail');
    const { held } = await findHeld(places());
    const { entries } = await openHeld(held, PASS);
    assert.deepEqual(entries.map((e) => `${e.label} in ${e.places}`).sort(), ['Only in OneDrive in OneDrive', 'Only in mail in Microsoft mail']);
    assert.deepEqual((await openHeld(held, 'not the password')).entries, []);
  } finally { g.server.closeAllConnections(); g.server.close(); }
});

test('Dropbox keeps a space and finds it again, across pages of a listing', async () => {
  const files = new Map(), res = (status, body) => new Response(body instanceof Uint8Array ? body : JSON.stringify(body), { status });
  const fetcher = async (url, o) => {
    if (url.endsWith('/oauth2/token')) return res(200, { access_token: 'a' });
    if (url.endsWith('/files/upload')) { files.set(JSON.parse(o.headers['Dropbox-API-Arg']).path, o.body); return res(200, {}); }
    if (url.endsWith('/files/download')) { const p = JSON.parse(o.headers['Dropbox-API-Arg']).path; return files.has(p) ? res(200, files.get(p)) : res(409, {}); }
    if (url.endsWith('/files/list_folder')) return res(200, { entries: [...files.keys()].slice(0, 1).map((p) => ({ '.tag': 'file', name: p.split('/').pop() })), has_more: true, cursor: 'c' });
    if (url.endsWith('/files/list_folder/continue')) return res(200, { entries: [...files.keys()].slice(1).map((p) => ({ '.tag': 'file', name: p.split('/').pop() })), has_more: false });
    return res(404, {});
  };
  const places = () => storagePlaces({ kind: 'dropbox', appKey: 'k', refreshToken: 'r' }, fetcher);
  await saveEntryInEvery(places(), { ...entry, link: 'eodb-join:3:one', label: 'First' }, PASS, ROUNDS);
  const { entries } = await keepAndFind(places(), 'Second');
  assert.deepEqual(entries.map((e) => e.label).sort(), ['First', 'Second']);
});

test('an S3 bucket keeps a space and finds it again; an empty or unreadable bucket offers nothing', async () => {
  const objects = new Map();
  const fetcher = async (url, o) => {
    assert.match(o.headers.authorization, /^AWS4-HMAC-SHA256 Credential=key-id\//);
    const u = new URL(url), name = decodeURIComponent(u.pathname.replace('/my-bucket/', ''));
    if (u.searchParams.get('list-type') === '2') return new Response(`<ListBucketResult>${[...objects.keys()].map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`);
    if (o.method === 'PUT') { objects.set(name, o.body); return new Response(''); }
    return objects.has(name) ? new Response(objects.get(name)) : new Response('', { status: 404 });
  };
  const config = { kind: 's3', endpoint: 'https://s3.example.com', bucket: 'my-bucket', region: 'auto', accessKey: 'key-id', secretKey: 'secret' };
  assert.deepEqual((await findHeld(storagePlaces(config, fetcher))).held, [], 'nothing kept: nothing held, so no password is asked for');
  const { entries } = await keepAndFind(storagePlaces(config, fetcher), 'In a bucket');
  assert.deepEqual(entries.map((e) => e.label), ['In a bucket']);
  const refused = await findHeld(storagePlaces(config, async () => new Response('', { status: 403 })));
  assert.deepEqual(refused.held, []);
  assert.equal(refused.failed.length, 1, 'an account without access is told it could not look, and nothing about what is there');
});

test('Filen keeps a space and finds it again after a fresh sign-in', async () => {
  const stand = filen();
  const session = await filenLogin({ email: 'me@x.org', password: 'a filen password' }, { fetcher: stand.fetcher });
  await saveEntryInEvery(filenPlaces(session, { fetcher: stand.fetcher, fresh: 0 }), { ...entry, link: 'eodb-join:3:filen', label: 'On Filen' }, PASS, ROUNDS);
  const again = await filenLogin({ email: 'me@x.org', password: 'a filen password' }, { fetcher: stand.fetcher });
  const { entries } = await openHeld((await findHeld(filenPlaces(again, { fetcher: stand.fetcher, fresh: 0 }))).held, PASS);
  assert.deepEqual(entries.map((e) => e.label), ['On Filen']);
});
