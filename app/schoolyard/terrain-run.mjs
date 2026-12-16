// terrain-run.mjs (terrain-PREREG.md): kinds of button induced by terrainInduction (Penelope's organs/terrain) from what pressing them does,
// for a stated errand. A kind is for someone: the for-whom is declared, and each for-whom hands in different consequences.
import fs from 'node:fs';
import { home } from './env.mjs';
import { createRecorder } from './cube-record.mjs';
import * as pharos from './log.mjs';

// terrain induction is Penelope's work product now (organs/terrain, ported from Zenodotus on the owner's direction); this repo is handed her folder
const T = await import(`${home('PENELOPE_TERRAIN', "Penelope's organs/terrain folder")}/terrain-induction.mjs`);
const occ = fs.readFileSync(new URL('./consequence-results.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.occurrence)
  .map((o, i) => ({ ...o, ref: `${o.label}@${o.phase}#${o.seed}`, order: i + 1, feats: Object.fromEntries(o.V.map((f) => { const [, k, v] = f.split(':'); return [k, v]; })) }));
const SAV = ['Save', 'Confirm', 'Done', 'Schedule it', 'Create'], REF = ['Cancel', 'Close', 'Discard', 'Never mind'];
const FOR_WHOM = { A: { errand: 'get this event saved', keys: ['stored', 'window', 'error', 'buttons', 'afterbuttons'] }, B: { errand: 'see more of the form', keys: ['window', 'buttons', 'afterbuttons'] } };
const STAMP = Date.now(), rec = createRecorder({ log: pharos, writer: 'prentice', run: `terrain-${STAMP}` });
const rngOf = (seed) => { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; };
const sigs = (o, keys) => new Set(keys.map((k) => `${k}="${o.feats[k]}"`));

/** kinds induced on these presses, for these consequences; { kinds: [{ id, members, sigs, cohesion, threshold }], diag } */
function induce(rows, keys, shuffle = null, all = false) {
  const deal = (xs, seed) => { const r = rngOf(seed), d = [...xs]; for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; };
  let vec = rows.map((o) => o.feats), wit = rows.map((o) => `probe:${o.phase}:${o.seed}`), pos = rows.map((o) => o.order);
  if (shuffle !== null) vec = deal(vec, shuffle);
  if (all) { wit = deal(wit, shuffle + 1); pos = deal(pos, shuffle + 2); }   // the module also reads where in the sequence a press was, and who witnessed it
  const entries = rows.flatMap((o, i) => keys.map((k) => T.terrainEvidence({ id: `${o.ref}:${k}`, entityRef: o.ref, featureKey: k, featureValue: vec[i][k], witness: wit[i], sequencePosition: pos[i] })));
  const idx = T.createTerrainInductionIndex(entries, {});
  const cand = T.terrainInductionCandidates(idx);
  return { kinds: cand.map((c) => ({ id: c.kindKey, members: new Set(c.memberRefs), sigs: new Set(c.structuralSignatures), cohesion: c.cohesionNull?.observed, threshold: c.cohesionNull?.threshold, standing: c.standing })), diag: idx.populationKindDiagnostics };
}
const roleOf = new Map(occ.map((o) => [o.ref, o.role]));
const majority = (refs) => { const c = {}; for (const r of refs) c[roleOf.get(r)] = (c[roleOf.get(r)] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0]; };
const pct = (a, b) => (b ? `${a} of ${b} (${Math.round((100 * a) / b)}%)` : 'none');

function report(name, rows, { kinds, diag }) {
  const inKind = new Map(); for (const k of kinds) for (const m of k.members) inKind.set(m, k.id);
  const pure = kinds.reduce((n, k) => n + [...k.members].filter((m) => roleOf.get(m) === majority(k.members)).length, 0), placed = inKind.size;
  const preSaver = rows.filter((o) => o.phase === 'pre' && o.role === 'saver'), count = {};
  for (const o of preSaver) if (inKind.has(o.ref)) count[inKind.get(o.ref)] = (count[inKind.get(o.ref)] || 0) + 1;
  const star = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
  const postSavers = rows.filter((o) => o.phase === 'post' && o.role === 'saver' && REF.includes(o.label)), postDismissers = rows.filter((o) => o.phase === 'post' && o.role === 'dismisser' && SAV.includes(o.label));
  const rename = star ? postSavers.filter((o) => inKind.get(o.ref) === star).length : 0, collision = star ? postDismissers.filter((o) => inKind.get(o.ref) === star).length : 0;   // no saver kind formed: nothing is in it (a press in no kind is not in K*)
  let together = 0, pairs = 0;
  for (const phase of ['pre', 'post']) { const s = rows.filter((o) => o.phase === phase && o.role === 'saver' && inKind.has(o.ref)), d = rows.filter((o) => o.phase === phase && o.role === 'dismisser' && inKind.has(o.ref)); for (const a of s) for (const b of d) { pairs++; together += inKind.get(a.ref) === inKind.get(b.ref); } }
  console.log(`${name}: ${kinds.length} kinds (sizes ${kinds.map((k) => k.members.size).join(', ')}); cohesion over null threshold ${kinds.map((k) => `${(k.cohesion ?? 0).toFixed(2)}/${(k.threshold ?? 0).toFixed(2)}`).join(', ')}; ${diag.validated ?? 0} validated; standing ${[...new Set(kinds.map((k) => k.standing))].join('/') || '-'}`);
  console.log(`    in a kind ${pct(placed, rows.length)}; role purity ${pct(pure, placed)}; renamed savers in the saver kind${star ? '' : ' (none formed)'} ${pct(rename, postSavers.length)}; saving-labelled dismissers in it ${pct(collision, postDismissers.length)}; (saver, dismisser) pairs in one kind ${pct(together, pairs)}`);
  return { kinds: kinds.length, purity: placed ? pure / placed : 0, rename: postSavers.length ? rename / postSavers.length : 0, collision: postDismissers.length ? collision / postDismissers.length : 0, together: pairs ? together / pairs : 0 };
}

/** transfer: kinds from the presses whose label is not held out, then each held-out press placed by the signatures it matches */
function transfer(name, keys, shuffle, all = false) {
  const labels = [...new Set(occ.map((o) => o.label))].sort(), held = new Set(labels.filter((_l, i) => i % 2 === 1));
  const train = occ.filter((o) => !held.has(o.label)), test = occ.filter((o) => held.has(o.label));
  const { kinds } = induce(train, keys, shuffle, all);
  const kindRole = new Map(kinds.map((k) => [k.id, majority(k.members)]));
  let right = 0, wrong = 0, undecided = 0;
  for (const o of test) { const mine = sigs(o, keys), score = kinds.map((k) => [...k.sigs].filter((s) => mine.has(s)).length / (k.sigs.size || 1)), top = Math.max(0, ...score); if (!kinds.length || top === 0 || score.filter((s) => s === top).length > 1 && new Set(kinds.filter((_k, i) => score[i] === top).map((k) => kindRole.get(k.id))).size > 1) { undecided++; continue; } const k = kinds[score.indexOf(top)]; kindRole.get(k.id) === o.role ? right++ : wrong++; }
  const commonest = Object.entries(test.reduce((c, o) => ((c[o.role] = (c[o.role] || 0) + 1), c), {})).sort((a, b) => b[1] - a[1])[0];
  console.log(`    transfer (${held.size} labels held out, ${test.length} presses): placed in a kind of their own role ${pct(right, test.length)}, in the wrong kind ${wrong}, undecided ${undecided}; commonest-role guess (${commonest?.[0]}) ${pct(commonest?.[1] ?? 0, test.length)}`);
  return { right, wrong, undecided, n: test.length, guess: commonest?.[1] ?? 0 };
}

console.log(`presses ${occ.length} (pre ${occ.filter((o) => o.phase === 'pre').length}, post ${occ.filter((o) => o.phase === 'post').length}); labels ${new Set(occ.map((o) => o.label)).size}`);
console.log('name rule (by construction): rename 0%, collision 100%, an unseen label cannot be placed');
const out = {};
for (const [who, f] of Object.entries(FOR_WHOM)) for (const [ctl, shuffle, all] of [['real', null, false], ['shuffled consequences only', 5, false], ['shuffled consequences, order and witness', 5, true]]) {
  console.log(`\n== for-whom ${who}: "${f.errand}" (${ctl})`);
  const run = induce(occ, f.keys, shuffle, all), r = report(`${who} ${ctl}`, occ, run), t = transfer(`${who} ${ctl}`, f.keys, shuffle, all);
  out[`${who}-${ctl}`] = { ...r, transfer: t };
  const d = rec.record('DEF', { claim: 'the same label is the same kind', forWhom: { who, errand: f.errand }, control: ctl }, 'Ground');
  for (const k of run.kinds) rec.record('DEF', { kind: k.id, forWhom: { who, errand: f.errand }, control: ctl, members: k.members.size, cohesion: k.cohesion, threshold: k.threshold, standing: k.standing }, 'Ground');
  rec.check(d, { forWhom: who, control: ctl, ...r, transfer: t }, 'Pattern');
}
fs.writeFileSync(new URL('./terrain-results.json', import.meta.url), JSON.stringify(out, null, 1));
process.exit(0);
