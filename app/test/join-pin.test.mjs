// The pin in the join link (PQ-FOLD-2026-12-22.md): a link carries the id of the invite entry its maker wrote, and the joining device reports whether the history it holds contains that entry with everything under
// it. Written BEFORE the engine change (red first). EXPLORATORY: real engines over a real in-process relay, one machine. What a verified pin means: the history up to that entry is the one the link's maker had. What it
// does NOT mean: anything about entries after it, or about the link's maker (a link given by an attacker pins the attacker's history).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, joinLink } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'pin', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (all, rounds = 4) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const hex64 = (c) => c.repeat(64);

async function founder() {
  relay ||= await startRelay({ port: 0 });
  const F = await open(); say(F, 'start'); say(F, 'second'); say(F, 'third');
  await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  return { F, routes: [`relay:${relay.url}`] };
}

test('PIN-LINK a: a link carries the pin through both layouts, and a link without one parses as before', () => {
  const base = { space: 'pin', routes: ['relay:http://x'], key: hex64('1'), root: hex64('2') };
  const inv = (g = 'guest.*') => `pharos-invite:1:${Buffer.from(JSON.stringify({ log: 'pin', seed: hex64('3'), pub: hex64('4'), writer: g, scope: ['*'], rights: ['read', 'write'], until: null })).toString('base64url')}`;
  const pin = hex64('a');
  const withPin = parseJoin(joinLink({ ...base, invite: inv(), pin })), without = parseJoin(joinLink({ ...base, invite: inv() }));
  assert.equal(withPin.pin, pin); assert.equal(without.pin, undefined);
  const both = parseJoin(joinLink({ ...base, invite: inv(), name: 'Kit', eras: [], pin }));
  assert.equal(both.pin, pin); assert.equal(both.name, 'Kit', 'the name still travels beside it');
  const odd = parseJoin(joinLink({ ...base, invite: inv('someone.else'), pin }));   // a link that does not fit the compact layout is JSON: it carries the pin too
  assert.equal(odd.pin, pin);
});
test('PIN-LINK b: a malformed pin makes the link refused, and the pin adds a fixed, small number of characters', () => {
  const base = { space: 'pin', routes: ['relay:http://x'], key: hex64('1'), root: hex64('2') };
  const inv = `pharos-invite:1:${Buffer.from(JSON.stringify({ log: 'pin', seed: hex64('3'), pub: hex64('4'), writer: 'guest.*', scope: ['*'], rights: ['read', 'write'], until: null })).toString('base64url')}`;
  for (const bad of ['xyz', hex64('a').slice(1), hex64('G'), 7]) assert.throws(() => joinLink({ ...base, invite: inv, pin: bad }), /pin/i, `${String(bad).slice(0, 8)} refused when making`);
  const a = joinLink({ ...base, invite: inv }), b = joinLink({ ...base, invite: inv, pin: hex64('a') });
  const grew = b.length - a.length;
  assert.ok(grew > 40 && grew <= 100, `the pin added ${grew} characters (a 32-byte id is 43 in base64url, plus the list punctuation)`);
});
test('PIN-LINK c: a device link carries the id of the entry that was written for it, and that entry is in the founder\'s log', async () => {
  const { F, routes } = await founder();
  const link = await F.deviceLink({ routes, name: 'Kit\u2019s laptop' }), j = parseJoin(link);
  assert.match(j.pin, /^[0-9a-f]{64}$/);
  assert.ok(F.view().some((e) => e.id === j.pin) || F._handle && (await import('../vendor/pharos/core.mjs')).entries(F._handle).some((e) => e.id === j.pin), 'the pinned entry is one the founder holds');
});
test('PIN-LINK d: a joining device is pending until the history arrives, then verified; and the report says which', async () => {
  const { F, routes } = await founder(); const link = await F.deviceLink({ routes, name: 'Kit\u2019s laptop' });
  const G = await open({ join: link });
  assert.equal(G.report().share.pin.state, 'pending', 'nothing has arrived yet: nothing is claimed');
  await sync([G, F, G, F]);
  const r = G.report().share.pin; assert.equal(r.state, 'verified'); assert.equal(r.id, parseJoin(link).pin);
  assert.ok(G.view().some((e) => e.op === 'ws+' && e.body.name === 'third'), 'control: the history really did arrive');
});
test('PIN-LINK e: a link whose pin names an entry that does not exist stays pending after the history has arrived (a forged or rewritten history never verifies)', async () => {
  const { F, routes } = await founder(); const link = await F.deviceLink({ routes, name: 'Kit\u2019s laptop' });
  const real = parseJoin(link), fake = joinLink({ space: real.space, routes: real.routes, key: real.key, root: real.root, invite: real.invite, name: real.name, pin: hex64('f') });
  const G = await open({ join: fake }); await sync([G, F, G, F]);
  assert.ok(G.view().some((e) => e.op === 'ws+' && e.body.name === 'third'), 'control: the history arrived');
  assert.equal(G.report().share.pin.state, 'pending');
});
test('PIN-LINK f: a link with no pin reports none, and a device that made the space has none', async () => {
  const { F, routes } = await founder(); const link = await F.share({ routes }), G = await open({ join: link }); await sync([G, F, G, F]);
  assert.equal(G.report().share.pin, undefined); assert.equal(F.report().share.pin, undefined);
});
