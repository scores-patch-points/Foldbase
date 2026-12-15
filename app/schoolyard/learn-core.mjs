// learn-core.mjs: an attempt's trace, and the kinds of mistake induced from attempts (learn-PREREG.md). Shared by the runners.
import { home } from './env.mjs';
import os from 'node:os';

const { characteristicSetKinds } = await import(`${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native/kernel/kind-functional-induction.js`);
export const words = await import('./nomodel.mjs');
export const reader = await import('./panini-pick.mjs');
const DRAWS = 999, ALPHA = 0.05, SEED = 20261214;

// one attempt and its trace: marks observed of the press, nothing about whether it was right
export async function attempt(arm, e, links) {
  const lang = e.lang || 'en';
  const c = await (arm === 'words' ? words : reader).choose(e.goal, lang, links);
  if (c.pick === null) return { pick: null, trace: [] };
  const errand = c.read ?? await reader.readErrand(e.goal, lang);
  const link = links[c.pick], trace = new Set();
  for (const m of c.matched ?? []) {
    trace.add(`matched-as:${errand.about.includes(m.w) ? 'what-it-is-about' : errand.acts.includes(m.w) ? 'the-act' : 'neither'}`);
    trace.add(`matched-in:${m.where}`);
  }
  if ((c.matched ?? []).length === 1) trace.add('matched:one-word-only');
  if (errand.about.some((w) => !(c.matched ?? []).some((m) => m.w === w))) trace.add('left-unmatched:part-of-what-it-is-about');
  if (c.top[1] && c.top[1].main > c.top[0].main / 2) trace.add('rival:close');
  trace.add(new URL(link.href).host === new URL(e.start).host ? 'goes:same-site' : 'goes:off-site');
  if (lang !== 'en') trace.add('errand:other-language');
  return { pick: c.pick, trace: [...trace].sort() };
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** attempts that pressed -> the kinds of mistake among them */
export function induce(pressed) {
  if (pressed.length < 4) return [];
  const features = new Map(pressed.map((a, i) => [String(i), new Map(a.trace.map((t) => [t, true]))]));
  const found = characteristicSetKinds(features, { draws: DRAWS, alpha: ALPHA, seed: SEED, population: 'agent-attempts' });
  // a kind holds every attempt that carries all its marks, not only the ones the inducer filed under it
  const groups = found.candidates.map((k) => ({ marks: k.structuralSignatures, members: pressed.flatMap((a, i) => (k.structuralSignatures.every((m) => a.trace.includes(m)) ? [i] : [])) }));
  if (!groups.length) return [];
  const wrong = pressed.map((a) => (a.right ? 0 : 1)), base = wrong.reduce((a, b) => a + b, 0) / wrong.length;
  // how surprising a group's wrong count is, in standard deviations of the whole
  const z = (labels, g) => (g.members.reduce((n, i) => n + labels[i], 0) - g.members.length * base) / Math.sqrt(g.members.length * base * (1 - base) || 1);
  const rnd = mulberry(SEED), maxima = [];
  for (let d = 0; d < DRAWS; d++) {
    const s = [...wrong];
    for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
    maxima.push(Math.max(...groups.map((g) => z(s, g))));
  }
  return groups.map((g) => ({ marks: g.marks, members: g.members.length, wrong: g.members.filter((i) => wrong[i]).length, base: +base.toFixed(3), p: (maxima.filter((m) => m >= z(wrong, g)).length + 1) / (DRAWS + 1) }))
    .filter((k) => k.p <= ALPHA);
}
export const holds = (kinds, trace) => kinds.find((k) => k.marks.every((m) => trace.includes(m)));

