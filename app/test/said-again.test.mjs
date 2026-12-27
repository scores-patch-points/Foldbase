// ORACLE for a local patch to the vendored core (app/vendor/README.txt, tools/upstream/said-again): when saying a thing a second time is a new entry.
// THE BUG. weave returns a writer's earlier entry, and writes nothing, when the same writer says the same thing again, unless a value written AFTER it has changed the place. A value written by another device that had
// not heard of it is not after it, but it can sort after it, and then it is what latest-wins shows: setting the cell back wrote nothing and the person's edit was lost.
// WHAT IS HELD HERE: after a write, what the place shows is what was written, whoever else wrote there and whenever; and saying a thing that is already showing is still one entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as NEW from '../vendor/pharos/core.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const beforePath = new URL('../../tools/upstream/said-again/fixtures/core-before-said-again.mjs', import.meta.url);
const OLD = fs.existsSync(beforePath) ? await import(beforePath) : null;   // the core as it was before the patch, run beside it
NEW.configure({ cells }); if (OLD) OLD.configure({ cells });

const CELL = 'DEF·Figure', INS = 'INS·Figure';
const set = (core, h, addr, body) => core.weave(h, { cell: CELL, kind: 'k', addr, body });
/** what latest-wins shows at an address: the body of the last live entry there */
const shows = (core, h, addr, cell = CELL) => core.fold(h).entries.filter((e) => e.addr === addr && e.cell === cell).at(-1)?.body;
/** two devices that have the same log so far */
function two(core) {
  const a = core.open('t', { store: core.memoryStore(), writer: 'a' });
  core.weave(a, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } });
  core.weave(a, { cell: CELL, kind: 'kind', addr: 'kind:i', body: { name: 'i', cell: INS } });
  const b = core.open('t', { store: core.memoryStore(), writer: 'b', frame: false });
  core.merge(b, a);
  return { a, b };
}
/**
 * a says { v: 'milk' } at `x`, b says `theirs` without having heard of it, and a then hears of b's. The order of two such entries goes by their ids, so b's entry is made until it falls on the side asked for:
 * `after` is whether b's is the one that shows.
 */
function concurrent(core, { after = true, theirs = (n) => ({ v: 'oat milk', n }), at = 'x', cell = CELL, kind = 'k' } = {}) {
  for (let n = 0; n < 400; n++) {
    const { a, b } = two(core);
    const mine = set(core, a, 'x', { v: 'milk' });
    const other = core.weave(b, { cell, kind, addr: at, body: theirs(n) });
    core.merge(a, b);
    const order = core.entries(a).map((e) => e.id);
    if (after === null || (order.indexOf(other.id) > order.indexOf(mine.id)) === after) return { a, b, mine, other };
  }
  throw new Error('no pair fell that way in 400 tries');
}

test('1. another device\'s value is showing, and setting it back to one\'s own earlier value is written and shows', () => {
  const { a, mine } = concurrent(NEW);
  assert.equal(shows(NEW, a, 'x').v, 'oat milk', 'the other device\'s value is what shows');
  const back = set(NEW, a, 'x', { v: 'milk' });
  assert.notEqual(back.id, mine.id, 'a new entry');
  assert.deepEqual(shows(NEW, a, 'x'), { v: 'milk' });
});

test('2. it is one entry: saying it again after that writes nothing more', () => {
  const { a } = concurrent(NEW);
  const back = set(NEW, a, 'x', { v: 'milk' }), had = NEW.entries(a).length;
  assert.equal(set(NEW, a, 'x', { v: 'milk' }).id, back.id);
  assert.equal(set(NEW, a, 'x', { v: 'milk' }).id, back.id);
  assert.equal(NEW.entries(a).length, had);
});

test('3. and it reaches the other device as the newest value there', () => {
  const { a, b } = concurrent(NEW);
  set(NEW, a, 'x', { v: 'milk' });
  NEW.merge(b, a);
  assert.deepEqual(shows(NEW, b, 'x'), { v: 'milk' });
});

test('4. where one\'s own value is the one showing, saying it again is still the same entry', () => {
  const { a, mine } = concurrent(NEW, { after: false });
  assert.deepEqual(shows(NEW, a, 'x'), { v: 'milk' });
  const had = NEW.entries(a).length;
  assert.equal(set(NEW, a, 'x', { v: 'milk' }).id, mine.id);
  assert.equal(NEW.entries(a).length, had);
});

test('5. and so it is when the other device said the same thing', () => {
  for (let k = 0; k < 8; k++) {
    const { a, b } = two(NEW);
    const mine = set(NEW, a, 'x', { v: 'milk' });
    set(NEW, b, 'x', { v: 'milk' });
    NEW.merge(a, b);
    assert.equal(set(NEW, a, 'x', { v: 'milk' }).id, mine.id);
  }
});

test('6. a value the other device has taken back again does not make it a new entry', () => {
  const { a, b, mine, other } = concurrent(NEW);
  NEW.weave(b, { cell: 'NUL·Figure', kind: 'retract', addr: 'undo', body: {}, of: [other.id] });
  NEW.merge(a, b);
  assert.deepEqual(shows(NEW, a, 'x'), { v: 'milk' });
  assert.equal(set(NEW, a, 'x', { v: 'milk' }).id, mine.id);
});

