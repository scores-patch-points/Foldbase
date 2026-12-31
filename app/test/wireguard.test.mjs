// The person's own network end to end up to the administrator's part: real Foldbases over a real relay, three devices of one account, one a hub; and `require`, which refuses the other lines.
// What would show it wrong: two ends with different secrets; a device that only joined, or was put out, in anyone's plan; a card or key that a reader outside the list can open; `require` letting a relay login through.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as AS from '../keys/ins-pattern/account-store.mjs';
import { ownDevices } from '../browse-hops.mjs';
import * as W from '../hyphae/wire.mjs';
import { wireEnd, turnOn, turnOff, settings, planFile, requireWire, wireRequired, ONLY_WIRE } from '../hyphae/wire-end.mjs';
import { remoteEnd, remoteAsk, askNode, turnOn as remoteOn } from '../remote-end.mjs';
import { run } from '../wireguard.mjs';
import { install, uninstall, parts, unitText } from '../hyphae/wire-root.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), closers = []; after(async () => { for (const c of closers.reverse()) await c(); });
const folder = () => { const d = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'wg-')); closers.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
process.env.FOLDBASE_WIREGUARD_ONLY_FILE = path.join(folder(), 'only.json');   // never this person's own
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); closers.push(() => s.close()); return s; };
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const planOf = (E) => JSON.parse(fs.readFileSync(planFile(E.dir), 'utf8'));

test('three devices of one account find each other through the sealed list; one put out is out of every plan', { timeout: 120_000 }, async () => {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close()); const routes = [`relay:${relay.url}`];
  const desk = await open(), link = await desk.share({ routes, edit: true }), hub = await open({ join: link }), lap = await open({ join: link }), all = [desk, hub, lap]; await sync(...all);
  AS.createAccount(desk); await sync(...all); for (const d of [hub, lap]) AS.offerJoin(d); await sync(...all);
  for (const d of [hub, lap]) { assert.equal(await desk.verifyMember(d.devicePub, await d.myCode()), true); desk.markMine(d.devicePub); } AS.sponsorJoins(desk); await sync(...all);
  const acct = AS.stateOf(desk).acct, relays = []; let ready = false;
  const ends = all.map((space, i) => {
    const dir = folder(), set = []; if (i === 0) turnOn(dir, { open: ['22'] });   // the laptop's was never touched: it joins by itself
    const E = wireEnd({ dir, space, acct: () => acct, ready: () => ready, own: () => ownDevices(AS.devices(space)), lan: () => [`192.168.1.${10 + i}`], lookMs: 1e9, relay: { set: async (p) => { set.length = 0; set.push(...p); }, state: () => [], close: async () => {} } }); closers.push(() => E.stop()); relays.push(set); return { ...E, dir, space };
  });
  // before the administrator's part is there: nothing is said and no plan, with its keys, lies about
  for (const E of ends) await E.look(); await sync(...all); assert.deepEqual([...desk.ownRead().keys()].filter((k) => k.startsWith('wire')), []); for (const E of ends) assert.equal(fs.existsSync(planFile(E.dir)), false);
  ready = true; turnOn(ends[1].dir, { hub: '192.0.2.9' });
  for (let i = 0; i < 3; i++) { for (const E of ends) await E.look(); await sync(...all); } for (const E of ends) await E.look();
  const [D, H, L] = ends, pd = planOf(D), pl = planOf(L), ph = planOf(H); assert.deepEqual([pd.open, pl.open], [['22'], []]); for (const p of [pd, pl, ph]) { assert.equal(W.planProblem(p), null); assert.equal(p.peers.length, 2); }
  const peer = (p, s) => p.peers.find((q) => q.device === s.devicePub);
  assert.equal(peer(pd, lap).secret, peer(pl, desk).secret); assert.notEqual(peer(pd, lap).secret, peer(pd, hub).secret); assert.equal(peer(pd, lap).address, pl.address); assert.equal(fs.statSync(planFile(D.dir)).mode & 0o77, 0);
  assert.deepEqual(peer(pd, hub).turns, [['192.0.2.9:51820']]); assert.equal(peer(pd, lap).turns[1][0], peer(pl, desk).turns[1][0]); assert.equal(relays[1].length, 1); assert.deepEqual([...relays[1][0].keys].sort(), [peer(ph, desk).key, peer(ph, lap).key].sort());
  // nothing more is written while nothing changes
  const n = desk.raw().length; await D.look(); await D.look(); assert.equal(desk.raw().length, n);
  // one of the person's devices cannot speak for another
  const forged = { ...lap.ownRead().get(W.cardName(desk.devicePub)), wg: peer(pd, hub).key }; await lap.ownSay(W.cardName(desk.devicePub), forged); await sync(...all); await H.look(); assert.ok(!peer(planOf(H), desk));
  await D.look(); await sync(...all); await H.look(); assert.equal(peer(planOf(H), desk).key, peer(ph, desk).key, 'and is put right by the one it was said of');
  // somebody else comes in. One who holds the whole log and is not the person's device reads none of it
  const guest = await open({ join: link }); await sync(...all, guest); for (const E of ends) await E.look(); assert.equal(planOf(L).peers.length, 2, 'the network stays');
  assert.equal([...guest.ownRead().keys()].filter((k) => k.startsWith('wire:')).length, 0); const seen = JSON.stringify(guest.raw().map((e) => e.body)); assert.ok(!seen.includes('192.0.2.9') && !seen.includes(peer(pd, lap).key));
  // a device that joined may now not write to the list, and still
  // put out: gone from the others at the next look, and its own tunnel closes
  AS.revokeDevice(desk, lap.devicePub); await sync(...all); for (const E of ends) await E.look();
  assert.ok(!peer(planOf(D), lap) && !peer(planOf(H), lap)); assert.ok(peer(planOf(D), hub)); assert.deepEqual(planOf(L), { v: 1, on: false }); assert.equal(relays[1].length, 0);
  turnOff(D.dir); await D.look(); assert.deepEqual(planOf(D), { v: 1, on: false }); await H.stop(); assert.deepEqual(planOf(H), { v: 1, on: false });
});

