// The Google Drive shelf (gdrive.mjs) against a stand-in for Drive's calls, in this process. Nothing here reaches Google, and nothing here shows the shelf works against it:
// the stand-in refuses what Drive's documentation says Drive refuses, no more. Typed gaps are in the head of gdrive.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { SCOPE, parseRoute, sameProject, driveCarrier, signIn, savedToken, forgetToken } from '../gdrive.mjs';
import { SCOPE as GMAIL_SCOPE, authorizeUrl } from '../gmail-read.mjs';
import { vetRoute } from '../route-policy.mjs';
import { placeKind } from '../network-plan.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const ID = '123-abc.apps.googleusercontent.com';
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

/** Drive's files.list, files.get (alt=media), files.create (multipart) and files.delete, for one app folder, as a fetch function. */
function drive({ token = 'ok', page = 1000, fail = null } = {}) {
  const files = [], seen = []; let n = 0;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const put = (name, body, createdTime) => { const id = `f${++n}`, f = { id, name, body: Uint8Array.from(body), createdTime: createdTime || new Date(Date.UTC(2026, 11, 15, 0, 0, n)).toISOString() }; files.push(f); return f; };
  async function fetcher(url, init = {}) {
    const u = new URL(url), method = init.method || 'GET', auth = (init.headers || {}).authorization;
    seen.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), auth });
    if (fail) { const r = fail(method, u); if (r) return r; }
    if (auth !== `Bearer ${token}`) return json({ error: { code: 401, status: 'UNAUTHENTICATED' } }, 401);
    if (method === 'GET' && u.pathname === '/drive/v3/files') {
      assert.equal(u.searchParams.get('spaces'), 'appDataFolder', 'only the app folder is ever listed');
      const from = Number(u.searchParams.get('pageToken') || 0), slice = files.slice(from, from + page);
      return json({ files: slice.map(({ id, name, createdTime }) => ({ id, name, createdTime })), ...(from + page < files.length ? { nextPageToken: String(from + page) } : {}) });
    }
    const one = u.pathname.startsWith('/drive/v3/files/') ? files.find((f) => f.id === decodeURIComponent(u.pathname.slice('/drive/v3/files/'.length))) : null;
    if (method === 'GET' && u.pathname.startsWith('/drive/v3/files/')) return one ? new Response(one.body, { status: 200 }) : json({ error: { code: 404 } }, 404);
    if (method === 'DELETE' && u.pathname.startsWith('/drive/v3/files/')) { if (!one) return json({ error: { code: 404 } }, 404); files.splice(files.indexOf(one), 1); return new Response(null, { status: 204 }); }
    if (method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const all = Buffer.from(await new Response(init.body).arrayBuffer()), edge = Buffer.from(`--${String(init.headers['content-type']).split('boundary=')[1]}`);
      const a = all.indexOf('\r\n\r\n') + 4, meta = JSON.parse(all.subarray(a, all.indexOf(edge, a) - 2).toString());
      const b = all.indexOf('\r\n\r\n', all.indexOf(edge, a)) + 4;
      assert.deepEqual(meta.parents, ['appDataFolder'], 'a file is only ever made in the app folder');
      assert.deepEqual(Object.keys(meta).sort(), ['name', 'parents'], 'nothing else is said about a file: no description, no properties, no app name');
      return json({ id: put(meta.name, all.subarray(b, all.lastIndexOf(edge) - 2).subarray(0)).id });
    }
    return json({ error: { code: 404 } }, 404);
  }
  return { fetcher, files, seen, put };
}
const carrier = (d, o = {}) => driveCarrier(ID, { token: () => 'ok', fetcher: d.fetcher, fresh: 0, ...o });
const bytes = (...x) => Uint8Array.from(x);

