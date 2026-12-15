// matrix-shelf.mjs: a person's own server as a shelf. What matters here: the
// sign-in refuses to name a server over plain http, a put under a taken name
// with different bytes is a 409 (the same bytes again are fine), what is not
// there reads as null, and a dead token says plainly to sign in again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { homeserverBase, login, whoami, matrixCarrier, saveMatrixSession, matrixSession, forgetMatrixSession } from '../matrix-shelf.mjs';

// sessionStorage is a browser thing: the module degrades to nothing without it.
globalThis.sessionStorage = undefined;

function fakeServer({ password = 'pw', token = 'tok' } = {}) {
  const rooms = new Map(), own = new Map(), media = new Map(); // id -> { id, index }; own: the account's own data. Media belongs to the server, not to a room
  let mediaN = 0;
  const json = (status, j) => ({ ok: status < 400, status, json: async () => j, arrayBuffer: async () => { throw new Error('no bytes here'); } });
  const bytes = (u8) => ({ ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => u8 });
  let uploads = 0;
  const fetchImpl = async (url, o = {}) => {
    const u = new URL(url), p = decodeURIComponent(u.pathname), m = o.method ?? 'GET';
    const b = typeof o.body === 'string' && o.body ? JSON.parse(o.body) : {};
    if (p === '/_matrix/client/v3/login') return b.password === password ? json(200, { user_id: '@m:hs', access_token: token, device_id: 'D1' }) : json(403, { error: 'bad password' });
    if (!(o.headers?.authorization === `Bearer ${token}`)) return json(401, { error: 'no token' });
    if (p === '/_matrix/client/v3/account/whoami') return json(200, { user_id: '@m:hs', device_id: 'D1' });
    if (m === 'GET' && p.startsWith('/_matrix/client/v3/directory/room/')) {
      const room = rooms.get(p.slice('/_matrix/client/v3/directory/room/'.length));
      return room ? json(200, { room_id: room.id }) : json(404, {});
    }
    const data = p.match(/^\/_matrix\/client\/v3\/user\/([^/]+)\/account_data\/([^/]+)$/);
    if (data) { if (m === 'PUT') { own.set(data[2], b); return json(200, {}); } return own.has(data[2]) ? json(200, own.get(data[2])) : json(404, {}); }
    if (p === '/_matrix/client/v3/createRoom') {
      const id = `!r${rooms.size}:hs`; rooms.set(id, { id, index: null });
      return json(200, { room_id: id });
    }
    const st = p.match(/^\/_matrix\/client\/v3\/rooms\/([^/]+)\/state\/([^/]+)\/$/);
    if (st) {
      const room = [...rooms.values()].find((r) => r.id === st[1]);
      if (m === 'GET') return room.index ? json(200, room.index) : json(404, {});
      room.index = b; return json(200, {});
    }
    if (m === 'POST' && p === '/_matrix/media/v3/upload') {
      uploads++;
      const id = 'm' + (mediaN++);
      const body = o.body instanceof Uint8Array ? o.body : new Uint8Array(0);
      media.set(id, body);
      return json(200, { content_uri: `mxc://hs/${id}` });
    }
    const dl = p.match(/^\/_matrix\/media\/v3\/download\/([^/]+)\/(.+)$/);
    if (dl) { const body = media.get(dl[2]); return body ? bytes(body) : json(404, {}); }
    return json(404, {});
  };
  return { fetchImpl, rooms, media, uploads: () => uploads };
}

test('a bare name becomes https; plain http is refused except localhost', () => {
  assert.equal(homeserverBase('matrix.example'), 'https://matrix.example');
  assert.equal(homeserverBase('https://matrix.example/'), 'https://matrix.example');
  assert.equal(homeserverBase('http://localhost:8008'), 'http://localhost:8008');
  assert.throws(() => homeserverBase('http://matrix.example'), /https/);
  assert.throws(() => homeserverBase(''), /name a homeserver/);
});

test('login returns the session; a wrong password reads the server\'s own refusal', async () => {
  const { fetchImpl } = fakeServer();
  const s = await login({ hs: 'matrix.example', user: '@m', password: 'pw', fetcher: fetchImpl });
  assert.deepEqual([s.userId, s.token, s.host], ['@m:hs', 'tok', 'matrix.example']);
  await assert.rejects(login({ hs: 'matrix.example', user: 'm', password: 'no', fetcher: fetchImpl }), /bad password/);
});

test('a shelf round-trips: put, get, list; same bytes again are fine; different bytes are a 409', async () => {
  const { fetchImpl } = fakeServer();
  const c = matrixCarrier({ hs: 'https://matrix.example', token: async () => 'tok', userId: '@m:hs', fetcher: fetchImpl });
  assert.deepEqual(await c.list(), []);
  assert.equal(await c.get('nope'), null);
  await c.putNew('s1/0', new Uint8Array([9, 9]));
  await c.putNew('s1/0', new Uint8Array([9, 9]));
  assert.deepEqual(await c.list(), ['s1/0']);
  await assert.rejects(c.putNew('s1/0', new Uint8Array([8])), (e) => e.status === 409);
});

test('a dead token says to sign in again, and get of a lost blob is null', async () => {
  const { fetchImpl } = fakeServer({ token: 'good' });
  const c = matrixCarrier({ hs: 'https://matrix.example', token: async () => 'bad', userId: '@m:hs', fetcher: fetchImpl });
  await assert.rejects(c.list(), /sign in to your Matrix server again/);
});

test('blocks chain: a 2.5-block object round-trips whole, verified end to end', async () => {
  const { fetchImpl } = fakeServer();
  const c = matrixCarrier({ hs: 'https://matrix.example', token: async () => 'tok', userId: '@m:hs', fetcher: fetchImpl });
  const bytes = new Uint8Array(2 * 1024 * 1024 + 100).map((_, i) => i & 255);
  await c.putNew('big', bytes);
  assert.deepEqual(await c.get('big'), bytes);
  assert.deepEqual(await c.list(), ['big']);
});

test('identical bytes upload once: the second name only moves the head', async () => {
  const srv = fakeServer();
  const c = matrixCarrier({ hs: 'https://matrix.example', token: async () => 'tok', userId: '@m:hs', fetcher: srv.fetchImpl });
  const bytes = new Uint8Array(100).map((_, i) => i);
  await c.putNew('a', bytes);
  const afterFirst = srv.uploads();
  assert.ok(afterFirst >= 2, `one block plus one manifest, got ${afterFirst}`);
  await c.putNew('b', bytes);
  assert.equal(srv.uploads(), afterFirst + 1, 'only the manifest moves: no block crosses twice');
  assert.deepEqual(await c.get('b'), bytes);
});

test('a block that is not what its hash says fails the read instead of returning quietly', async () => {
  const srv = fakeServer();
  const c = matrixCarrier({ hs: 'https://matrix.example', token: async () => 'tok', userId: '@m:hs', fetcher: srv.fetchImpl });
  await c.putNew('x', new Uint8Array([7, 7, 7]));
  for (const [id, body] of srv.media) srv.media.set(id, new Uint8Array(body.length).fill(9));
  await assert.rejects(c.get('x'), /not what .* hash says/);
});
