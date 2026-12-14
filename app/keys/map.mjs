// map.mjs: every act of encryption and provisioning, read off the EO cube (app/vendor/pharos/cells.json: 9 operators x 3 grains = 27 cells), and the gaps the cube shows.
//
// WHAT IS DERIVED AND WHAT IS WRITTEN
//   Derived here, never typed: which of the 27 cells hold an act and which are empty, that no cell is both, the quantum classes, the table and the README (render).
//   Written, in map-data.mjs: each act's cell, its plain words, whether it is built, where to look (a file and a string that must still be in it: the test checks), and WHO put it in that cell
//   (spec, declared, nominated). A nomination is a proposal, not a result.
// The folder is the cell: a module that lives in app/keys/<op>-<grain>/ makes that cell's act, and the test refuses a module whose acts say another cell.
// Same pattern as node-roles.mjs (the jobs a device can have, on the same cube). That file asks what a DEVICE does; this one asks what is done with a KEY and with who may hold one.
// No pattern is matched against language in this file; a path is read as a path.
import { ACTS, GAPS, MOVED, ALSO, STAYS, UNPLACED, FINDINGS, KINDS, BASIS, STATE, QUANTUM, STAMP, OPEN } from './map-data.mjs';

const cellList = (cells) => cells.cells || cells;
const list = (xs) => xs.join('<br>');
/** the folder app/keys/ins-figure is the cell INS·Figure */
export const cellOfDir = (dir) => { const [op, grain] = dir.split('-'); return `${op.toUpperCase()}·${grain[0].toUpperCase()}${grain.slice(1)}`; };
export const dirOfCell = (id) => id.split('·').map((x) => x.toLowerCase()).join('-');

/** the acts, checked against the cube: an act in a cell that is not there, a word we do not know, or a second act of the same name is refused, not guessed */
export function acts(cells) {
  const ids = new Set(cellList(cells).map((c) => c.id)), seen = new Set();
  for (const a of ACTS) {
    if (!ids.has(a.cell)) throw new Error(`act ${a.id} is in ${a.cell}, which is not a cell of the cube`);
    if (!KINDS[a.kind]) throw new Error(`act ${a.id}: kind ${a.kind} is neither seal nor provision`);
    if (!BASIS[a.basis]) throw new Error(`act ${a.id}: basis ${a.basis} is not spec, declared or nominated`);
    if (!STATE[a.state]) throw new Error(`act ${a.id}: state ${a.state} is not built or partly`);
    if (!QUANTUM[a.quantum]) throw new Error(`act ${a.id}: quantum ${a.quantum} is not a class`);
    if (!Array.isArray(a.where) || a.where.length !== 2) throw new Error(`act ${a.id} points nowhere: every act says a file and a string in it`);
    if (a.state === 'partly' && !a.note) throw new Error(`act ${a.id} is partly built and does not say what is missing`);
    if (seen.has(a.id)) throw new Error(`act ${a.id} is written twice`);
    seen.add(a.id);
  }
  return ACTS;
}

/** the 27 cells with what holds them: acts, or a typed gap with its reason. Never both, never neither. */
export function occupancy(cells) {
  const all = acts(cells), cl = cellList(cells), ids = new Set(cl.map((c) => c.id));
  for (const id of Object.keys(GAPS)) if (!ids.has(id)) throw new Error(`gap ${id} is not a cell of the cube`);
  return cl.map((c) => {
    const here = all.filter((a) => a.cell === c.id), gap = GAPS[c.id] || null;
    if (here.length && gap) throw new Error(`${c.id} holds ${here.map((a) => a.id).join(', ')} and is also written as a gap: the gap is stale`);
    if (!here.length && !gap) throw new Error(`${c.id} holds no act and is not written as a gap: say which`);
    if (gap && !gap.why) throw new Error(`gap ${c.id} says nothing about what would be there`);
    return { id: c.id, op: c.op, grain: c.grain, mode: c.mode, domain: c.domain, terrain: c.terrain, stance: c.stance, acts: here, gap };
  });
}

/** which acts leave a recorded copy open to a future quantum adversary, by class (QUANTUM.md has the reasoning) */
export function quantumClasses(cells) {
  const all = acts(cells), out = {};
  for (const q of Object.keys(QUANTUM)) out[q] = all.filter((a) => a.quantum === q);
  return out;
}

