// A grant with a start or an end. The date on an entry is its writer's own to choose, so it cannot be what decides: a key whose week was over went on writing by dating its entries inside the week.
// The rule held here (vendor/pharos/access.mjs, tools/upstream/dated-grants): what is written under such a grant counts once a STANDING key has signed for that very entry too, and not before.
// These drive access.mjs and hyphae/reseal.mjs directly, in one log, with entries made by hand so that their dates are whatever the writer likes. The same thing on real devices: grant-dates-engine.test.mjs.
// What would show it wrong: an entry under a dated grant counting with no standing signature; a standing signature widening a grant (its dates, its scope, a revocation); or any change at all in a log with no dated grants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as S from '../hyphae/reseal.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
core.configure({ cells: JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8')) });
I.usePure();

const FROM = '2026-01-10T00:00:00.000Z', INSIDE = '2026-01-15T00:00:00.000Z', UNTIL = '2026-01-20T00:00:00.000Z', AFTER = '2026-02-01T00:00:00.000Z', BEFORE = '2026-01-01T00:00:00.000Z';

/** a space's log: the root, the maker's device (what engine.mjs grants it), and ways to grant and to write an entry with any date at all */
function world() {
  const h = core.open('net', { writer: 'f.t1', store: core.memoryStore() });
  I.ensureKinds(h); A.ensureKinds(h);
  core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:lock', body: { name: 'lock', cell: 'DEF·Pattern' } });
  const root = I.generateKey(), dev = I.generateKey(), roots = { [root.pub]: true };
  const devCap = A.grantCap(h, root, { subject: dev.pub, writer: 'f.*', scope: '*', rights: ['read', 'write', 'grant'] });
  const grant = (opts = {}, by = root) => { const key = I.generateKey(); const cap = A.grantCap(h, by, { subject: key.pub, writer: 'guest.g.*', scope: '*', rights: ['read', 'write'], ...opts }); return { key, cap }; };
  let n = 0;
  const write = (key, at, { by = 'guest.g.t1', addr = null, kind = 'note', cell = 'INS·Figure', of = [], body = null } = {}) => {
    n++;
    const e = { v: 1, cell, kind, addr: addr || `note:${n}`, body: body || { n }, of, basis: {}, seen: core.fold(h).frontier, by, at };
    e.id = core.entryId(e);
    core.appendTo(h, 'x.phr', [e]);
    I.signIds(h, key, [e.id]);
    return e;
  };
  const sign = (key, e) => I.signIds(h, key, [e.id]);
  const judge = () => A.verifyAccess(h, { roots });
  const counts = (e) => judge().counted.has(e.id);
  const why = (e) => (judge().uncounted.find((u) => u.id === e.id) || {}).why;
  return { h, root, dev, devCap, roots, grant, write, sign, judge, counts, why };
}

test('1. THE BUG: a key whose grant ended writes again and dates the entry before the end. It does not count', () => {
  const w = world(), g = w.grant({ until: UNTIL });
  const honest = w.write(g.key, AFTER);
  assert.equal(w.counts(honest), false, 'control: with its real date it never counted');
  assert.equal(w.why(honest), 'capability expired');
  const lied = w.write(g.key, INSIDE);
  assert.equal(w.counts(lied), false, 'and with a date of its choosing it does not count either');
  assert.equal(w.why(lied), A.NOT_SEEN);
});

test('2. nor with no date, a date that is not one, or a date from long before there was a grant', () => {
  const w = world(), g = w.grant({ until: UNTIL });
  for (const at of ['', '0', 'yesterday, honest', '+275760-09-13T00:00:00.000Z', BEFORE]) assert.equal(w.counts(w.write(g.key, at)), false, `dated ${JSON.stringify(at)}`);
});

test('3. a link that ended still lets whoever holds it make themselves a new device; what that device dates inside the week does not count', () => {
  const w = world(), invite = w.grant({ writer: 'guest.*', rights: ['read', 'write', 'grant'], until: UNTIL });
  const late = w.grant({ writer: 'guest.late.*', until: UNTIL }, invite.key);   // made today: a grant entry can be made at any time, and nothing in it says when
  assert.ok(w.judge().caps.some((c) => c.subject === late.key.pub), 'control: the grant itself is a valid one');
  assert.equal(w.counts(w.write(late.key, INSIDE, { by: 'guest.late.t1' })), false);
  assert.equal(w.counts(w.write(invite.key, INSIDE, { by: 'guest.anyone.t1' })), false, 'and the link key writing for itself does not either');
});

test('4. a deletion is a write too: one made after the end and dated before it takes nothing away', () => {
  const w = world(), g = w.grant({ until: UNTIL });
  const mine = core.weave(w.h, { cell: 'INS·Figure', kind: 'note', addr: 'note:keep', body: { text: 'the maker wrote this' } }); w.sign(w.dev, mine);
  assert.equal(w.counts(mine), true, 'control: the maker\'s row counts');
  const del = w.write(g.key, INSIDE, { kind: 'retract', cell: 'NUL·Figure', addr: 'retract:keep', of: [mine.id], body: { why: 'gone' } });
  assert.equal(w.counts(del), false);
  assert.equal(w.counts(mine), true, 'the row is still there');
  w.sign(w.dev, del);
  assert.equal(w.counts(mine), false, 'control: the same deletion, signed for by the maker\'s device, does take it');
});

test('5. the other end: a grant that has not begun, used early by dating the entry after the beginning', () => {
  const w = world(), g = w.grant({ from: FROM });
  const honest = w.write(g.key, BEFORE);
  assert.equal(w.why(honest), 'capability not yet valid', 'control: with its real date it never counted');
  const lied = w.write(g.key, INSIDE);
  assert.equal(w.counts(lied), false);
  assert.equal(w.why(lied), A.NOT_SEEN);
  w.sign(w.dev, lied);
  assert.equal(w.counts(lied), true);
});

test('6. what a standing device signed for counts, and stays counted: the maker\'s device, or the account key itself', () => {
  const w = world(), g = w.grant({ until: UNTIL });
  const a = w.write(g.key, INSIDE), b = w.write(g.key, INSIDE);
  w.sign(w.dev, a); w.sign(w.root, b);
  assert.equal(w.counts(a), true);
  assert.equal(w.counts(b), true);
});

test('7. what the host is told: exactly the entries that lack nothing but that signature, each with the dates it would count under', () => {
  const w = world(), g = w.grant({ from: FROM, until: UNTIL });
  const waits = w.write(g.key, INSIDE), late = w.write(g.key, AFTER), done = w.write(g.key, INSIDE), stranger = w.write(I.generateKey(), INSIDE);
  w.sign(w.dev, done);
  assert.deepEqual(w.judge().waiting, [{ id: waits.id, during: [{ from: FROM, until: UNTIL }] }]);
  assert.ok(!w.judge().waiting.some((x) => [late.id, done.id, stranger.id].includes(x.id)));
});

test('8. who is NOT standing: the holder itself, another dated key however long its dates, a member who cannot let others in, a key the root did not grant itself, a key over one area only, a device since taken away', () => {
  const w = world(), g = w.grant({ until: UNTIL });
  const lane = (writer, rights, more = {}, by = w.root) => w.grant({ writer, rights, ...more }, by).key;
  const full = ['read', 'write', 'grant'];
  const delegated = lane('m.sub.*', full, {}, lane('m.*', full));
  const gone = w.grant({ writer: 'old.*', rights: full });
  const cases = {
    'the holder, signing twice': g.key,
    'a dated key with every right until the year 9999': lane('d.*', full, { until: '9999-01-01T00:00:00.000Z' }),
    'a key that began long ago and has no end': lane('b.*', full, { from: BEFORE }),
    'a member with read and write and no grant': lane('guest.m.*', ['read', 'write']),
    'a key with grant and no write': lane('v.*', ['read', 'grant']),
    'a key over one area only': lane('a.*', full, { scope: ['note:'] }),
    'a key granted by a granted key': delegated,
    'a key nobody granted': I.generateKey(),
  };
  for (const [who, key] of Object.entries(cases)) {
    const e = w.write(g.key, INSIDE); w.sign(key, e);
    assert.equal(w.counts(e), false, who);
  }
  const e = w.write(g.key, INSIDE); w.sign(gone.key, e);
  assert.equal(w.counts(e), true, 'control: a device the root gave everything to is standing');
  A.revoke(w.h, w.root, gone.cap.id, 'device removed');
  assert.equal(w.counts(e), false, 'and once it is taken away its signature stands for nothing');
});

test('9. a standing signature widens nothing: outside the dates, outside the scope, as another writer, without the write right, or under a grant taken back, it still does not count', () => {
  const w = world();
  const g = w.grant({ from: FROM, until: UNTIL, scope: ['note:'] }), mirror = w.grant({ writer: 'guest.g.*', rights: ['read'], until: UNTIL });
  const tries = {
    'capability expired': w.write(g.key, AFTER),
    'capability not yet valid': w.write(g.key, BEFORE),
    "outside the key's scope": w.write(g.key, INSIDE, { addr: 'payroll:1' }),
    'key may not speak as this writer': w.write(g.key, INSIDE, { by: 'guest.someoneelse.t1' }),
    'key has no write right': w.write(mirror.key, INSIDE),
  };
  for (const [reason, e] of Object.entries(tries)) { w.sign(w.dev, e); assert.equal(w.why(e), reason); }
  const e = w.write(g.key, INSIDE); w.sign(w.dev, e);
  assert.equal(w.counts(e), true, 'control: inside all of them it counts');
  A.revoke(w.h, w.root, g.cap.id, 'link turned off');
  assert.equal(w.counts(e), false, 'the grant is taken back: what was signed for goes with it, as it always did');
});

test('10. a key that also holds a grant with no dates writes under that one as before: the dated grant takes nothing from it', () => {
  const w = world(), key = w.grant({}).key;
  A.grantCap(w.h, w.root, { subject: key.pub, writer: 'guest.g.*', scope: ['note:'], rights: ['read', 'write', 'grant'], until: UNTIL });
  assert.equal(w.counts(w.write(key, AFTER)), true);
  assert.deepEqual(w.judge().waiting, []);
});

test('11. the answer is a function of the entries held, not of the order they came in or of any clock', () => {
  const w = world(), g = w.grant({ until: UNTIL });
  const a = w.write(g.key, INSIDE), b = w.write(g.key, INSIDE), c = w.write(g.key, AFTER);
  w.sign(w.dev, a);
  const all = core.entries(w.h), want = [...w.judge().counted].sort();
  assert.ok(want.includes(a.id) && !want.includes(b.id) && !want.includes(c.id));
  const RealDate = Date;
  for (const [order, clock] of [[[...all].reverse(), 0], [[...all].sort((x, y) => (x.id < y.id ? -1 : 1)), 4102444800000], [[...all].sort((x, y) => (x.id < y.id ? 1 : -1)), RealDate.now()]]) {
    const r = core.open('net', { writer: 'other.t1', store: core.memoryStore(), frame: false });
    order.forEach((e, i) => core.appendTo(r, `s${i}.phr`, [e]));
    globalThis.Date = class extends RealDate { constructor(...x) { super(...(x.length ? x : [clock])); } static now() { return clock; } };
    try { assert.deepEqual([...A.verifyAccess(r, { roots: w.roots }).counted].sort(), want); } finally { globalThis.Date = RealDate; }
  }
});

// ---- a space whose grants have no dates -------------------------------------------------------------------------------------------------------------------------------
// No grant here is for all of `guest.*`: that is an invite key's, which since the security hardening may grant and not author (security-hardening.test.mjs), so the file from before judges it otherwise on purpose.
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

test('12. a log with no dated grants is judged exactly as before: the file as it was and the file as it is, on the same random logs (grants, handed-on grants, revocations, deletions, restores, any dates)', async () => {
  // the fixture is the vendored file before this patch, byte for byte; it is loaded with its two imports pointed at the vendored modules
  const vendor = new URL('../vendor/pharos/', import.meta.url);
  const src = fs.readFileSync(new URL('../../tools/upstream/dated-grants/fixtures/access-before-dated-grants.mjs', import.meta.url), 'utf8')
    .replace("'./core.mjs'", `'${new URL('core.mjs', vendor).href}'`).replace("'./identity.mjs'", `'${new URL('identity.mjs', vendor).href}'`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grant-dates-')), file = path.join(dir, 'access-before.mjs');
  fs.writeFileSync(file, src);
  let OLD; try { OLD = await import(pathToFileURL(file).href); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  let entries = 0, counted = 0, refused = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const rnd = seeded(seed), pick = (a) => a[Math.floor(rnd() * a.length)], w = world();
    const keys = [w.root, w.dev], caps = [w.devCap], rows = [];
    for (let i = 0; i < 36; i++) {
      const r = rnd();
      if (r < 0.22) { const by = pick(keys), g = w.grant({ writer: pick(['guest.h.*', 'guest.g.*', 'f.*', '*']), scope: pick(['*', ['note:'], ['other:']]), rights: pick([['read'], ['read', 'write'], ['read', 'write', 'grant'], ['read', 'grant']]) }, by); keys.push(g.key); caps.push(g.cap); }
      else if (r < 0.30) A.revoke(w.h, pick(keys), pick(caps).id, 'x');
      else if (r < 0.42 && rows.length) rows.push(w.write(pick(keys), pick([INSIDE, '', AFTER]), { kind: 'retract', cell: 'NUL·Figure', addr: `retract:${i}`, of: [pick(rows).id], body: { why: 'x' }, by: pick(['guest.g.t1', 'f.t1']) }));
      else rows.push(w.write(pick(keys), pick([BEFORE, INSIDE, AFTER, '', 'not a date']), { by: pick(['guest.g.t1', 'guest.h.t1', 'f.t1', 'z.t1']), addr: pick([`note:${i}`, `other:${i}`, `third:${i}`]) }));
    }
    const was = OLD.verifyAccess(w.h, { roots: w.roots }), now = w.judge();
    assert.deepEqual([...now.counted].sort(), [...was.counted].sort(), `seed ${seed}: what counts`);
    assert.deepEqual(now.uncounted, was.uncounted, `seed ${seed}: what does not, and why`);
    assert.deepEqual(now.caps, was.caps, `seed ${seed}: the grants in force`);
    assert.deepEqual(now.waiting, [], `seed ${seed}: nothing waits`);
    entries += core.entries(w.h).length; counted += was.counted.size; refused += was.uncounted.length;
  }
  assert.ok(entries > 500 && counted > 80 && refused > 80, `control: the logs held enough of both kinds (${entries} entries, ${counted} counted, ${refused} not)`);
});

// ---- the same thing, one layer up: who may lock a file ------------------------------------------------------------------------------------------------------------------
test('13. a lock card carries its own date too: one made after the right to lock ended and dated before it is not a lock, and the same card held in a log entry that counts is', async () => {
  const w = world(), g = w.grant({ writer: 'guest.g.*', scope: ['docs/'], rights: ['read', 'write', 'grant'], until: UNTIL });
  const lock = (sign) => S.lockObject(new Uint8Array([1, 2, 3]), { space: 'net', addr: 'docs/plan', name: 'blob/1', aad: 'test/1', readers: [(secret) => new Uint8Array(secret)], sign, at: INSIDE });
  const heads = (cards) => S.heads(cards, { space: 'net', may: S.mayFrom(w.h, w.roots, core.entries) }).map((c) => c.lock);
  const owner = (await lock(w.root)).card, standing = (await lock(w.dev)).card, lied = (await lock(g.key)).card;
  assert.deepEqual(heads([owner]), [owner.lock], 'control: the account\'s own card counts');
  assert.deepEqual(heads([standing]), [standing.lock], 'control: so does one by the maker\'s device, which has no dates');
  assert.deepEqual(heads([lied]), [], 'the dated key\'s card does not, on its own say');
  const e = w.write(g.key, INSIDE, { kind: 'lock', cell: 'DEF·Pattern', addr: 'docs/plan', body: lied });
  assert.deepEqual(heads([lied]), [], 'nor because it put the card in the log itself');
  w.sign(w.dev, e);
  assert.deepEqual(heads([lied]), [lied.lock], 'once a standing device has signed for that entry, the card counts');
  assert.deepEqual(heads([{ ...lied, name: 'blob/other' }]), [], 'that card, and not another one like it');
});
