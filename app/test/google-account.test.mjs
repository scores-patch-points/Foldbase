// One Google account, all my devices (google-account.mjs, account-store.mjs vouch): real spaces over a real relay, and a stand-in for Drive's private folder.
// What would show it wrong: a device ending a merge without a space the account lists; a space listed twice; a wrong passphrase adding to the account;
// anything readable in Drive; an account nobody allowed being let in; a device added to "My devices" without the secret, with another device's voucher, or
// again after it was taken out.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as H from '../hyphae/index.mjs';
import { driveCarrier } from '../gdrive.mjs';
import * as R from '../recovery.mjs';
import * as G from '../google-account.mjs';
import { setRule } from '../rules-space.mjs';
import { createAccount, stateOf, sponsorJoins, vouch, approveVouched, revokeDevice } from '../account-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const spaces = [], servers = [], relays = [];
after(async () => { for (const s of spaces) try { s.close(); } catch (e) { /* closed */ } for (const s of servers) { s.closeAllConnections(); s.close(); } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Work', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return `relay:${r.url}`; };

/** one Google account: its private Drive folder and who it says is signed in */
async function drive(email = 'someone@example.com') {
  const files = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); if (req.headers.authorization !== 'Bearer ok') { res.writeHead(401); return res.end(); }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (u.pathname === '/drive/v3/about') return json({ user: { emailAddress: email } });
      if (u.pathname === '/drive/v3/files/appDataFolder') return json({ id: 'folder' });
      if (req.method === 'GET' && u.pathname === '/drive/v3/files') return json({ files: files.map((f, i) => ({ id: String(i), name: f.name })) });
      const one = /^\/drive\/v3\/files\/(\d+)$/.exec(u.pathname);
      if (req.method === 'GET' && one) { res.writeHead(200); return res.end(files[+one[1]].body); }
      if (req.method === 'POST') {
        const all = Buffer.concat(chunks), edge = Buffer.from(`--${/boundary=(.+)$/.exec(req.headers['content-type'])[1]}`);
        const a = all.indexOf('\r\n\r\n') + 4, meta = JSON.parse(all.subarray(a, all.indexOf(edge, a) - 2)), b = all.indexOf('\r\n\r\n', all.indexOf(edge, a)) + 4;
        files.push({ name: meta.name, body: Buffer.from(all.subarray(b, all.lastIndexOf(edge) - 2)) }); return json({ id: String(files.length - 1) });
      }
      res.writeHead(404); res.end();
    });
  });
  servers.push(server); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${server.address().port}`;
  return { api, files, car: () => driveCarrier('1-a.apps.googleusercontent.com', { token: () => 'ok', api, fresh: 0 }) };
}
const held = async (s, label, route) => ({ id: s.rootPub, link: await s.ownLink({ routes: [route] }), label, role: 'Administrator' });
const PASS = 'one passphrase for all of them';

test('an address is one address however Gmail is written, and only an allowed account gets in', async () => {
  assert.equal(G.plainAddress(' Some.One+x@GoogleMail.com '), 'someone@gmail.com');
  assert.equal(G.plainAddress('a.b@work.example'), 'a.b@work.example', 'dots matter anywhere else');
  assert.ok(G.OWNERS.every((h) => h.length === 64), 'only digests are kept');
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('someone@gmail.com')))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const D = await drive('Some.One@gmail.com');
  assert.equal(await G.allowed('ok', { api: D.api, owners: [digest] }), true);
  assert.equal(await G.allowed('ok', { api: D.api }), false, 'not the owner of this copy');
  await assert.rejects(G.allowed('stale', { api: D.api, owners: [digest] }), /401/);
});

test('two devices with a space each: after each signs in, the account lists both and each is handed the other\'s', async () => {
  const route = await relay(), D = await drive();
  const A = await open(), B2 = await open(); A.append('ws+', { id: 'a', name: 'SECRET-NAME from A' }); B2.append('ws+', { id: 'b', name: 'SECRET-NAME from B' });
  const a = await held(A, 'Mac', route), b = await held(B2, 'Phone', route);
  const first = await G.merge({ carrier: D.car(), passphrase: PASS, held: [a] });
  assert.deepEqual([first.saved, first.open.length, first.account], [['Mac'], 0, null]);
  const second = await G.merge({ carrier: D.car(), passphrase: PASS, held: [b] });
  assert.deepEqual([second.saved, second.open.map((e) => e.label)], [['Phone'], ['Mac']]);
  const onB = await open({ join: second.open[0].link }); await onB.syncOnce(); await onB.syncOnce();
  assert.ok(onB.view().some((e) => e.body && e.body.name === 'SECRET-NAME from A'), 'what was handed over opens and has the data');
  assert.equal(onB.rootPub, A.rootPub, 'and it is the same space, not a copy');
  const again = await G.merge({ carrier: D.car(), passphrase: PASS, held: [a] });
  assert.deepEqual([again.saved, again.open.map((e) => e.label)], [[], ['Phone']]);
  const both = await G.merge({ carrier: D.car(), passphrase: PASS, held: [a, { id: B2.rootPub, link: null, label: 'Phone', role: 'Member' }] });
  assert.deepEqual([both.saved, both.open.length], [[], 0], 'what a device has is not handed to it again, whether or not it may make the link');
  const waiting = await G.merge({ carrier: D.car(), passphrase: PASS, held: [a], holdBack: ['Work'] });
  assert.equal(waiting.open.length, 0, 'a space locked on this device is not opened a second time');
  assert.equal(D.files.length, 2, 'one entry for each space, however often a device signs in');
  const bytes = Buffer.concat(D.files.map((f) => f.body));
  for (const secret of ['SECRET-NAME', 'Phone', 'eodb-join']) assert.ok(!bytes.includes(secret), `Drive holds nothing readable: ${secret}`);
});

test('the link kept for your own devices writes even where the space\'s rule lets a newcomer only look, and ends with sharing', async () => {
  const route = await relay(), A = await open(); await setRule(A, 'add', 'founder');
  const other = await open({ join: await A.share({ routes: [route] }) }), link = await A.ownLink(), mine = await open({ join: link });
  const sync = async () => { for (let i = 0; i < 3; i++) for (const s of [A, other, mine]) await s.syncOnce(); };
  await sync();
  assert.equal(other.mirror, true, 'the control: a link for someone else only looks'); assert.equal(mine.mirror, false);
  mine.append('ws+', { id: 'x', name: 'written on my other device' }); await sync();
  assert.ok(A.view().some((e) => e.body && e.body.name === 'written on my other device'));
  assert.equal(await A.ownLink(), link, 'the same link each time');
  await assert.rejects(mine.ownLink(), (e) => e.code === 'NOT_FOUNDER');
  await A.unshare(); assert.notEqual(await A.ownLink({ routes: [route] }), link, 'a new one after sharing was stopped');
});

test('a wrong passphrase opens nothing and adds nothing', async () => {
  const route = await relay(), D = await drive(), A = await open(), C = await open();
  await G.merge({ carrier: D.car(), passphrase: PASS, held: [await held(A, 'Mac', route)] });
  await assert.rejects(G.merge({ carrier: D.car(), passphrase: 'not the passphrase', held: [await held(C, 'Other', route)] }), /did not open/);
  assert.equal(D.files.length, 1);
});

test('the list of devices is kept in the account apart from the spaces, and the first one kept is the one everyone uses', async () => {
  const route = await relay(), D = await drive(), one = await open(), two = await open();
  const s1 = await G.saveAccount(D.car(), PASS, await one.share({ routes: [route] }));
  await new Promise((r) => setTimeout(r, 5));
  await G.saveAccount(D.car(), PASS, await two.share({ routes: [route] }));
  const got = await G.merge({ carrier: D.car(), passphrase: PASS });
  assert.equal(G.rootOf(got.account.link), one.rootPub); assert.equal(got.account.approve, s1); assert.equal(s1.length, 64);
  assert.equal(got.open.length, 0, 'it is not a space to open');
  assert.equal((await R.openAll(D.car(), PASS)).entries.filter((e) => e.role === G.ACCOUNT_ROLE).length, 2);
});

test('a device that holds the secret is added with no code compared; without it, or with another\'s voucher, it is not', async () => {
  const route = await relay(), D1 = await open(), link = await D1.share({ routes: [route] });
  createAccount(D1); await D1.settle();
  const D2 = await open({ join: link }), D3 = await open({ join: link });
  const sync = async () => { for (let i = 0; i < 3; i++) for (const s of [D1, D2, D3]) await s.syncOnce(); };
  await sync();
  assert.ok((await vouch(D2, 'the secret')).length === 1); assert.deepEqual(await vouch(D2, 'the secret'), [], 'once');
  await vouch(D3, 'a guess'); await sync();
  assert.deepEqual(await approveVouched(D1, 'another secret'), []);
  // D3 copies D2's voucher onto its own agreement
  const theirs = D3.view().filter((e) => e.op === 'acct-join+').map((e) => e.body).find((b) => b.node === D2.devicePub);
  const own = D3.view().filter((e) => e.op === 'acct-join+').map((e) => e.body).find((b) => b.node === D3.devicePub);
  D3.append('acct-join+', { ...own, vouch: theirs.vouch }); await sync();
  assert.deepEqual(await approveVouched(D1, 'the secret'), [D2.devicePub]);
  assert.deepEqual(sponsorJoins(D1), [D2.devicePub]); await sync();
  assert.deepEqual(new Set(H.activeNodes(stateOf(D2))), new Set([D1.devicePub, D2.devicePub]));
  assert.ok(!stateOf(D1).nodes.has(D3.devicePub), 'the copied voucher added nobody');
  assert.deepEqual(await approveVouched(D2, 'the secret'), [], 'only the device that made the list marks anyone');
  revokeDevice(D1, D2.devicePub); D1.markMine(D2.devicePub, false); await sync();
  assert.deepEqual(await approveVouched(D1, 'the secret'), [], 'a device taken out stays out'); assert.deepEqual(sponsorJoins(D1), []);
});
