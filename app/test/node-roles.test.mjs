// The jobs a device can have, read off the cube, and the roles made of them: that the cube is covered whole, that what needs the key follows from the cube and nothing else, that every claim of "built" points
// at something that is still there, and that the words are plain enough to put on a screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { duties, roles, holes, needsKey, DOMAINS } from '../node-roles.mjs';
import { JARGON } from '../network-ui.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const D = duties(cells), R = roles(cells), byId = (id) => R.find((r) => r.id === id);

test('there is one job for each of the 27 cells of the cube, and the cube is what says what each works on', () => {
  assert.equal(D.length, 27); assert.deepEqual(D.map((d) => d.id), cells.cells.map((c) => c.id));
  for (const d of D) { assert.equal(d.sees, DOMAINS[d.domain]); assert.equal(d.needsKey, d.domain === 'Interpretation'); }
  assert.equal(D.filter((d) => d.needsKey).length, 9, 'the whole third column, and nothing else');
  assert.equal(needsKey('Existence') || needsKey('Structure'), false);
});

test('no cell is left without a role, and none of the roles names a cell that is not there', () => {
  assert.deepEqual(holes(cells).unused, []);
  assert.throws(() => roles({ cells: cells.cells.slice(1) }), /not a cell|no words/, 'a cube with a cell missing is refused, not guessed');
});

test('what needs the key follows from the jobs: the holding, carrying and cutting roles are blind, and every role that reads is for members only', () => {
  const blind = R.filter((r) => !r.needsKey).map((r) => r.id).sort();
  assert.deepEqual(blind, ['courier', 'dead-drop', 'eraser', 'go-between', 'personal-storage']);
  for (const id of ['everyday-device', 'server', 'mirror', 'visitor', 'witness', 'referee', 'owner', 'locksmith', 'resealer', 'slice-keeper', 'dropper']) assert.equal(byId(id).needsKey, true, id);
  assert.equal(byId('dead-drop').needsKey, false, 'a dead drop is the server minus the Interpretation column');
  assert.ok(byId('network-joiner').duties.every((d) => !D.find((x) => x.id === d).needsKey) && byId('network-joiner').needsKey, 'the first rule (the third column is the line) was wrong: joining networks is all Structure, and still needs the key');
  assert.ok(R.filter((r) => !r.needsKey).every((r) => r.on === 'pieces') && R.filter((r) => r.on === 'pieces').every((r) => r.duties.every((d) => !D.find((x) => x.id === d).needsKey)), 'a blind role works on pieces and has no Interpretation job');
  assert.deepEqual(byId('server').duties.filter((d) => !byId('dead-drop').duties.includes(d)).filter((d) => D.find((x) => x.id === d).needsKey), ['EVA·Figure']);
});

test('who may do it follows from the jobs: only the owner’s roles are founder-only', () => {
  const founder = R.filter((r) => r.founderOnly).map((r) => r.id).sort();
  assert.deepEqual(founder, ['area-manager', 'locksmith', 'network-joiner', 'owner']);
  for (const id of ['dead-drop', 'server', 'everyday-device', 'mirror']) assert.equal(byId(id).founderOnly, false, id);
});

test('built is the worst of a role’s jobs, and a role can say it is less than its jobs (the courier works only between places that name things alike)', () => {
  assert.equal(byId('server').state, 'built'); assert.equal(byId('dead-drop').state, 'built'); assert.equal(byId('owner').state, 'built');
  assert.equal(byId('witness').state, 'partly'); assert.equal(byId('visitor').state, 'partly'); assert.equal(byId('network-joiner').state, 'partly');   // its jobs are the Splicer (partly built: an agreement and a joined view, hyphae/splice.mjs) and the Cartographer (partly) assert.equal(byId('area-manager').state, 'gap'); assert.equal(byId('resealer').state, 'gap');
  const c = byId('courier'); assert.equal(c.state, 'partly'); assert.match(c.why, /name things alike/);
  assert.ok(!('why' in byId('server')), 'a role with nothing to excuse says nothing');
  assert.deepEqual(holes(cells).notBuilt.map((x) => x.id).sort(), D.filter((d) => d.state !== 'built').map((d) => d.id).sort());
});

test('every job that says where it is built points at something still there', () => {
  let checked = 0;
  for (const d of D) {
    if (d.state === 'gap') { assert.equal(d.where, null, `${d.id}: a gap points at nothing`); assert.ok(d.note, `${d.id}: and says what is missing`); continue; }
    assert.ok(d.where, `${d.id} says it is ${d.state} and points nowhere`); const [file, text] = d.where;
    assert.ok(fs.readFileSync(path.join(app, file), 'utf8').includes(text), `${d.id}: ${file} no longer has ${text}`); checked++;
    if (d.state === 'partly') assert.ok(d.note, `${d.id}: partly says what is missing`);
  }
  assert.ok(checked >= 18);
});

test('the words are plain: no word the network screens keep out, and a line for every job and role', () => {
  const lines = [...D.flatMap((d) => [d.name, d.says, d.note || '']), ...R.flatMap((r) => [r.name, r.says, r.today || '', r.why || ''])];
  const words = lines.join(' ').toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy into words to lint it
  const found = JARGON.filter((j) => !j.includes(' ') && words.includes(j));
  assert.deepEqual(found.filter((w) => !['server'].includes(w)), [], 'jargon in plain words');
  for (const x of [...D, ...R]) assert.ok(x.name && x.says && x.says.endsWith('.'), x.id);
});

test('NODE-ROLES.md names every role and every cell, so the page cannot drift from the table', () => {
  const doc = fs.readFileSync(path.join(app, 'NODE-ROLES.md'), 'utf8');
  for (const r of R) assert.ok(doc.includes(`**${r.name}**`), `NODE-ROLES.md does not name the role ${r.name}`);
  for (const d of D) assert.ok(doc.includes(d.id), `NODE-ROLES.md does not list ${d.id}`);
});
