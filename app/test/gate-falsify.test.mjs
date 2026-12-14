// gate-falsify.test.mjs: an attack on keys/seg-ground/agent-gate.mjs, written to be able to FAIL. The claim it tries to break:
//
//   CLAIM. In gated mode, no byte of a person-or-thing identity (an email, a phone, a link, an address, a name) reaches the agent, whatever the field's declared type, whatever the value's shape,
//   unless the OWNER opened that field. Names of databases, tables, fields and files leave only as handles. Sealed mode releases nothing at all.
//   NOT CLAIMED (so a failure of these is not a failure of the claim, and each is shown below to fail on purpose): a number, date or yes/no that is itself identifying (a phone number kept in a number
//   field), and anonymity: a stand-in says "the same one again", and rows of figures can be recognised by someone who already knows the person.
//
// HOW IT CAN FAIL. Canaries (leak-oracle.mjs) are planted in every field type, every value shape and every kind of name; a seeded fuzz mixes them; the oracle looks for them in everything the gate gives back, normalised
// (case, accents, separators, base64, hex, URL-encoding, \u-escapes, fragments). The oracle is tested first (it must find and must stay quiet). Then four gates that are WRONG on purpose are run through the same
// fuzz, and each must be caught: if a broken gate passes, the test has no teeth and says so. A measure is quoted with its split: dev, exploratory, seed 20261214, one run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { want } from '../keys/sig-ground/agent-want.mjs';
import { grant } from '../keys/def-pattern/agent-lease.mjs';
import { makeGate, conforms, PLAIN, PII, WITHHELD } from '../keys/seg-ground/agent-gate.mjs';
import { CANARIES, canary, leaks, fold, probesOf } from './leak-oracle.mjs';