test('the three calls: list, get, and a put that never overwrites', async () => {
  const d = drive(), c = carrier(d);
  assert.deepEqual(await c.list(), []);
  assert.equal(await c.get('s1/a'), null, 'an absent name is null, not an error');
  await c.putNew('s1/a', bytes(1, 2, 3));
  assert.deepEqual(await c.list(), ['s1/a']);
  assert.deepEqual([...await c.get('s1/a')], [1, 2, 3]);
  await c.putNew('s1/a', bytes(1, 2, 3)); assert.equal(d.files.length, 1, 'the same bytes again is fine and makes nothing new');
  await assert.rejects(c.putNew('s1/a', bytes(9)), (e) => e.status === 409, 'other bytes under a taken name is a 409');
  assert.deepEqual([...await c.get('s1/a')], [1, 2, 3], 'and the first bytes stand');
  await c.del('s1/a'); assert.deepEqual(await c.list(), []); await c.del('s1/a');
  for (const s of d.seen) assert.ok(s.path.startsWith('/drive/v3/files') || s.path.startsWith('/upload/drive/v3/files'), `${s.method} ${s.path}: only Drive's file calls are made`);
});

test('a long listing is followed to its end', async () => {
  const d = drive({ page: 2 }); for (let i = 0; i < 5; i++) d.put(`s1/${i}`, [i]);
  assert.deepEqual((await carrier(d).list()).sort(), ['s1/0', 's1/1', 's1/2', 's1/3', 's1/4']);
});

test('two files of one name: every device reads the earliest, whichever order Drive lists them in', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const d = drive(), first = [d.put('s1/x', [1], '2026-12-15T00:00:01.000Z'), d.put('s1/x', [2], '2026-12-15T00:00:09.000Z')];
    d.files.splice(0, 2, ...order.map((i) => first[i]));
    assert.deepEqual([...await carrier(d).get('s1/x')], [1], `listed ${order}`);
  }
});

test('what Drive says is carried as what the engine can act on', async () => {
  const quota = drive({ fail: (m) => (m === 'POST' ? new Response(JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), { status: 403 }) : null) });
  await assert.rejects(carrier(quota).putNew('s1/a', bytes(1)), (e) => e.status === 507, 'a full Drive is a 507');
  const rate = drive({ fail: (m) => (m === 'POST' ? new Response(JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }), { status: 403 }) : null) });
  await assert.rejects(carrier(rate).putNew('s1/a', bytes(1)), (e) => e.status === 429, 'a rate limit is "busy"');
  let once = true;
  const busy = drive({ fail: (m) => (m === 'GET' && once ? (once = false, new Response('', { status: 503 })) : null) });
  assert.deepEqual(await carrier(busy, { retries: 1 }).list(), [], 'a busy answer is tried again');
});

test('signed out says so, drops the dead token, and is no status the engine would misread', async () => {
  await assert.rejects(driveCarrier(ID, { token: () => null }).list(), (e) => e.code === 'signed-out' && e.status === undefined);
  forgetToken(ID);
  const d = drive({ token: 'other' });
  await assert.rejects(carrier(d).list(), (e) => e.code === 'signed-out' && e.status === undefined, 'a 401 from Drive is a sign-in to renew, never a relay "no pass"');
});

test('the sign-in asks for the app folder and nothing else, and refuses an answer without it', async () => {
  const asked = []; let take;
  const go = signIn(ID, { redirect: 'http://127.0.0.1:1/google-callback.html', open: (u) => { asked.push(new URL(u)); return {}; }, listen: (t) => { take = t; return () => {}; } });
  const q = asked[0].searchParams;
  assert.equal(q.get('scope'), SCOPE); assert.equal(q.get('response_type'), 'token'); assert.equal(q.get('client_id'), ID);
  assert.equal(SCOPE, 'https://www.googleapis.com/auth/drive.appdata', 'the one permission: the folder Google keeps for this app, not the Drive');
  take(`#state=${q.get('state')}&access_token=t1&expires_in=3600&scope=${encodeURIComponent(GMAIL_SCOPE)}`);
  await assert.rejects(go.done, /app folder in your Drive/, 'a sign-in that did not grant the folder is not taken for one');
  assert.equal(savedToken(ID), null);
  const ok = signIn(ID, { redirect: 'http://127.0.0.1:1/google-callback.html', open: (u) => { asked.push(new URL(u)); return {}; }, listen: (t) => { take = t; return () => {}; } });
  take(`#state=${asked[1].searchParams.get('state')}&access_token=t2&expires_in=3600&scope=${encodeURIComponent(SCOPE)}`);
  assert.equal(await ok.done, 't2'); assert.equal(savedToken(ID), 't2'); forgetToken(ID); assert.equal(savedToken(ID), null);
  const mail = new URL(authorizeUrl({ clientId: ID, redirect: 'http://127.0.0.1:1/x', state: 's', at: { auth: 'http://127.0.0.1:1/auth' } }));
  assert.equal(mail.searchParams.get('scope'), GMAIL_SCOPE, 'Mail still asks for what it always asked for');
  const denied = signIn(ID, { redirect: 'http://127.0.0.1:1/x', open: (u) => { asked.push(new URL(u)); return {}; }, listen: (t) => { take = t; return () => {}; } });
  take(`#state=${asked[2].searchParams.get('state')}&error=access_denied`);
  await assert.rejects(denied.done, /Google Drive/, 'a refusal is worded for Drive, not for Gmail');
});

