// THE GATE FOR THE REPAIR LADDER: a relay that takes writes and never shows them is re-fed far less; a relay that works is not held back at all; a piece a relay really lost is re-sent at
// once; a slow relay is not punished; a recovered one catches up; a sync someone asked for is always full. Real engines, real relays, every route call counted.
// Exploratory: small invented scenarios, no real traffic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { CEILING } from '../commons-pace.mjs';
import { memoryCarrier } from '../vendor/pharos/carrier.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];

// route calls, counted per space and per route. `hole(uri)`: takes writes, lists none. `late(uri)`: shows a name only after `lateBy` of its own listings.
function counting({ hole = () => false, late = () => 0 } = {}) {
  const calls = {}, at = new Map();
  const adapters = { relay: (uri, spaceKey) => {
    const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }), n = (calls[uri] ||= { list: 0, get: 0, put: 0 }); let lists = 0;
    return { list: async () => { n.list++; lists++; const r = await c.list(); if (hole(uri)) return []; const k = late(uri); return k ? r.filter((x) => { const t = at.get(uri + '|' + x); return t === undefined || lists - t >= k; }) : r; },
      get: async (x) => { n.get++; return c.get(x); }, putNew: async (x, b) => { n.put++; const r = await c.putNew(x, b); if (!at.has(uri + '|' + x)) at.set(uri + '|' + x, lists); return r; } };
  } };
  return { calls, adapters, total: () => Object.values(calls).reduce((s, n) => s + n.list + n.get + n.put, 0), of: (u) => calls[u] || { list: 0, get: 0, put: 0 } };
}
const values = (sp) => sp.view().filter((x) => x.op === 'cell=').map((x) => x.body.v).sort();
const write = (sp, v) => {   // each in a row of its own: one that somebody else wrote is changed by nobody but them (whose.mjs)
  const rid = sp.role === 'guest' ? 'r2' : 'r1'; if (rid === 'r2' && !sp.view().some((x) => x.op === 'row+' && x.body.id === rid)) sp.append('row+', { tb: 't1', id: rid, v: { f1: 'start' } });
  return sp.append('cell=', { tb: 't1', rid, fid: 'f1', v });
};

async function world({ repair = false, pace = false, commons = false, hole, late, live } = {}) {
  const rs = []; for (let i = 0; i < 2; i++) { const r = await startRelay({}); relays.push(r); rs.push(r); }
  const ca = counting({ hole, late }), cg = counting({ hole, late });
  const o = { holdEverything: true, name: 'eodb', cells, autosync: false, repair: repair || false, pace: pace || false, commons: commons || false };
  const A = await openSpace({ ...o, ...mk(), adapters: ca.adapters }); opened.push(A);
  for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: rs.map((r) => `relay:${r.url}`) }); await A.settle();
  const G = await openSpace({ ...o, ...mk(), adapters: cg.adapters, join: link, live }); opened.push(G);
  const mode = repair || pace ? { paced: true } : undefined;
  return { A, G, rs, uris: rs.map((r) => `relay:${r.url}`), ca, cg, mode, pass: (sp) => sp.syncOnce(mode), setHole: (f) => { holeFlag.f = f; } };
}
const holeFlag = { f: false };
const settle = async (w, n) => { for (let i = 0; i < n; i++) { await w.pass(w.A); await w.pass(w.G); } };
const resends = (w, uri) => w.ca.of(uri).put + w.cg.of(uri).put;

test('1. the ladder is OFF by default: nothing to read', async () => {
  const w = await world({}); assert.equal(w.A.repair(), null);
});

test('2. A RELAY THAT TAKES EVERY WRITE AND LISTS NONE is re-fed far less, and both devices still converge', async () => {
  const n = {};
  for (const repair of [false, true]) {
    let holeUri = null; const w = await world({ repair, hole: (u) => u === holeUri }); holeUri = w.uris[1];
    for (let i = 0; i < 3; i++) { write(w.A, `h${i}`); await w.pass(w.A); await w.pass(w.G); }
    await settle(w, 2 * CEILING); const before = resends(w, holeUri);
    for (let i = 0; i < 48; i++) { await w.pass(w.A); await w.pass(w.G); }
    n[repair] = resends(w, holeUri) - before; assert.deepEqual(values(w.A), values(w.G));
    if (repair) assert.equal(w.A.repair().find((r) => r.suspect) !== undefined, true, 'and the device notes the relay as suspect');
  }
  console.log(`# silent-drop relay, 48 quiet passes on two devices: full ${n.false} re-sends, laddered ${n.true}`);
  assert.ok(n.true * 4 <= n.false, `laddered ${n.true} vs full ${n.false}`);
});