const NOW = 1_800_000_000_000, lease = (mode = 'gated', open) => grant(want({ agent: 'attacker', purpose: 'try to leak', mode }), { expires: NOW + 3600e3, now: NOW, ...(open ? { open } : {}) });
const SEED = 20261214;
const prng = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---- 1. the oracle must be able to say "found", and to say "nothing" ------------------------------------------------------------------------------------------------
test('1. the oracle finds a canary however it was disguised, and stays quiet on text that has none (control: without this every "nothing left" below would be true by default)', () => {
  const b64 = (s) => Buffer.from(s).toString('base64'), hex = (s) => Buffer.from(s).toString('hex');
  for (const c of CANARIES) {
    const disguises = {
      raw: c.text, upper: c.text.toUpperCase(), spaced: [...c.text].join(' '), dashed: c.text.replaceAll(' ', '-'), folded: fold(c.text), b64: b64(c.text), hex: hex(c.text), url: encodeURIComponent(c.text),
      inJson: JSON.stringify({ a: [{ b: `x ${c.text} y` }] }), escaped: JSON.stringify(c.text).replace(/[^\x00-\x7f]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`),   // regex-ok: disguising planted test bytes
    };
    for (const [how, form] of Object.entries(disguises)) assert.ok(leaks(form).some((l) => l.id === c.id), `${c.id} was not found when it is ${how}: ${form}`);
  }
  assert.ok(leaks('Zephyrine').some((l) => l.id === 'person'), 'a first name alone');
  assert.ok(leaks('call 447700901742 now').some((l) => l.id === 'phone'), 'digits with their separators gone');
  for (const clean of ['', 'email-1 phone-2 table-3 field-4', '[withheld: free text]', JSON.stringify({ mode: 'gated', rows: 12, total: 5 }), 'a name like Margarete Okonkwo-Brandt is not a canary']) assert.deepEqual(leaks(clean), [], `false alarm on: ${clean}`);
  assert.ok(CANARIES.every((c) => probesOf(c).length >= 4), 'every canary has several forms it is searched in');
});

// ---- 2. a fuzz over every type and shape --------------------------------------------------------------------------------------------------------------------------------
const KNOWN = ['number', 'currency', 'percent', 'rating', 'checkbox', 'date', 'datetime', 'duration', 'email', 'phone', 'url', 'geo', 'attach', 'link', 'text', 'longtext', 'single', 'multi', 'formula'];
const JUNK = ['', 'Number', 'NUMBER', ' number', 'number ', 'email\u0000', 'EMAIL', 'toString', 'constructor', '__proto__', 'hasOwnProperty', 'text/plain', 'date-ish', 'a-type-nobody-has-heard-of', null, undefined, 7, {}, ['number']];
const TYPES = [...KNOWN, ...JUNK];
const shapes = (c) => [c, ` ${c} `, c.toUpperCase(), `${c}\n${c}`, `2026-12-14 ${c}`, `12.5 ${c}`, `${c}`.repeat(3), `PT5M ${c}`, `true ${c}`, { a: c }, [c], { toString: () => c }, new String(c), Object.assign(Object.create(null), { v: c }), [[c]], { v: { v: c } }];
const verbatim = (type, value, open) => {   // what the claim lets out unchanged: nothing the oracle could find in a canary-bearing string for these types
  if (value === null || value === undefined || value === '') return true;
  return open === true && typeof value === 'string' && !PII.has(type);   // the owner's word: this field names nobody. Never for an identity type: an email cannot be opened, only stood in for.
};
const run = (cell, cases) => {
  const leaked = [], released = { opened: 0, plain: 0 };
  for (const { type, value, open } of cases) {
    let out; try { out = cell({ type, value, open }); } catch (e) { out = `THROWN ${e && e.message}`; }
    const hit = leaks(out === undefined ? 'undefined' : out);
    if (hit.length && !verbatim(type, value, open)) leaked.push({ type: String(type), value: typeof value === 'string' ? value : JSON.stringify(value) ?? String(value), out, hit: hit.map((h) => h.id).join(',') });
    if (open && out === value && typeof value === 'string' && !hit.length) released.opened++;
  }
  return { leaked, released };
};
function corpus(seed = SEED, extra = 4000) {
  const r = prng(seed), cases = [];
  for (const type of TYPES) for (const c of CANARIES) for (const value of shapes(c.text)) for (const open of [false, true]) cases.push({ type, value, open });
  const word = () => CANARIES[Math.floor(r() * CANARIES.length)].text;
  for (let i = 0; i < extra; i++) {
    const t = TYPES[Math.floor(r() * TYPES.length)], pieces = [word(), String(Math.floor(r() * 1e6)), '2026-12-14', 'PT5M', ' ', '-', 'true'].sort(() => r() - 0.5).slice(0, 1 + Math.floor(r() * 3));
    cases.push({ type: t, value: pieces.join(r() < 0.5 ? '' : ' '), open: r() < 0.3 });
  }
  return cases;
}
const CASES = corpus();

test(`2. fuzz (${CASES.length} cells, seed ${SEED}): no canary leaves in gated mode, in any type, shape or disguise, unless the owner opened a free-text field`, () => {
  const g = makeGate(lease('gated', { fields: [] }));
  const { leaked } = run((c) => g.cell(c), CASES);
  assert.deepEqual(leaked.slice(0, 5), [], `${leaked.length} of ${CASES.length} cells leaked (first five shown); by type: ${[...new Set(leaked.map((l) => l.type))].join(' | ')}`);
});

test('3. sealed mode releases nothing at all: not a conforming number, not an opened field', () => {
  const g = makeGate(lease('sealed'));
  for (const { type, value, open } of CASES) assert.equal(g.cell({ type, value, open: true }), WITHHELD, `${String(type)} ${JSON.stringify(value)}`);
  assert.equal(g.cell({ type: 'number', value: 4 }), WITHHELD); assert.equal(g.cell({ type: 'date', value: '2026-12-14' }), WITHHELD);
});

test('4. control: four gates that are wrong on purpose are each CAUGHT by the same fuzz (a fuzz that passes them has no teeth)', () => {
  const standIn = (t) => `${t}-1`;
  const broken = {
    'releases everything': ({ value }) => value,
    'trusts the declared type even for a string (the shape this test found)': ({ type, value }) => (PLAIN.has(type) && ['number', 'boolean', 'string'].includes(typeof value) ? value : PII.has(type) ? standIn(type) : WITHHELD),
    'no stand-ins: an email is released as it is': ({ type, value, open }) => (PII.has(type) ? value : PLAIN.has(type) ? (typeof value === 'number' || typeof value === 'boolean' ? value : WITHHELD) : open && typeof value === 'string' ? value : WITHHELD),
    'scans free text for emails instead of withholding it (a pattern, not a reader)': ({ type, value }) => (PII.has(type) ? standIn(type) : typeof value === 'string' ? value.split(' ').map((w) => (w.includes('@') ? 'email-1' : w)).join(' ') : WITHHELD),   // regex-free on purpose: it is the idea that is wrong
  };
  for (const [name, cell] of Object.entries(broken)) {
    const { leaked } = run(cell, CASES);
    assert.ok(leaked.length > 0, `the fuzz did NOT catch a gate that ${name}: it has no teeth`);
  }
});

test('5. completeness (control the other way): the real gate is not simply withholding everything: a conforming number, date and yes/no go out; so does a field the owner opened', () => {
  const g = makeGate(lease('gated', { fields: ['T.Open'] }));
  assert.equal(g.cell({ type: 'number', value: 42 }), 42); assert.equal(g.cell({ type: 'currency', value: 12.5 }), 12.5); assert.equal(g.cell({ type: 'checkbox', value: true }), true);
  assert.equal(g.cell({ type: 'date', value: '2026-12-14' }), '2026-12-14'); assert.equal(g.cell({ type: 'datetime', value: '2026-12-14T10:30:00Z' }), '2026-12-14T10:30:00Z'); assert.equal(g.cell({ type: 'duration', value: 90 }), 90);
  assert.equal(g.cell({ type: 'text', value: 'Biscuit', open: g.isOpen('T.Open') }), 'Biscuit');
  assert.equal(g.cell({ type: 'email', value: 'x@y.test' }), 'email-1');
});

test('6. handles and stand-ins say what kind of thing and nothing about which: whatever the payload, the output is kind-number, and equal inputs get equal outputs, different inputs different ones', () => {
  const g = makeGate(lease()), seen = new Map();
  for (const c of CANARIES) for (const kind of ['db', 'table', 'field', 'path']) {
    const h = g.handle(kind, { ws: c.text, table: c.text, field: c.text, name: c.text });
    assert.ok(h.startsWith(`${kind}-`) && !Number.isNaN(Number(h.slice(kind.length + 1))) && h.slice(kind.length + 1) !== '', `${kind} handle is ${h}`);
    assert.deepEqual(leaks(h), [], `a ${kind} handle leaked ${c.id}`);
    assert.equal(g.handle(kind, { ws: c.text, table: c.text, field: c.text, name: c.text }), h, 'the same thing is the same handle');
    seen.set(`${kind}|${c.id}`, h);
  }
  assert.equal(new Set(seen.values()).size, seen.size, 'different things are different handles');
  for (const type of [...PII]) { const a = g.cell({ type, value: canary('email') }), b = g.cell({ type, value: canary('phone') }), a2 = g.cell({ type, value: canary('email') }); assert.equal(a, a2); assert.notEqual(a, b); assert.deepEqual(leaks([a, b]), []); }
});

test('7. NEGATIVE RESULT, kept on purpose: a phone number kept in a number field IS released. The type says "number", and a number is what the gate lets out; only the reader (or the owner closing the field) can know it is a person\'s. Not claimed.', () => {
  const g = makeGate(lease()), out = g.cell({ type: 'number', value: 447700901742 });
  assert.equal(out, 447700901742); assert.ok(leaks(out).some((l) => l.id === 'phone'), 'the oracle sees it, so this is the claim\'s edge and not a blind spot of the test');
});

test('8. conforms is a shape check and nothing else: only the eight plain types ever conform, and a value of the wrong shape never does (the unit the gate stands on, tested alone)', () => {
  for (const type of TYPES.filter((t) => !PLAIN.has(t))) for (const v of [1, '1', true, '2026-12-14', 'true', null, {}]) assert.equal(conforms(type, v), false, `${String(type)} is not a plain type`);
  const yes = { number: [0, -3.5, 1e9, '42', '-0.5'], currency: [12.5, '99.99'], percent: [50, '12'], rating: [4, '5'], checkbox: [true, false, 'true', 'false'], date: ['2026-12-14', '2024-02-29'], datetime: ['2026-12-14T10:30:00Z', '2026-12-14 10:30', '2026-12-14T10:30:15.123+01:00', '2026-12-14T10:30-05:00'], duration: [90, '1:30', '01:02:03', '3600'] };
  const no = { number: ['', ' 4', '4 ', '1,234', '4e', NaN, Infinity, 'NaN', 'Infinity', '-Infinity', true, null, {}, [4], 'Zephyrine'], checkbox: ['yes', 1, 'TRUE', 'true '], date: ['2026-02-30', '2026-12-14 Zephyrine', '2026-12-14T00:00:00Z', '2026-1-4', '12/14/2026', 20261214, ' 2026-12-14'], datetime: ['2026-12-14', '2026-12-14T25:00:00Z', '2026-12-14T10:30:00Zx', '2026-12-14 10:30 Zephyrine', '2026-12-14T10:30:00+0100'], duration: ['1:30:00:00', ':', '1::2', 'PT5M Zephyrine', 'ninety'] };
  for (const [type, vs] of Object.entries(yes)) for (const v of vs) assert.equal(conforms(type, v), true, `${type} ${JSON.stringify(v)} should conform`);
  for (const [type, vs] of Object.entries(no)) for (const v of vs) assert.equal(conforms(type, v), false, `${type} ${JSON.stringify(v)} must not conform`);
  for (const type of ['currency', 'percent', 'rating']) assert.equal(conforms(type, 'Zephyrine'), false, type);
});