test('7. nor does what was written at another address, or in another cell at this one', () => {
  for (const where of [{ at: 'y' }, { cell: INS, kind: 'i', after: null }]) {   // entries of two cells are ordered by their cells, so there is no side to ask for
    const { a, mine } = concurrent(NEW, where);
    assert.equal(set(NEW, a, 'x', { v: 'milk' }).id, mine.id, JSON.stringify(where));
  }
});

test('8. going back to a value changed by an entry written after it is written, as it always was', () => {
  const { a } = two(NEW);
  const one = set(NEW, a, 'x', { v: 1 });
  set(NEW, a, 'x', { v: 2 });
  const again = set(NEW, a, 'x', { v: 1 });
  assert.notEqual(again.id, one.id);
  assert.deepEqual(shows(NEW, a, 'x'), { v: 1 });
});

/* ---- random logs: three devices that hear of each other now and then, few values and few places, so that devices often say again what they said before ---- */
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
function session(core, seed, { steps = 120, onSet }) {
  const rnd = seeded(seed), int = (n) => Math.floor(rnd() * n), pick = (l) => l[int(l.length)];
  const { a, b } = two(core);
  const c = core.open('t', { store: core.memoryStore(), writer: 'c', frame: false }); core.merge(c, a);
  const hs = [a, b, c];
  for (let s = 0; s < steps; s++) {
    const h = pick(hs), r = rnd();
    if (r < 0.25) core.merge(h, pick(hs));
    else { const addr = `x${int(2)}`, body = { v: int(3) }; set(core, h, addr, body); onSet(h, addr, body, `seed ${seed}, step ${s}`); }
  }
}

test('9. in random logs, what a place shows just after a device wrote there is what that device wrote', () => {
  let writes = 0;
  for (let seed = 1; seed <= 40; seed++) session(NEW, seed, { onSet: (h, addr, body, label) => { writes++; assert.deepEqual(shows(NEW, h, addr), body, label); } });
  assert.ok(writes > 2000, `${writes} writes were checked`);
});

test('10. control: the same logs through the core before the patch lose writes', { skip: !OLD && 'no fixture of the core before the patch' }, () => {
  let lost = 0;
  for (let seed = 1; seed <= 40; seed++) session(OLD, seed, { onSet: (h, addr, body) => { if (JSON.stringify(shows(OLD, h, addr)) !== JSON.stringify(body)) lost++; } });
  assert.ok(lost > 0, 'these logs do reach the case');
});

test('11. with one device, or devices that hear everything before they write, nothing is different from the core before the patch', { skip: !OLD && 'no fixture of the core before the patch' }, () => {
  const RealDate = Date;
  const run = (core, seed) => {
    let tick = 0;
    globalThis.Date = class extends RealDate { constructor(...x) { super(...(x.length ? x : [1_700_000_000_000 + (++tick) * 1000])); } static now() { return 1_700_000_000_000 + (++tick) * 1000; } };
    try {
      const rnd = seeded(seed), int = (n) => Math.floor(rnd() * n);
      const { a, b } = two(core);
      const said = [];
      for (let s = 0; s < 150; s++) {
        const [h, o] = int(2) ? [a, b] : [b, a];
        core.merge(h, o);
        said.push(set(core, h, `x${int(2)}`, { v: int(3) }).id);
      }
      core.merge(a, b);
      return { said, log: core.entries(a) };
    } finally { globalThis.Date = RealDate; }
  };
  for (let seed = 1; seed <= 12; seed++) assert.deepEqual(run(NEW, seed), run(OLD, seed), `seed ${seed}`);
});

/* ---- the app: two real devices and a relay ---- */
test('12. a table cell: two people type into it before their devices have met, and the one whose value is hidden types theirs again', async () => {
  const relay = await startRelay(), opened = [];
  const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
  try {
    const owner = await open();
    owner.append('ws+', { id: 'w1', name: 'home' });
    owner.append('tb+', { id: 't1', ws: 'w1', name: 'Shopping' });
    const link = await owner.share({ routes: [`relay:${relay.url}`] });
    await owner.settle();
    const guest = await open({ join: link });
    const sync = async () => { for (let r = 0; r < 3; r++) for (const s of [owner, guest]) { await s.settle(); await s.syncOnce(); } };
    await sync();
    const at = (s, rid) => s.view().filter((e) => e.op === 'cell=' && e.body.rid === rid).at(-1)?.body.v;
    const rows = Array.from({ length: 40 }, (_, i) => `r${i}`);
    for (const rid of rows) { owner.append('cell=', { tb: 't1', rid, fid: 'f1', v: 'milk' }); guest.append('cell=', { tb: 't1', rid, fid: 'f1', v: 'oat milk' }); }
    await sync();
    // either person's value may be the one showing (the devices agree which, and it can be the same one in every cell): whoever's is hidden types theirs again
    const theirs = rows.find((rid) => at(owner, rid) === 'oat milk'), rid = theirs || rows[0];
    const [me, other, mine] = theirs ? [owner, guest, 'milk'] : [guest, owner, 'oat milk'];
    assert.notEqual(at(me, rid), mine, 'this person\'s value is the hidden one');
    me.append('cell=', { tb: 't1', rid, fid: 'f1', v: mine });
    assert.equal(at(me, rid), mine);
    await sync();
    assert.equal(at(other, rid), mine);
  } finally {
    for (const s of opened) s.close();
    await relay.close();
  }
});