test('3. RELAYS THAT WORK ARE NOT HELD BACK: the same final state, no relay noted as suspect, no send withheld', async () => {
  const out = {};
  for (const repair of [false, true]) {
    const w = await world({ repair });
    for (let i = 0; i < 12; i++) { write(w.A, `A${i}`); write(w.G, `G${i}`); await w.pass(w.A); await w.pass(w.G); }
    await settle(w, 2 * CEILING);
    out[repair] = { a: values(w.A), g: values(w.G), objects: w.rs.map((r) => r.store.size), suspect: repair ? w.A.repair().concat(w.G.repair()).some((r) => r.suspect) : false };
  }
  assert.deepEqual(out.true.a, out.false.a); assert.deepEqual(out.true.g, out.false.g); assert.equal(out.true.a.length, 24);
  // (the count of objects each relay holds is NOT compared between runs: batching shifts with timing under load; the final data is)
  assert.ok(out.true.objects.every((n) => n > 0), 'every relay holds something'); assert.equal(out.true.suspect, false);
});

test('4. A PIECE A RELAY REALLY LOST IS RE-SENT AT ONCE: the ladder never slows a real repair', async () => {
  const w = await world({ repair: true });
  await settle(w, 4); const before = new Set(w.rs[0].store.keys());
  write(w.G, 'from-G'); await w.pass(w.G); await settle(w, 2);   // G's piece is on both relays, and A has taken it in
  const gKeys = [...w.rs[0].store.keys()].filter((k) => !before.has(k)); assert.ok(gKeys.length >= 1, 'G wrote something');
  for (const k of gKeys) w.rs[0].store.delete(k);   // relay 0 loses G's piece
  let n = 0; while (gKeys.some((k) => !w.rs[0].store.has(k)) && n < 6) { await w.pass(w.A); n++; }
  assert.ok(gKeys.every((k) => w.rs[0].store.has(k)), 'the lost piece is back'); assert.ok(n <= 2, `took ${n} passes`);
});

test('5. A SLOW BUT HONEST RELAY (shows each name 3 listings late) is not punished: everything arrives and it is not left noted as suspect', async () => {
  let slow = null; const w = await world({ repair: true, late: (u) => (u === slow ? 3 : 0) }); slow = w.uris[1];
  for (let i = 0; i < 10; i++) { write(w.A, `s${i}`); await w.pass(w.A); await w.pass(w.G); }
  await settle(w, 3 * CEILING);
  assert.deepEqual(values(w.A), values(w.G)); assert.equal(values(w.G).length, 10);
  assert.equal(w.A.repair().concat(w.G.repair()).some((r) => r.suspect), false, 'once it caught up nothing is noted');
});

test('6. A RECOVERED RELAY IS FORGIVEN BY THE FACTS: once it lists what it holds, it is no longer noted, and a NEW write reaches it in the very pass it is made', async () => {
  let isHole = true, holeUri = null; const w = await world({ repair: true, hole: (u) => isHole && u === holeUri }); holeUri = w.uris[1];
  for (let i = 0; i < 6; i++) { write(w.A, `r${i}`); await w.pass(w.A); await w.pass(w.G); }
  await settle(w, 2 * CEILING); assert.ok(w.A.repair().some((r) => r.suspect), 'noted while it was refusing');
  isHole = false; let n = 0; const noted = () => w.A.repair().concat(w.G.repair()).some((r) => r.suspect);
  while (noted() && n < 3 * CEILING) { await w.pass(w.A); await w.pass(w.G); n++; }
  assert.equal(noted(), false, 'no longer noted'); assert.ok(n <= CEILING + 1, `forgiven after ${n} passes (ceiling ${CEILING})`);
  const before = w.rs[1].store.size; write(w.A, 'AFTER'); await w.pass(w.A);
  assert.ok(w.rs[1].store.size > before, 'the recovered relay took the new write in that very pass');
  let m = 0; while (!values(w.G).includes('AFTER') && m < CEILING + 2) { await w.pass(w.G); m++; }
  assert.ok(values(w.G).includes('AFTER') && m <= CEILING + 1, `the other device had it after ${m} passes`);
});

