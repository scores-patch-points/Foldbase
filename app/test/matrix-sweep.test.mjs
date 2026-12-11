// the nightly cleanup of the Matrix server (deploy/matrix/sweep.py): it removes old throwaway accounts and what they made, and nothing else
import { test, after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path'; import { spawn, spawnSync } from 'node:child_process';
const SWEEP = new URL('../deploy/matrix/sweep.py', import.meta.url).pathname, HOUR = 3600 * 1000, NOW = Date.now(), servers = new Set(); after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });
const py = spawnSync('python3', ['--version']).status === 0;
// a fake admin API: accounts (name, creation time, admin) and rooms (name, creator, members); every call that changes anything is logged
async function fake({ users, rooms, joined }) {
  const log = []; const gone = new Set(); const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname); let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); }; if (req.headers.authorization !== 'Bearer test-token') return send(401, { errcode: 'M_UNKNOWN_TOKEN' });
      if (req.method === 'GET' && p === '/_synapse/admin/v2/users') return send(200, { users: users.filter((x) => !gone.has(x.name)).map((x) => ({ name: x.name, creation_ts: x.age === undefined ? NOW : NOW - x.age * HOUR, admin: !!x.admin, deactivated: false })), total: users.length });
      let m; if ((m = /^\/_synapse\/admin\/v1\/users\/(.+)\/joined_rooms$/.exec(p))) return send(200, { joined_rooms: joined[m[1]] || [] });
      if ((m = /^\/_synapse\/admin\/v1\/rooms\/(.+)$/.exec(p)) && req.method === 'GET') return send(200, rooms[m[1]] || {});
      if ((m = /^\/_synapse\/admin\/v2\/rooms\/(.+)$/.exec(p)) && req.method === 'DELETE') { log.push(['purge', m[1], JSON.parse(body || '{}')]); return send(200, { delete_id: 'x' }); }
      if ((m = /^\/_synapse\/admin\/v1\/users\/(.+)\/media$/.exec(p)) && req.method === 'DELETE') { const first = !log.some((l) => l[0] === 'media' && l[1] === m[1]); log.push(['media', m[1]]); return send(200, { deleted_media: first ? ['a'] : [], total: first ? 1 : 0 }); }
      if ((m = /^\/_synapse\/admin\/v1\/deactivate\/(.+)$/.exec(p)) && req.method === 'POST') { log.push(['deactivate', m[1], JSON.parse(body || '{}')]); gone.add(m[1]); return send(200, { id_server_unbind_result: 'no-support' }); }
      send(404, {});
    });
  }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); servers.add(s); return { port: s.address().port, log };
};
const run = async (port, extra = {}, flags = []) => { const cfg = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fb-sweep-')), 'sweep.json'); fs.writeFileSync(cfg, JSON.stringify({ base: `http://127.0.0.1:${port}`, token: 'test-token', server_name: 'foldbase.org', visitor_prefix: 'form-', ttl_hours: 168, max_per_run: 500, ...extra })); return new Promise((resolve) => { const c = spawn('python3', [SWEEP, cfg, ...flags]); let stdout = '', stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; }); c.on('close', (status) => resolve({ status, stdout, stderr })); }); };      // not spawnSync: the fake API lives in this process and must keep answering
const S = (n) => `@${n}:foldbase.org`;
const world = () => ({
  users: [{ name: S('form-old1'), age: 200 }, { name: S('form-old2'), age: 169 }, { name: S('form-young'), age: 10 }, { name: S('form-inbox'), age: 500 }, { name: S('admin-old'), age: 900, admin: true }, { name: S('alice'), age: 900 }, { name: '@form-x:other.org', age: 900 }, { name: S('form-adm'), age: 900, admin: true }],
  rooms: { '!reply1:foldbase.org': { name: 'form-reply:abc', creator: S('form-old1') }, '!own1:foldbase.org': { name: '', creator: S('form-old1') }, '!theirs:foldbase.org': { name: 'Chat', creator: S('alice') }, '!form:foldbase.org': { name: 'Form', creator: S('form-inbox') }, '!reply2:foldbase.org': { name: 'form-reply:def', creator: S('form-old2') }, '!formjoined:foldbase.org': { name: 'Form', creator: S('form-inbox') } },
  joined: { [S('form-old1')]: ['!reply1:foldbase.org', '!own1:foldbase.org', '!theirs:foldbase.org', '!form:foldbase.org'], [S('form-old2')]: ['!reply2:foldbase.org'], [S('form-inbox')]: ['!form:foldbase.org', '!reply1:foldbase.org'] },
});
test('it removes only throwaway accounts older than the time: erases them, purges the rooms they made, deletes their uploads', { skip: py ? false : 'python3 is not here' }, async () => {
  const f = await fake(world()); const r = await run(f.port); assert.equal(r.status, 0, r.stderr); const dead = f.log.filter((l) => l[0] === 'deactivate').map((l) => l[1]).sort();
  assert.deepEqual(dead, [S('form-old1'), S('form-old2')], 'the two old visitors, and no one else: not the young one, not the inbox, not admins, not accounts without the prefix or on another server'); assert.ok(f.log.filter((l) => l[0] === 'deactivate').every((l) => l[2].erase === true));
  assert.deepEqual(f.log.filter((l) => l[0] === 'purge').map((l) => l[1]).sort(), ['!own1:foldbase.org', '!reply1:foldbase.org', '!reply2:foldbase.org'], 'rooms they made or reply rooms; never another person\'s chat, never a form'); assert.ok(f.log.filter((l) => l[0] === 'purge').every((l) => l[2].purge === true && l[2].block === false));
  assert.equal(f.log.filter((l) => l[0] === 'media').length >= 2, true, 'uploads deleted for each'); assert.match(r.stdout, /swept 2 throwaway accounts, 3 rooms; kept 1 inboxes; 3 were older than 168 h/); assert.equal(/form-old/.test(r.stdout + r.stderr), false, 'account names are not printed');
});
test('an account that owns a form is an inbox and is kept however old; a dry run changes nothing; the number per run is capped; a wrong token changes nothing', { skip: py ? false : 'python3 is not here' }, async () => {
  const f = await fake(world()); const dry = await run(f.port, {}, ['--dry-run']); assert.equal(dry.status, 0); assert.equal(f.log.length, 0, 'nothing was changed'); assert.match(dry.stdout, /would sweep 2 throwaway accounts/);
  const g = await fake(world()); await run(g.port, { max_per_run: 1 }); assert.equal(g.log.filter((l) => l[0] === 'deactivate').length <= 1, true, 'no more than the cap, counting an inbox as one of them');
  const h = await fake(world()); const bad = await run(h.port, { token: 'wrong' }); assert.notEqual(bad.status, 0); assert.equal(h.log.length, 0);
  const k = await fake(world()); const short = await run(k.port, { ttl_hours: 100000 }); assert.equal(k.log.length, 0); assert.match(short.stdout, /swept 0 throwaway accounts/);
});
