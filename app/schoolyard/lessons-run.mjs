// lessons-run.mjs (lessons-PREREG.md): the existing trace learner on the downloaded lessons, on tasks it never saw.
import os from 'node:os';
import crypto from 'node:crypto';
import { createLearner, features } from './traces.mjs';

const pharos = await import('./log.mjs');
const log = pharos.open('default', { writer: 'schoolyard-lessons' });
const all = pharos.current(log, { kind: 'lesson' }).map((e) => ({ addr: e.addr, ...e.body })).filter((l) => !l.void && l.r?.t && l.o?.length && l.g);
const hash = (s) => crypto.createHash('sha256').update(s).digest().readUInt32BE(0);
const group = (l) => (l.s === 'weblinx' ? l.addr.split(':')[1] : l.g);
const train = all.filter((l) => hash(group(l)) % 5 !== 0).sort((a, b) => hash(a.addr) - hash(b.addr));
const test = all.filter((l) => hash(group(l)) % 5 === 0);
const words = (s) => new Set(features(s).filter((f) => f.startsWith('w ')));
const overlap = (g, c) => { const a = words(g); return [...words(c)].filter((w) => a.has(w)).length; };
const credit = (scores) => { const top = Math.max(...scores), n = scores.filter((s) => s === top).length; return scores[0] === top ? 1 / n : 0; };   // choice 0 is the right one

console.log(`lessons ${all.length}: train ${train.length}, test ${test.length} (${new Set(test.map(group)).size} tasks never trained on)`);
for (const size of [0, 100, 1000, train.length]) {
  const labels = createLearner(), clicked = createLearner();
  for (const l of train.slice(0, size)) {
    labels.learn(l.g, l.r.t);
    clicked.learn(l.r.t, 'yes');
    for (const o of l.o) clicked.learn(o, 'no');
  }
  const yes = (label) => { const j = clicked.judge(label); return !j.order.length ? 0 : j.order[0] === 'yes' ? j.margin : -j.margin; };
  const sum = { CHANCE: 0, WORDS: 0, LABELS: 0, CLICKED: 0, BOTH: 0 };
  for (const l of test) {
    const choices = [l.r.t, ...l.o];
    const w = choices.map((c) => overlap(l.g, c)), k = choices.map(yes);
    const order = size ? labels.rank(l.g) : [];
    const lab = choices.map((c) => { const at = order.indexOf(c); return at < 0 ? -1e9 : -at; });
    sum.CHANCE += 1 / choices.length;
    sum.WORDS += credit(w);
    sum.LABELS += credit(lab);
    sum.CLICKED += credit(k);
    sum.BOTH += credit(w.map((v, i) => v * 1e6 + k[i]));
  }
  console.log(`after ${String(size).padStart(5)} lessons: ${Object.entries(sum).map(([a, v]) => `${a} ${(100 * v / test.length).toFixed(1)}%`).join('  ')}`);
}
