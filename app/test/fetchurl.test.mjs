// Bringing a web address in as a file, and following a calendar by its address: private addresses are refused, redirects are checked at every step, size and
// type are kept honest, and a followed calendar keeps up with its feed (what the feed drops is withdrawn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchUrl, isPrivate, pinnedFetch } from '../fetchurl.mjs';
import { pimPass, syncSubs, takeUrls, saveConfig } from '../pim.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const servers = [], spaces = [], dirs = [];
test.after(async () => { for (const s of spaces) s.close(); for (const s of servers) s.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const serve = (handler) => new Promise((res) => { const s = http.createServer(handler); servers.push(s); s.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${s.address().port}`)); });
const open = async () => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); spaces.push(s); return s; };
const ics = (events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.map(([uid, title, day]) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;VALUE=DATE:${day}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;
const ops = (s, op) => s.view().filter((e) => e.op === op);

test('1. addresses inside a machine or its network are never fetched, however they are written or redirected', async () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(isPrivate(a), true, a);
  for (const a of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPrivate(a), false, a);
  const base = await serve((q, r) => { r.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }); r.end(); });
  await assert.rejects(fetchUrl(base + '/x'), /private network/); await assert.rejects(fetchUrl('http://localhost:1/x'), /private network/); await assert.rejects(fetchUrl('file:///etc/passwd'), /only web addresses/); await assert.rejects(fetchUrl('http://user:pw@example.com/'), /sign-in/);
  await assert.rejects(fetchUrl('nonsense'), /not a web address/);
  await assert.rejects(fetchUrl('http://93.184.216.34/', { fetch: async () => ({ status: 302, ok: false, headers: new Headers({ location: 'http://10.0.0.1/' }) }) }), /private network/, 'a public address that redirects inside is stopped at the second step');
});

test('1b. IPv4 written inside IPv6 is judged as that IPv4, and a name is checked again when it is dialled', async () => {
  for (const a of ['::ffff:7f00:1', '::ffff:a00:1', '::ffff:c0a8:1', '64:ff9b::7f00:1', '2002:7f00:1::', '::127.0.0.1', '198.18.0.1', '192.0.0.8', 'fec0::1', 'ff02::1', '2001:db8::1', '2001::1', 'fe80::1%en0']) assert.equal(isPrivate(a), true, a);
  for (const a of ['::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1']) assert.equal(isPrivate(a), false, a);
  const base = await serve((q, r) => { r.writeHead(200, { 'content-type': 'text/plain' }); r.end('INSIDE'); }), port = new URL(base).port;
  await assert.rejects(fetchUrl(`http://[::ffff:127.0.0.1]:${port}/`), /private network/); await assert.rejects(fetchUrl(`http://[::ffff:7f00:1]:${port}/`), /private network/);
  // a name that looked public when checked, then private when dialled
  await assert.rejects(pinnedFetch(`http://rebind.example:${port}/`, {}, { lookup: async () => [{ address: '127.0.0.1', family: 4 }] }), /private network/);
  const ok = await pinnedFetch(`http://rebind.example:${port}/`, {}, { allowPrivate: true, lookup: async () => [{ address: '127.0.0.1', family: 4 }] });
  let t = ''; for await (const c of ok.body) t += c; assert.equal(t, 'INSIDE');
});

test('2. a file comes in with its name and type, a redirect is followed, and one that is too large is refused', async () => {
  const base = await serve((q, r) => {
    if (q.url === '/go') { r.writeHead(302, { location: '/docs/report%20one.pdf' }); return r.end(); }
    if (q.url === '/docs/report%20one.pdf') { r.writeHead(200, { 'content-type': 'application/pdf' }); return r.end(Buffer.from('%PDF-1.4 hi')); }
    if (q.url === '/dl') { r.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="table 1.csv"' }); return r.end('a,b\n1,2\n'); }
    if (q.url === '/page') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<p>hi</p>'); }
    if (q.url === '/big') { r.writeHead(200, { 'content-length': String(99 * 1048576) }); return r.end(); }
    r.writeHead(404); r.end();
  });
  const o = { allowPrivate: true };
  let r = await fetchUrl(base + '/go', o); assert.deepEqual([r.name, r.type, new TextDecoder().decode(r.bytes)], ['report one.pdf', 'application/pdf', '%PDF-1.4 hi']);
  r = await fetchUrl(base + '/dl', o); assert.deepEqual([r.name, r.type], ['table 1.csv', 'text/csv']);
  r = await fetchUrl(base + '/page', o); assert.equal(r.name, 'page.html'); await assert.rejects(fetchUrl(base + '/big', o), /larger than/); await assert.rejects(fetchUrl(base + '/none', o), /answered 404/);
});

test('3. a link the space asks for is fetched by the helper, stored as a file with its place, and a failure is reported on the request', async () => {
  const base = await serve((q, r) => { if (q.url === '/a.txt') { r.writeHead(200, { 'content-type': 'text/plain' }); return r.end('hello from the web'); } r.writeHead(500); r.end(); });
  const s = await open(), deps = { fetchOpts: { allowPrivate: true }, fetchUrl };
  s.append('url-in+', { id: 'u1', url: base + '/a.txt', ws: 'w1', folder: 'fld1' }); s.append('url-in+', { id: 'u2', url: base + '/bad', ws: 'w1', folder: null });
  const r = await takeUrls(s, deps, 100); assert.deepEqual(r, { got: 1, failed: 1 });
  const f = ops(s, 'file+')[0].body; assert.deepEqual([f.name, f.type, f.size, f.url], ['a.txt', 'text/plain', 18, base + '/a.txt']); assert.equal(new TextDecoder().decode(s.blobs.get(f.hash).bytes), 'hello from the web');
  assert.deepEqual(ops(s, 'in=')[0].body, { ref: f.hash, sec: 'files', folder: 'fld1' });
  const done = ops(s, 'pim-done+'); assert.equal(done.find((e) => e.body.of === 'u1').body.ok, true); assert.match(done.find((e) => e.body.of === 'u2').body.err, /500/);
  assert.deepEqual(await takeUrls(s, deps, 100), { got: 0, failed: 0 }, 'each request once');
});

test('4. a followed calendar is read, kept up to date, and loses what its feed drops', async () => {
  let feed = ics([['a', 'Spring Day', '20270320'], ['b', 'Summer Day', '20270621']]);
  const base = await serve((q, r) => { r.writeHead(200, { 'content-type': 'text/calendar' }); r.end(feed); });
  const s = await open(), state = {}, deps = { fetchOpts: { allowPrivate: true }, fetchUrl, subMs: 0 };
  s.append('calsrc+', { id: 'hol', kind: 'ics', name: 'Holidays', url: base.replace('http:', 'webcal:') + '/h.ics', color: '#2a7' });
  assert.deepEqual(await syncSubs(s, state, deps), { events: 2 }); assert.deepEqual(await syncSubs(s, state, deps), { events: 0 }, 'nothing new, nothing written');
  assert.deepEqual(ops(s, 'cal+').map((e) => [e.body.title, e.body.src, e.body.cal]).sort(), [['Spring Day', 'hol', 'Holidays'], ['Summer Day', 'hol', 'Holidays']]);
  feed = ics([['a', 'Spring Day', '20270320'], ['c', 'Autumn Day', '20270923']]); await syncSubs(s, state, deps);
  const gone = new Set(ops(s, 'retract').map((e) => e.body.of)), live = ops(s, 'cal+').filter((e) => !gone.has(e.id)).map((e) => e.body.title).sort(); assert.deepEqual(live, ['Autumn Day', 'Spring Day']);
  assert.equal(ops(s, 'pim-acct=').at(-1).body.sub, true);
  const bad = await open(); bad.append('calsrc+', { id: 'x', kind: 'ics', name: 'Broken', url: 'http://localhost:1/x.ics' }); await syncSubs(bad, {}, { fetchUrl, subMs: 0 });
  const st = ops(bad, 'pim-acct=').at(-1).body; assert.equal(st.ok, false); assert.match(st.err, /private network/);
});