test('settings: on with nothing let in; off if said, or if what was said cannot be read', () => {
  const dir = folder(); assert.deepEqual(settings(dir), { on: true, open: [], hub: null, listen: 51820 }); turnOff(dir); assert.equal(settings(dir).on, false); for (const t of ['', '{', '{"on":true}', '{"on":true,"open":["22;id"],"hub":null,"listen":51820}', '{"on":"yes","open":[],"hub":null,"listen":51820}']) { fs.writeFileSync(path.join(dir, 'wireguard.json'), t); assert.equal(settings(dir).on, false, t); }
  for (const o of [{ open: ['x'] }, { open: ['0'] }, { hub: '-h' }, { hub: 'a b' }, { listen: 0 }, { hub: '192.0.2.1', listen: 51821 }]) assert.throws(() => turnOn(dir, o), undefined, JSON.stringify(o));
});

test('require: not so unless said, and a damaged file counts as yes', async () => {
  const file = path.join(folder(), 'only.json'); assert.equal(wireRequired(file), false); requireWire(true, file); assert.equal(wireRequired(file), true); requireWire(false, file); assert.equal(wireRequired(file), false);
  for (const t of ['', '{', 'null', '{}', '{"required":"no"}']) { fs.writeFileSync(file, t); assert.equal(wireRequired(file), true, t); }
  const dir = folder(), said = [], cli = (...a) => run([...a, '--dir', dir], (t) => said.push(t)); await cli('require', 'on'); assert.equal(wireRequired(), true); assert.match(said.at(-1), /or not at all\.$/); await cli('off'); assert.match(said.at(-1), /cannot log in at all/); await cli('require', 'off'); assert.equal(wireRequired(), false);
  await cli('on', '--open', '22,53/udp', '--hub', '192.0.2.1'); assert.deepEqual(settings(dir), { on: true, open: ['22', '53/udp'], hub: '192.0.2.1', listen: 51820 }); await assert.rejects(cli('on', '--opne', '22')); await assert.rejects(cli('require', 'maybe'));
});

test('required: a login by relay is refused where it is asked for and where it would arrive', async () => {
  const dir = folder(), pub = 'a'.repeat(64), me = 'b'.repeat(64), devices = () => [{ pub, name: 'desk', status: 'active' }, { pub: me, name: 'lap', self: true, status: 'active' }]; let only = true, lines = 0;
  class WS { constructor() { lines++; setTimeout(() => { this.onerror?.(); this.onclose?.(); }, 5); } send() {} close() {} }
  const base = { dir, relay: 'ws://127.0.0.1:1/', acct: 'c'.repeat(64), me, sign: () => '', own: () => [pub, me], WS, wireOnly: () => only };
  const ask = await remoteAsk({ ...base, devices }); closers.push(() => ask.stop()); await assert.rejects(askNode(dir, { device: 'desk', way: 'ssh' }), new RegExp(ONLY_WIRE)); assert.equal(lines, 0);
  remoteOn(dir, ['ssh']); const end = remoteEnd({ ...base, lookMs: 1e9 }); closers.push(() => end.stop()); await new Promise((r) => setTimeout(r, 50)); assert.equal(lines, 0, 'it does not even wait at the relay');
  only = false; end.look(); await new Promise((r) => setTimeout(r, 50)); assert.ok(lines > 0, 'and does when it is not required');
});

test('install: a whole copy that runs by itself, started by the system, and nothing left after', async () => {
  const root = folder(), at = { home: path.join(root, 'lib'), unit: path.join(root, 'u.service'), plist: path.join(root, 'p.plist') }, said = [], run2 = async (c, a) => { said.push([c, ...a].join(' ')); return ''; };
  await install({ plan: '/home/me/.foldbase/x y/wireguard-plan.json', node: '/usr/bin/node', platform: 'linux', run: run2, at }); assert.ok(said.includes('systemctl enable --now hyphae-wire.service')); assert.match(fs.readFileSync(at.unit, 'utf8'), /ExecStart="\/usr\/bin\/node" ".*wire-root\.mjs" "\/home\/me\/\.foldbase\/x y\/wireguard-plan\.json"/);
  const { spawnSync } = await import('node:child_process'), r = spawnSync(process.execPath, [path.join(at.home, 'hyphae/wire-root.mjs'), '/nowhere'], { encoding: 'utf8' }); assert.match(r.stderr, /needs an administrator/, r.stderr);   // it loads whole, from there
  assert.ok(parts().length < 40 && !parts().includes('engine.mjs')); for (const p of ['/a"b', '/a%b', '/a\nb', 'a']) assert.throws(() => unitText('/usr/bin/node', p));
  await uninstall({ platform: 'linux', run: run2, at }); assert.deepEqual(fs.readdirSync(root), []);
  await install({ plan: '/Users/me/p.json', node: '/opt/homebrew/bin/node', platform: 'darwin', run: run2, at }); assert.ok(said.includes(`launchctl bootstrap system ${at.plist}`)); await uninstall({ platform: 'darwin', run: run2, at }); assert.deepEqual(fs.readdirSync(root), []);
  await assert.rejects(install({ plan: '/p', platform: 'linux', run: async () => { throw new Error('wg is not installed'); }, at }), /not installed/); assert.deepEqual(fs.readdirSync(root), []);
});