test('a place made with another client of the same project is signed in to with this device\'s own, and the token is the place\'s', async () => {
  const web = '123-web.apps.googleusercontent.com';
  assert.ok(sameProject(web, ID)); assert.ok(sameProject(ID, ID));
  for (const no of ['456-abc.apps.googleusercontent.com', '1234-abc.apps.googleusercontent.com', '', '123-abc.evil.example']) assert.ok(!sameProject(no, ID), no);
  let asked, take;
  const go = signIn(ID, { as: web, redirect: 'http://127.0.0.1:1/google-callback.html', open: (u) => { asked = new URL(u); return {}; }, listen: (t) => { take = t; return () => {}; } });
  assert.equal(asked.searchParams.get('client_id'), web);
  take(`#state=${asked.searchParams.get('state')}&access_token=t3&expires_in=3600&scope=${encodeURIComponent(SCOPE)}`);
  await go.done; assert.equal(savedToken(ID), 't3'); assert.equal(savedToken(web), null); forgetToken(ID);
});

test('a project with the Drive API off is told what to turn on', async () => {
  const off = drive({ fail: () => new Response(JSON.stringify({ error: { code: 403, errors: [{ reason: 'accessNotConfigured' }] } }), { status: 403 }) });
  await assert.rejects(carrier(off, { retries: 0 }).list(), (e) => /Drive API is off/.test(e.message) && e.status === undefined);   // regex-ok: our own message
});

test('the route is a Google client id and nothing else, from the log too; the plan names it', () => {
  assert.equal(parseRoute(ID), ID);
  for (const no of ['https://evil.example', 'evil.example', '', '123-abc.apps.googleusercontent.com.evil.example']) assert.equal(parseRoute(no), null, no);
  assert.equal(vetRoute(`gdrive:${ID}`, { origin: 'log' }).ok, true, 'a linked device learns it from the log, as it learns an Outlook or Fastmail route');
  for (const no of ['gdrive:https://evil.example', 'gdrive:evil.example', 'gdrive:']) assert.equal(vetRoute(no, { origin: 'log' }).ok, false, `${no}: a log entry cannot name anything but a Google client id`);
  assert.equal(placeKind(`gdrive:${ID}`).id, 'gdrive');
});

test('a space syncs through Drive alone when its relay is gone, and Drive holds only sealed bytes under names that say nothing', async () => {
  const d = drive(), opened = [];
  after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });
  const relay = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  const adapters = { gdrive: () => carrier(d) };
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...o }); opened.push(s); return s; };
  const F = await open(); F.append('ws+', { id: 'a', name: 'SECRET-NAME one' });
  const G = await open({ join: await F.share({ routes: [`relay:${relay}`] }) });
  await F.addRoute(`gdrive:${ID}`); await G.syncOnce();
  assert.ok(G.routeList().some((r) => r.uri === `gdrive:${ID}`), 'a linked device learns the route before it is needed');
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  F.append('ws+', { id: 'b', name: 'SECRET-NAME two' }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined);
  await G.syncOnce(); assert.ok(G.view().some((e) => e.body && e.body.name === 'SECRET-NAME two'), 'the second device read the change from Drive');
  assert.ok(d.files.length > 0);
  assert.ok(!Buffer.concat(d.files.map((f) => Buffer.from(f.body))).includes('SECRET-NAME'), 'Drive holds ciphertext only');
  const names = d.files.map((f) => f.name).join('\n').toLowerCase();
  for (const word of ['foldbase', 'hyphae', 'hmail', 'secret', 'home']) assert.ok(!names.includes(word), `no file name says "${word}"`);
});