test('7. A SYNC SOMEONE ASKED FOR IS ALWAYS FULL: an explicit syncOnce() re-sends even to a relay the ladder is holding back', async () => {
  let holeUri = null; const w = await world({ repair: true, hole: (u) => u === holeUri }); holeUri = w.uris[1];
  for (let i = 0; i < 3; i++) { write(w.A, `x${i}`); await w.pass(w.A); await w.pass(w.G); }
  await settle(w, 2 * CEILING);
  let b = resends(w, holeUri); for (let i = 0; i < 12; i++) { await w.A.syncOnce({ paced: true }); await w.G.syncOnce({ paced: true }); } const laddered = resends(w, holeUri) - b;
  b = resends(w, holeUri); for (let i = 0; i < 12; i++) { await w.A.syncOnce(); await w.G.syncOnce(); } const asked = resends(w, holeUri) - b;
  assert.ok(asked >= 12, `an asked-for pass re-sent ${asked} times`); assert.ok(laddered * 4 <= asked, `laddered ${laddered} vs asked-for ${asked}`);
});

test('8. WITH PACING TOO: both together re-send no more than either alone, and the devices still converge', async () => {
  const n = {};
  for (const [name, opts] of [['pace', { pace: true }], ['ladder', { repair: true }], ['both', { pace: true, repair: true }]]) {
    let holeUri = null; const w = await world({ ...opts, hole: (u) => u === holeUri }); holeUri = w.uris[1];
    for (let i = 0; i < 3; i++) { write(w.A, `b${i}`); await w.pass(w.A); await w.pass(w.G); }
    await settle(w, 2 * CEILING); const before = resends(w, holeUri);
    for (let i = 0; i < 64; i++) { await w.pass(w.A); await w.pass(w.G); }
    n[name] = resends(w, holeUri) - before; assert.deepEqual(values(w.A), values(w.G));
  }
  console.log(`# silent-drop relay, 64 quiet passes on two devices: pacing alone ${n.pace} re-sends, ladder alone ${n.ladder}, both ${n.both}`);
  assert.ok(n.both <= Math.min(n.pace, n.ladder), `both ${n.both}, pace ${n.pace}, ladder ${n.ladder}`);
});

test('9. THE LADDER AND THE DMD VERDICT AGREE: the relay it holds back is the one the shadow calls "refuses"', async () => {
  let holeUri = null; const w = await world({ repair: true, commons: true, hole: (u) => u === holeUri }); holeUri = w.uris[1];
  for (let i = 0; i < 40; i++) { write(w.A, `d${i}`); await w.pass(w.A); await w.pass(w.G); }
  await settle(w, 2);
  const host = (u) => `relay:${new URL(u.slice('relay:'.length)).host}`;
  const ladder = Object.fromEntries(w.A.repair().map((r) => [r.route, r.suspect])), dmd = Object.fromEntries(w.A.commons().map((r) => [r.route, r.sticks.verdict]));
  assert.equal(ladder[host(holeUri)], true); assert.equal(dmd[host(holeUri)], 'refuses');
  assert.equal(!!ladder[host(w.uris[0])], false); assert.equal(dmd[host(w.uris[0])], 'sticks');
});

test('10. A LIVE LINK (a phone beside this one) IS NEVER HELD BACK: a phone that lost its copy is given everything again at once', async () => {
  const files = new Map(), phone = memoryCarrier(files); let near = false;
  const w = await world({ repair: true, live: async () => (near ? [{ uri: 'nearby:phone-1', carrier: phone }] : []) });
  for (let i = 0; i < 3; i++) { write(w.G, `p${i}`); await w.pass(w.G); }
  near = true; for (let i = 0; i < 4; i++) await w.pass(w.G);
  assert.ok(files.size > 0, 'the phone was given what this device holds');
  files.clear();   // the phone lost its copy
  await w.pass(w.G); assert.ok(files.size > 0, 'and was given it all again in the very next pass');
});

test('10b. a live link that takes sends and never shows them is given EVERYTHING on every pass: the ladder holds back only routes that are not beside you', async () => {
  let bytes = 0; const phone = { list: async () => [], get: async () => null, putNew: async (n, b) => { bytes += b.length; } };   // a phone that takes whatever it is given and lists nothing
  let near = false; const w = await world({ repair: true, live: async () => (near ? [{ uri: 'nearby:phone-1', carrier: phone }] : []) });
  for (let i = 0; i < 3; i++) { write(w.G, `q${i}`); await w.pass(w.G); }
  near = true; let b = bytes; await w.pass(w.G); const first = bytes - b; assert.ok(first > 0, 'the phone was given what this device holds');
  const per = []; for (let i = 0; i < 8; i++) { b = bytes; await w.pass(w.G); per.push(bytes - b); }
  // held back, a pass would send only what has finished waiting (measured: about two thirds on the passes where it holds); beside you it is all of it, every time
  assert.ok(Math.min(...per) >= 0.95 * first, `bytes per pass ${JSON.stringify(per)} against ${first} on the first`);
});