/** the counts the map stands on, so that a sentence about them is checked rather than remembered */
export function counts(cells) {
  const occ = occupancy(cells), all = acts(cells);
  return {
    cells: occ.length, filled: occ.filter((o) => o.acts.length).length, gaps: occ.filter((o) => o.gap).length,
    acts: all.length, seal: all.filter((a) => a.kind === 'seal').length, provision: all.filter((a) => a.kind === 'provision').length,
    partly: all.filter((a) => a.state === 'partly').length, nominated: all.filter((a) => a.basis === 'nominated').length, spec: all.filter((a) => a.basis === 'spec').length, declared: all.filter((a) => a.basis === 'declared').length,
  };
}

const mark = (a) => `\`${a.id}\` (${a.basis}${a.state === 'partly' ? ', partly' : ''})`;
const gridCell = (o) => (o.acts.length ? list(o.acts.map((a) => `\`${a.id}\`${a.state === 'partly' ? ' ~' : ''}`)) : `**gap** (${o.gap.kind})`);

/** the README, from nothing but the data and the cube: the test fails if the file on disk is not this */
export function render(cells) {
  const occ = occupancy(cells), n = counts(cells), q = quantumClasses(cells), ops = [...new Set(occ.map((o) => o.op))];
  const L = [];
  L.push('# Keys: encryption and provisioning, on the EO cube', '');
  L.push('Generated by `node app/keys/map.mjs --write` from `map-data.mjs` and `vendor/pharos/cells.json`. `test/keys-map.test.mjs` fails if this file is anything else, so it cannot drift. Edit the data, then regenerate.', '');
  L.push(`Stamp: ${STAMP}`, '');
  L.push('## How to read it', '');
  L.push('The EO cube has 27 cells: nine operators (`NUL` hold, `SIG` attend, `INS` make, `SEG` cut, `CON` link, `SYN` join, `DEF` say what holds, `EVA` test, `REC` change the frame) at three grains (`Ground` the whole space, `Figure` one thing, `Pattern` the whole group). Every act of encryption or provisioning in `app/` is put in the cell it belongs to, and **the folder is the cell**: a module in `app/keys/ins-figure/` makes one sealed thing. A cell with no act is a gap, and says why.', '');
  L.push('Each act says **who put it in its cell**, and that is the thing to doubt first:', '');
  L.push('- `spec`: the owner\'s own assignment (`pharos-spec-v1.md`, `cube-roles.md`, the cell a job has in `node-roles-data.mjs`). Changing it is the owner\'s call.');
  L.push('- `declared`: the code says it itself (a kind\'s `cell`, a module header).');
  L.push('- `nominated`: my reading, where neither covers the act. A proposal and nothing more.', '');
  L.push(`${n.acts} acts (${n.seal} encryption, ${n.provision} provisioning) fill ${n.filled} of ${n.cells} cells; ${n.gaps} cells are typed gaps. Of the acts, ${n.spec} are \`spec\`, ${n.declared} \`declared\`, ${n.nominated} \`nominated\`; ${n.partly} are only partly built (marked ~).`, '');
  L.push('## The cube', '');
  L.push('| | Ground | Figure | Pattern |', '|---|---|---|---|');
  for (const op of ops) {
    const row = ['Ground', 'Figure', 'Pattern'].map((g) => { const o = occ.find((x) => x.op === op && x.grain === g); return o ? gridCell(o) : ''; });
    L.push(`| **${op}** | ${row.join(' | ')} |`);
  }
  L.push('', '## The 27 cells', '');
  L.push('| Cell | Mode, domain, stance | Acts | Where |', '|---|---|---|---|');
  for (const o of occ) {
    const what = `${o.mode} · ${o.domain} · ${o.terrain} · ${o.stance}`;
    if (o.acts.length) L.push(`| \`${o.id}\` | ${what} | ${list(o.acts.map(mark))} | ${list([...new Set(o.acts.map((a) => `\`${a.where[0]}\``))])} |`);
    else L.push(`| \`${o.id}\` | ${what} | **gap** (${o.gap.kind}) | |`);
  }
  L.push('', '## Every act', '');
  L.push('| Act | Cell | Kind | What it is | Built | Quantum | Where |', '|---|---|---|---|---|---|---|');
  for (const a of ACTS) L.push(`| \`${a.id}\` | \`${a.cell}\` | ${KINDS[a.kind]} | ${a.says}${a.note ? ` *${a.note}*` : ''} | ${a.state} | ${a.quantum} | \`${a.where[0]}\` |`);
  L.push('', '## The gaps', '');
  L.push('A cell with no act. `not-built`: a document says what it would be. `none-found`: looked on 2026-12-14 and found nothing, which is a statement about the search, not about the code.', '');
  for (const o of occ.filter((x) => x.gap)) L.push(`- \`${o.id}\` (${o.gap.kind}), ${o.mode} · ${o.stance}: ${o.gap.why}`);
  L.push('', 'Acts that are only partly built (each is a gap inside a filled cell):', '');
  for (const a of ACTS.filter((x) => x.state === 'partly')) L.push(`- \`${a.id}\` in \`${a.cell}\`: ${a.note}`);
  L.push('', '## What a recorded copy gives a future quantum adversary', '');
  L.push('Reasoning and rollout are in `QUANTUM.md` (the root of the repo). Here only where each class sits:', '');
  const why = { hybrid: 'closed', mixed: 'closed for a device made after the hybrid change, open for a device that published a P-256 key before', symmetric: 'no asymmetric agreement here', broken: 'open: P-256 key agreement. **Typed gap.**', forgery: 'a signature: needs the computer at attack time. **Typed gap** (no ML-DSA vendored).', channel: 'the act carries a key in the clear: as safe as its channel. **Typed gap** where the channel is recorded.', none: 'no secret is established here' };
  for (const k of Object.keys(QUANTUM)) if (q[k].length) L.push(`- **${k}** (${why[k]}): ${q[k].map((a) => `\`${a.id}\``).join(', ')}`);
  L.push('', '## Findings', '');
  L.push('Where the map and the code or a written fact disagree. Each says how it could be wrong; none is changed here, because a declared cell is in signed entries and a written fact is the owner\'s.', '');
  for (const f of FINDINGS) L.push(`- **${f.title}.** Evidence: \`${f.evidence[0]}\`, \`${f.evidence[1]}\`. Source: ${f.spec}. *How it could be wrong:* ${f.falsifier}`);
  L.push('', '## Still open, and who decides', '');
  L.push('What is not done, and why it was left. `owner`: a decision, not code. `build`: code that is missing. `reader`: needs the reader, which is another repo\'s. `by-design`: the owner\'s own documents say it is not wanted. `unread`: not looked at. `audit`: needs a person outside.', '');
  for (const o of OPEN) L.push(`- \`${o.id}\` (${o.kind}): **${o.what}** ${o.why}`);
  L.push('', '## Where the files are', '');
  L.push('Moved into `app/keys/<cell>/` (file names unchanged; every import, test, install list and `package.json` path was rewritten):', '');
  for (const [dir, files] of Object.entries(MOVED)) for (const [f, w] of Object.entries(files)) L.push(`- \`app/keys/${dir}/${f}\` (${cellOfDir(dir)}): ${w}`);
  L.push('', 'A moved module that also holds an act in another cell (its folder is its main cell):', '');
  for (const [f, others] of Object.entries(ALSO)) L.push(`- \`app/${f}\`: ${ACTS.filter((a) => a.where[0] === f).map((a) => `\`${a.id}\` in \`${a.cell}\``).join(', ')}`);
  L.push('', 'Mapped where they stand, not moved:', '');
  for (const [f, w] of Object.entries(STAYS)) L.push(`- \`app/${f}\`: ${w}`);
  const placed = Object.values(UNPLACED).filter((w) => w.startsWith('placed:')).length;
  L.push('', `Modules in \`app/\` outside \`keys/\` and \`hyphae/\` that use a cipher, a key derivation or a signature: ${Object.keys(UNPLACED).length}. ${placed} are placed by an act above and stay where they are; the other ${Object.keys(UNPLACED).length - placed} are **not placed**, each with its reason. The test finds the same set by reading \`app/\`, so it cannot grow unseen:`, '');
  for (const [f, w] of Object.entries(UNPLACED)) L.push(`- \`app/${f}\`: ${w}`);
  L.push('', '## What checks this', '');
  L.push('`test/keys-map.test.mjs`: every cell holds an act or a typed gap, never both; every `where` still has its string; this file is exactly what `render` writes; the folder of a moved module is the cell of every act that points into it; no module that uses a cipher, a key derivation or a signature is outside the map without a reason; every `broken` act is named in `QUANTUM.md`.');
  return L.join('\n') + '\n';
}

const { fileURLToPath } = await import('node:url');
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fs = await import('node:fs'), path = await import('node:path');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8')), out = render(cells);
  if (process.argv.includes('--write')) { fs.writeFileSync(path.join(here, 'README.md'), out); console.log('wrote app/keys/README.md'); } else process.stdout.write(out);
}
