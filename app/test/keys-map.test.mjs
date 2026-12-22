// The map of encryption and provisioning on the EO cube (app/keys/): that every one of the 27 cells holds an act or says it is a gap, that every "where" still points at something, that the README is what the data
// says, that the folder of a moved module is the cell of its acts, and that no module which uses a cipher, a key derivation or a signature sits outside the map without a reason.
// What is NOT checked: that a nominated cell is the right one. That is a reading, and the map says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acts, occupancy, quantumClasses, counts, render, cellOfDir, dirOfCell } from '../keys/map.mjs';
import { ACTS, GAPS, MOVED, ALSO, STAYS, UNPLACED, FINDINGS, OPEN } from '../keys/map-data.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..'), root = path.join(app, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const read = (rel) => fs.readFileSync(path.join(app, rel), 'utf8');
const O = occupancy(cells);

test('every one of the 27 cells holds an act or is a typed gap with its reason, and none is both', () => {
  assert.equal(O.length, 27); assert.deepEqual(O.map((o) => o.id), cells.cells.map((c) => c.id));
  for (const o of O) assert.ok(o.acts.length > 0 !== !!o.gap, `${o.id}: an act or a gap, one of the two`);
  const n = counts(cells);
  assert.equal(n.filled + n.gaps, 27); assert.equal(n.acts, ACTS.length); assert.equal(n.seal + n.provision, n.acts);
  assert.equal(n.spec + n.declared + n.nominated, n.acts, 'every act says who put it in its cell');
  assert.ok(n.gaps >= 1, 'control: the map does show a gap');
  for (const [id, g] of Object.entries(GAPS)) { assert.ok(['not-built', 'none-found', 'by-design'].includes(g.kind), `${id}: kind`); assert.ok(g.why.length > 40, `${id}: says what would be there`); }
});

test('a cube with a cell missing, a stale gap and an unsaid empty cell are each refused, not guessed', () => {
  assert.throws(() => occupancy({ cells: cells.cells.slice(1) }), /not a cell of the cube/);
  const was = GAPS['INS·Figure'];
  GAPS['INS·Figure'] = { kind: 'not-built', why: 'a stale gap written next to a cell that is filled' };
  try { assert.throws(() => occupancy(cells), /stale/); } finally { if (was) GAPS['INS·Figure'] = was; else delete GAPS['INS·Figure']; }
  const [empty] = Object.keys(GAPS), g = GAPS[empty]; delete GAPS[empty];   // any cell that is still a gap: the one the test used to name was filled on 2026-12-22
  try { assert.throws(() => occupancy(cells), /not written as a gap/); } finally { GAPS[empty] = g; }
  assert.deepEqual(acts(cells).length, ACTS.length, 'and the real data is whole again after those two');
});

test('every act points at something still there: a file, and a string in it', () => {
  let checked = 0;
  for (const a of ACTS) { const [file, text] = a.where; assert.ok(read(file).includes(text), `${a.id}: ${file} no longer has ${text}`); checked++; }
  for (const f of FINDINGS) { const [file, text] = f.evidence; assert.ok(read(file).includes(text), `finding ${f.id}: ${file} no longer has ${text}`); checked++; assert.ok(f.falsifier.length > 40, `finding ${f.id} says how it could be wrong`); }
  assert.ok(checked >= 45, `checked ${checked}`);
});

test('a "declared" act is declared: its cell is written in the file it points at, in a kind table, or in a Hyphae module', () => {
  const homes = ['kinds.mjs', 'hyphae/kinds.mjs', ...fs.readdirSync(path.join(app, 'hyphae')).filter((f) => f.endsWith('.mjs')).map((f) => `hyphae/${f}`)];
  const declared = ACTS.filter((a) => a.basis === 'declared');
  assert.ok(declared.length >= 5, 'control: there are declared acts');
  for (const a of declared) assert.ok([a.where[0], ...homes].some((f) => read(f).includes(a.cell)), `${a.id} says it is declared at ${a.cell} and no file says so`);
});

test('the README is exactly what the data and the cube say: run `node app/keys/map.mjs --write` after changing the data', () => {
  assert.equal(fs.readFileSync(path.join(app, 'keys', 'README.md'), 'utf8'), render(cells));
});

test('the folder is the cell: each moved module is where it says, nothing else sits in a cell folder, and every act that points into a folder is in that cell', () => {
  const dirs = fs.readdirSync(path.join(app, 'keys'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(dirs, Object.keys(MOVED).sort(), 'a folder with no moved module, or a moved module with no folder');
  for (const [dir, files] of Object.entries(MOVED)) {
    assert.ok(O.some((o) => o.id === cellOfDir(dir) && o.acts.length), `${dir} is a cell of the cube with an act in it`); assert.equal(dirOfCell(cellOfDir(dir)), dir);
    assert.deepEqual(fs.readdirSync(path.join(app, 'keys', dir)).sort(), Object.keys(files).sort(), `${dir}: a file nobody wrote a reason for, or a reason for a file that is not there`);
    for (const f of Object.keys(files)) {
      assert.equal(fs.existsSync(path.join(app, f)), false, `${f} is also still in app/: a move leaves nothing behind`);
      assert.ok(ACTS.some((a) => a.where[0] === `keys/${dir}/${f}`), `${dir}/${f}: no act points at it, so nothing says what it is for`);
    }
  }
  for (const a of ACTS) if (a.where[0].startsWith('keys/')) assert.ok(a.cell === cellOfDir(a.where[0].split('/')[1]) || (ALSO[a.where[0]] || []).includes(a.cell), `${a.id} points into ${a.where[0]} and says ${a.cell}: its folder is another cell and ALSO does not say so`);
  for (const [f, others] of Object.entries(ALSO)) for (const c of others) assert.ok(ACTS.some((a) => a.where[0] === f && a.cell === c), `ALSO says ${f} holds an act in ${c} and none does`);
  assert.ok(Object.keys(ALSO).length >= 1, 'control: a module that spans two cells is shown');
});

test('ratchet: a module in app/ that uses a cipher, a key derivation or a signature is in an act, in keys/, or written down with a reason: the set cannot grow unseen', () => {
  const MARKS = ['.encrypt(', '.decrypt(', 'deriveKey', 'deriveBits', 'generateKey', 'wrapKey', 'unwrapKey', '.sign(', '.verify(', 'createCipheriv', 'createHmac', 'x25519', 'ml_kem', 'XWING'];
  const found = [];
  for (const dir of ['', 'connect', 'inbox', 'setup']) {
    for (const f of fs.readdirSync(path.join(app, dir), { withFileTypes: true })) {
      if (!f.isFile() || !(f.name.endsWith('.mjs') || f.name.endsWith('.js'))) continue;
      const rel = dir ? `${dir}/${f.name}` : f.name, src = read(rel);
      if (MARKS.some((m) => src.includes(m))) found.push(rel);
    }
  }
  assert.deepEqual(found.sort(), Object.keys(UNPLACED).sort(), 'the modules that speak of a cipher or a signature, and the list that gives each one a reason: they must be the same set');
  for (const [f, why] of Object.entries(UNPLACED)) assert.ok(why.length > 10, `${f} has a reason`);
  for (const f of Object.keys(STAYS)) assert.ok(fs.existsSync(path.join(app, f)), `${f} is where STAYS says`);
  for (const [f, why] of Object.entries(UNPLACED)) if (why.startsWith('placed:')) assert.ok(STAYS[f], `${f} says it is placed and STAYS does not say why it stays`);
});

test('quantum: each act whose key agreement a recorded copy breaks is named in QUANTUM.md, so the two documents cannot disagree', () => {
  const doc = fs.readFileSync(path.join(root, 'QUANTUM.md'), 'utf8'), q = quantumClasses(cells);
  assert.equal(q.broken.length, 0, 'no key agreement a recorded copy breaks is left: the form seal, the last, moved to X-Wing on 2026-12-22 (forms-pq.test.mjs, no-classical-kex.test.mjs)');
  for (const a of q.broken) assert.ok(doc.includes(path.basename(a.where[0])), `${a.id} is broken and QUANTUM.md does not name ${path.basename(a.where[0])}`);
  assert.ok(q.hybrid.length >= 1 && q.mixed.length === 0, 'every key agreement act is hybrid: the P-256 path was deleted on 2026-12-22 (no-classical-kex.test.mjs holds it)');
  assert.equal(Object.values(q).reduce((s, l) => s + l.length, 0), ACTS.length, 'each act is in exactly one class');
});

test('the map does not contradict node-roles-data.mjs where both say what a cell holds, and the one place they differ is a finding', () => {
  const nr = fs.readFileSync(path.join(app, 'node-roles-data.mjs'), 'utf8');
  assert.ok(nr.includes("'REC·Figure': J('gap'"), 'node-roles-data.mjs still calls REC·Figure a gap: if it changes, the finding "reseal-gap" is stale and goes');
  assert.ok(FINDINGS.some((f) => f.id === 'reseal-gap'));
  const lock = ACTS.find((a) => a.id === 'lock-one'); assert.equal(lock.cell, 'REC·Figure');
  assert.ok(nr.includes("'keys/ins-pattern/account-store.mjs'"), 'node-roles-data.mjs and this map agree that the account is founded at INS·Pattern in account-store.mjs');
});

test('what is still open says who decides and why, each once, and the README shows every one', () => {
  const KINDS = ['owner', 'build', 'reader', 'by-design', 'unread', 'audit'];
  assert.equal(new Set(OPEN.map((o) => o.id)).size, OPEN.length, 'an id twice');
  for (const o of OPEN) { assert.ok(KINDS.includes(o.kind), `${o.id}: kind`); assert.ok(o.what.length > 20 && o.why.length > 40, `${o.id}: says what and why`); }
  for (const k of KINDS) assert.ok(OPEN.some((o) => o.kind === k), `control: a ${k} is shown`);
  const readme = fs.readFileSync(path.join(app, 'keys', 'README.md'), 'utf8');
  for (const o of OPEN) assert.ok(readme.includes(`\`${o.id}\``), `${o.id} is in the README`);
  for (const g of Object.keys(GAPS)) assert.ok(readme.includes(g), `the gap ${g} is in the README`);
});
