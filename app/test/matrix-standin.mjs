// a stand-in for the few Matrix calls public forms use (NOT a homeserver, and not proof of how Synapse behaves). `node test/matrix-standin.mjs 8863`
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const id = (n = 8) => crypto.randomBytes(n).toString('hex');

export function standin({ port = 0, slow = 0, cacheSync = false, accounts = {}, oldMedia = false } = {}) {      // cacheSync: an identical /sync is answered from a cache, as Synapse does for two minutes (the same user, the same question)
  const users = new Map(), tokens = new Map(), media = new Map(), rooms = new Map(), log = [];
  const passwords = new Map(Object.entries(accounts)), aliases = new Map(), accountData = new Map();   // accounts: { name: password } that may sign in; an alias is one name for the WHOLE server, as on a real homeserver
  for (const name of passwords.keys()) users.set(name, `@${name}:standin`);
  let busy = slow, batch = 0; const syncCache = new Map();
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), parts = u.pathname.split('/').map(decodeURIComponent);
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' }); res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    const no = (code, errcode, error) => send(code, { errcode, error });
    if (req.method === 'OPTIONS') return send(204, {});
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks), body = () => (raw.length ? JSON.parse(raw) : {});
    const path = u.pathname; log.push(`${req.method} ${path}`);
    if (path === '/_matrix/client/v3/register') {
      const b = body();
      if (!b.auth) return send(401, { session: id(), flows: [{ stages: ['m.login.dummy'] }, { stages: ['m.login.email.identity'] }] });
      if (users.has(b.username)) return no(400, 'M_USER_IN_USE', 'taken');
      const userId = `@${b.username}:standin`, token = id(16); users.set(b.username, userId); tokens.set(token, userId);
      return send(200, { user_id: userId, access_token: token, device_id: id(4) });
    }
    if (path === '/_matrix/client/v3/login') {
      const b = body(), name = String(b.identifier?.user || '').replace(/^@/, '').split(':')[0];
      if (!passwords.has(name) || passwords.get(name) !== b.password) return no(403, 'M_FORBIDDEN', 'Invalid username or password');
      const token = id(16); tokens.set(token, users.get(name)); return send(200, { user_id: users.get(name), access_token: token, device_id: id(4) });
    }
    const me = tokens.get((req.headers.authorization || '').slice(7));
    if (!me) return no(401, 'M_UNKNOWN_TOKEN', 'bad token');
    if (path === '/_matrix/client/v3/account/whoami') return send(200, { user_id: me, device_id: 'D1' });
    if (path === '/_matrix/client/v3/joined_rooms') return send(200, { joined_rooms: [...rooms].filter(([, r]) => r.joined.has(me)).map(([rid]) => rid) });
    if (path.startsWith('/_matrix/client/v3/directory/room/')) { const rid = aliases.get(parts.at(-1)); return rid ? send(200, { room_id: rid }) : no(404, 'M_NOT_FOUND', 'no alias'); }   // anyone on the server resolves it
    if (parts[4] === 'user' && parts[6] === 'account_data') {
      if (parts[5] !== me) return no(403, 'M_FORBIDDEN', 'not your account data');
      const key = `${me} ${parts[7]}`;
      if (req.method === 'PUT') { accountData.set(key, body()); return send(200, {}); }
      return accountData.has(key) ? send(200, accountData.get(key)) : no(404, 'M_NOT_FOUND', 'no data');
    }
    if (path.startsWith('/_matrix/media/v3/download/')) return oldMedia && media.has(parts.at(-1)) ? send(200, media.get(parts.at(-1)), 'application/octet-stream') : no(404, 'M_NOT_FOUND', 'authenticated media only');
    if (path === '/_matrix/media/v3/upload') { const m = id(12); media.set(m, raw); return send(200, { content_uri: `mxc://standin/${m}` }); }
    if (path.startsWith('/_matrix/client/v1/media/download/')) return oldMedia ? no(404, 'M_UNRECOGNIZED', 'no route') : media.has(parts.at(-1)) ? send(200, media.get(parts.at(-1)), 'application/octet-stream') : no(404, 'M_NOT_FOUND', 'no media');
    if (path === '/_matrix/client/v3/createRoom') {
      const b = body(), roomId = `!${id()}:standin`, state = new Map((b.initial_state || []).map((e) => [e.type, e.content]));
      if (b.room_alias_name) { const alias = `#${b.room_alias_name}:standin`; if (aliases.has(alias)) return no(400, 'M_ROOM_IN_USE', 'alias taken'); aliases.set(alias, roomId); }
      state.set('m.room.name', { name: b.name });
      rooms.set(roomId, { creator: me, state, joined: new Set([me]), invited: new Set(b.invite || []), events: [] });
      return send(200, { room_id: roomId });
    }
    const named = (r) => [{ type: 'm.room.name', content: r.state.get('m.room.name'), state_key: '' }];
    if (path === '/_matrix/client/v3/sync') {
      const key = me + u.search; if (cacheSync && syncCache.has(key)) return send(200, syncCache.get(key));
      const join = {}, invite = {};
      for (const [rid, r] of rooms) {
        if (r.joined.has(me)) join[rid] = { state: { events: named(r) }, timeline: { events: r.events } };
        else if (r.invited.has(me)) invite[rid] = { invite_state: { events: named(r) } };
      }
      const answer = { next_batch: 'b' + ++batch, rooms: { join, invite } }; if (cacheSync) syncCache.set(key, answer); return send(200, answer);
    }
    const roomId = parts[5], r = rooms.get(roomId), what = parts[6];
    if (!r) return no(404, 'M_NOT_FOUND', 'no room');
    if (what === 'join') {
      if (!r.invited.has(me)) return no(403, 'M_FORBIDDEN', 'not invited');
      if (busy > 0) { busy--; return send(429, { errcode: 'M_LIMIT_EXCEEDED', retry_after_ms: 5 }); }
      r.invited.delete(me); r.joined.add(me); return send(200, { room_id: roomId });
    }
    if (what === 'state') {
      const type = parts[7], open = r.state.get('m.room.history_visibility')?.history_visibility === 'world_readable';
      if (req.method === 'PUT') { if (me !== r.creator) return no(403, 'M_FORBIDDEN', 'not yours'); r.state.set(type, body()); return send(200, { event_id: id() }); }
      if (!open && !r.joined.has(me)) return no(403, 'M_FORBIDDEN', 'not in room');
      return r.state.has(type) ? send(200, r.state.get(type)) : no(404, 'M_NOT_FOUND', 'no state');
    }
    if (what === 'forget') return send(200, {});
    if (!r.joined.has(me)) return no(403, 'M_FORBIDDEN', 'not in room');
    if (what === 'send') { r.events.push({ type: parts[7], sender: me, content: body(), origin_server_ts: Date.now() }); return send(200, { event_id: id() }); }
    if (what === 'leave') { r.joined.delete(me); return send(200, {}); }
    return no(404, 'M_UNRECOGNIZED', 'no route');
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, users, rooms, media, log, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) })));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) standin({ port: Number(process.argv[2]) || 8863 }).then((s) => console.log('stand-in at', s.url));
