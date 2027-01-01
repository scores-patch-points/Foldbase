// Mends one function of a real file. She asks of each place in it: what would have to be so here for the failing examples to
// come right and the others to stay right? That is a void; she fills it from what is in scope, writes the change, runs it.
// Runs only inside the sandbox. Needs node --experimental-vm-modules, and the folder of the `typescript` package in
// AUDREY_TS or in `typescript` (it only reads code). Counted, never timed.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { canon } from './box/same.mjs';

const MARGIN = 8, STAGES = 3, FILLS = 14, SAID = 6; // SAID: bits for each text the statement quotes that the function does not hold
const rng = (seed) => { let s = seed | 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const organ = async (name) => { for (const f of [`../${name}/${name}.mjs`, `../${name}/index.mjs`]) { const at = new URL(f, import.meta.url); if (fs.existsSync(at)) { try { return await import(at.href); } catch { return null; } } } return null; };
let kit = null;
const tools = async (typescript) => {
  if (kit) return kit;
  if (typescript) process.env.AUDREY_TS = typescript;
  return kit = { ...await import('./read.mjs'), ...await import('./watch.mjs'), ...await import('./fill.mjs'), lint: (await import('./codec-ts.mjs')).undefinedNames, parses: (await import('./codec-ts.mjs')).parses };
};
const purseOf = (limit) => ({ spent: 0, limit, take() { if (this.spent >= this.limit) return false; this.spent++; return true; } });

/** Reads and watches the function, tries values at each place, and fills what could be filled.
 *  -> { places in order of blame: [{ place, void, fills }], tried, programs } */
async function look(task, text, k, purses, added = []) {
  const f = task.fns[0], read = k.readFunction(text, task.edit, f.name);
  if (!read) return null;
  read.added = added; // new arguments: older callers do not give them
  const w = await k.watch(task, text, read), said = k.quoted(task.say ?? '');
  const failing = f.visible.map((_, i) => i).filter((i) => !w.seen[i].ok), passing = f.visible.map((_, i) => i).filter((i) => w.seen[i].ok);
  const met = (p, list) => list.filter((e) => w.rows[p.id].some((r) => r.ex === e)).length;
  const blamed = read.places.map((place) => { const a = met(place, failing), b = met(place, passing); return { place, share: a ? a / Math.sqrt(failing.length * (a + b)) : 0, fixed: [], ways: {}, fills: [] }; });
  const live = blamed.filter((b) => b.share > 0).sort((a, b) => b.share - a.share || (a.place.end - a.place.start) - (b.place.end - b.place.start) || a.place.id - b.place.id);
  const lists = []; // every value worth trying, place by place
  for (const b of live) for (const ex of failing) { const others = w.rows[b.place.id].filter((r) => r.ex !== ex); const c = k.choices(b.place, w, ex, f.visible[ex].want, others); if (c.length) lists.push({ b, ex, c }); }
  const room = Math.floor(purses.tries.limit * 0.6 - purses.tries.spent * 0.6);
  let each = 60; while (each > 1 && lists.reduce((s, l) => s + Math.min(each, l.c.length), 0) > room) each--;
  for (const { b, ex, c } of lists) for (const one of c.slice(0, each)) {
    if ((b.ways[ex] ??= []).length >= 6 || !purses.tries.take()) break;
    let ok = false;
    try { ok = w.put(b.place.id, ex, (n, own) => { if (n >= one.vals.length) return own(); return k.copy(one.vals[n]); }); } catch { ok = false; }
    if (ok) b.ways[ex].push(one.vals);
  }
  for (const b of live) b.fixed = failing.filter((e) => b.ways[e]?.length);
  const order = (a, b) => b.fixed.length - a.fixed.length || b.share - a.share || (a.place.end - a.place.start) - (b.place.end - b.place.start) || a.place.id - b.place.id;
  const able = live.filter((b) => b.fixed.length).sort(order);
  for (const b of able.slice(0, FILLS)) {
    const rows = w.rows[b.place.id].filter((r) => passing.includes(r.ex) || b.fixed.includes(r.ex)).slice(0, 60);
    const own = purseOf(Math.min(35_000, purses.programs.limit - purses.programs.spent));
    const at = k.bank(b.place, read, rows, said, own); purses.programs.spent += own.spent;
    let sets = [{ sum: 0, pick: {} }]; // which of the values that work, for each failing example
    for (const e of b.fixed) sets = sets.flatMap((s) => b.ways[e].map((_, i) => ({ sum: s.sum + i, pick: { ...s.pick, [e]: i } }))).sort((x, y) => x.sum - y.sum).slice(0, 24);
    for (const { pick } of sets) {
      const n = {}, want = rows.map((r) => { const i = n[r.ex] = (n[r.ex] ?? -1) + 1; return r.ex in pick ? b.ways[r.ex][pick[r.ex]][i] : r.old; });
      b.void ??= { want: rows.map((r, i) => ({ ex: r.ex, want: want[i] })) };
      for (const x of k.fill(at, b.place, want)) b.fills.push({ ...x, want });
    }
    const seen = new Set();
    b.fills = b.fills.map((x) => { const edited = put(text, b.place, x.src), body = edited.slice(read.start, read.end + edited.length - text.length); return { ...x, text: edited, bits: x.bits + SAID * said.texts.filter((t) => t && !body.includes(t) && !body.includes(JSON.stringify(t).slice(1, -1))).length }; })
      .sort((x, y) => x.bits - y.bits || (x.src < y.src ? -1 : 1)).filter((x) => x.text !== text && !seen.has(x.text) && seen.add(x.text)).slice(0, 16);
  }
  const cost = (b) => (b.fills.length ? b.fills[0].bits : Infinity);
  const ranked = [...able].sort((a, b) => b.fixed.length - a.fixed.length || (cost(a) === cost(b) ? 0 : cost(a) - cost(b)) || order(a, b));
  return { read, w, failing, passing, ranked: [...ranked, ...live.filter((b) => !b.fixed.length), ...blamed.filter((b) => b.share === 0)] };
}
/** The change as exact bytes: cut and join, no replacement marks to be misread. */
const put = (text, place, src) => {
  const raw = place.chunk ? (/^"(?:[^"\\$`]|\\")*"$/.test(src) ? JSON.parse(src) : `\${${src}}`) : /^\(\(.*\)\)$/s.test(src) && !src.includes(') ') ? src.slice(1, -1) : src;
  return text.slice(0, place.start) + raw + text.slice(place.end);
};
const show = (b, f) => ({ place: b.place.text.slice(0, 160), at: b.place.start, examples: b.fixed, want: (b.void?.want ?? []).filter((x) => b.fixed.includes(x.ex)).slice(0, 8), check: `with this value here, ${f.name} gives the wanted answer on these examples and the others stay as they are` });

/** Where is the fault? The places of the function, likeliest first. */
export async function blame(task, { budget = 2000, programs = 500_000, typescript } = {}) {
  const k = await tools(typescript), purses = { tries: purseOf(budget), programs: purseOf(programs) }, l = await look(task, task.files[task.edit], k, purses);
  return l && { places: l.ranked.map((b) => ({ start: b.place.start, end: b.place.end, text: b.place.text, fixes: b.fixed.length, best: b.fills[0]?.src })), failing: l.failing.length, tried: purses.tries.spent, programs: purses.programs.spent };
}

/** Slightly changed copies of the shown inputs, always the same ones. */
const nudged = (visible) => {
  const out = [], one = (v) => (typeof v === 'number' ? [v + 1, 0] : typeof v === 'boolean' ? [!v] : typeof v === 'string' ? [`${v}x`, v.slice(1)] : Array.isArray(v) ? [v.slice(1), [...v, ...v]] : v && typeof v === 'object' ? Object.keys(v).flatMap((k) => [...one(v[k]).map((x) => ({ ...v, [k]: x })), Object.fromEntries(Object.entries(v).filter(([q]) => q !== k))]) : ['x']);
  for (const c of visible) c.args.forEach((a, i) => one(a).forEach((x) => out.push({ args: c.args.map((y, j) => (i === j ? x : y)), want: null })));
  const seen = new Set(visible.map((c) => canon(c.args))); return out.filter((c) => !seen.has(canon(c.args)) && seen.add(canon(c.args))).slice(0, 60);
};
const hasher = async () => { const t = await organ('tongue'); return t?.hashOf ?? ((x) => createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex')); };

/** If nothing small fills a void, the search `grow` is asked, with what is in scope as its arguments. */
async function ask(b, l, { lib, counts, seed, purses, k, text }) {
  const grow = await organ('grow'), tongue = await organ('tongue');
  if (!grow?.solve || !tongue?.print || !lib || !b.void) return [];
  const rows = l.w.rows[b.place.id].filter((r) => l.passing.includes(r.ex) || b.fixed.includes(r.ex)).slice(0, 60), want = b.void.want.map((x) => x.want), sources = [...b.place.names, ...l.read.module, ...b.place.subs];
  const type = (vals) => { const ts = new Set(vals.map((v) => (Array.isArray(v) ? 'list' : v === null ? 'none' : typeof v))); if (ts.size !== 1) return null; const [t] = ts; if (t === 'list') { const xs = vals.flat(); return xs.every((x) => typeof x === 'number') ? ['num'] : xs.every((x) => typeof x === 'string') ? ['str'] : null; } return { number: 'num', string: 'str', boolean: 'bool' }[t] ?? null; };
  const ret = type(want), taken = new Set(), params = [];
  if (!ret) return [];
  sources.forEach((s, i) => { if (params.length >= 8 || (i >= b.place.names.length && i < b.place.names.length + l.read.module.length)) return; const vals = rows.map((r) => (r.env[i] ? r.env[i].v : undefined)); if (!vals.every((v) => k.data(v))) return; const t = type(vals), key = canon(vals); if (t && !taken.has(key)) { taken.add(key); params.push({ s, t, vals }); } });
  if (!params.length) return [];
  const seen = new Map(); rows.forEach((_, r) => { const args = params.map((p) => p.vals[r]); seen.set(canon(args), { args, want: want[r] }); });
  const fn = { name: 'filled', params: params.map((p, i) => [`a${i}`, p.t]), ret, visible: [...seen.values()] }, left = Math.min(100_000, purses.programs.limit - purses.programs.spent);
  if (left < 1000) return [];
  try {
    const g = await grow.solve(fn, { lib, counts, signs: tongue.signs(fn, ''), helpers: {}, refused: [], budget: left, seed, useBack: true });
    purses.programs.spent += g.tried;
    return g.fits.slice(0, 4).map((x) => ({ src: `(${tongue.print(x.program, 'filled', lib)})(${params.map((p) => p.s).join(', ')})`, bits: x.bits + 6, how: ['grow'] })).map((x) => ({ ...x, text: put(text, b.place, x.src) }));
  } catch { return []; }
}

export async function mend(task, { lib = null, counts = {}, budget = 2000, programs = 500_000, seed = 7, refused = [], typescript } = {}) {
  const k = await tools(typescript), f = task.fns[0], acts = [], purses = { tries: purseOf(budget), programs: purseOf(programs) }, no = new Set(refused), hash = no.size ? await hasher() : null;
  const was = task.files[task.edit], names = new Set(k.lint(was, task.edit));
  const act = (op, body, depth, of) => { acts.push({ op, body, depth, ...(of === undefined ? {} : { of }) }); return acts.length - 1; };
  const done = (text, status, lacking, more = {}) => ({ text, status, lacking, tried: purses.tries.spent, programs: purses.programs.spent, acts, ...more });
  const test = async (text) => { if (!purses.tries.take()) return null; return k.tryFile(task, text, f.visible); };
  const clean = (text) => k.parses(text, task.edit) && k.lint(text, task.edit).every((n) => names.has(n));
  let text = k.withArguments(was, task.edit, f.name, f.params), change = [], lacking = [];
  const added = text === was ? [] : f.params.map(([n]) => n).filter((n) => !k.readFunction(was, task.edit, f.name)?.places.some((p) => p.names.includes(n)));
  if (text !== was) { act('INS', { what: 'arguments the task names and the function lacks', now: f.params.map(([n]) => n) }, 0); change.push('arguments'); }
  for (let stage = 0; stage < STAGES; stage++) {
    let l; try { l = await look(task, text, k, purses, added); } catch (e) { return done(null, 'none', [{ what: `the function could not be watched: ${String(e?.message ?? e).slice(0, 160)}`, bare: true }]); }
    if (!l) return done(null, 'none', [{ what: `no function ${f.name} that can be read`, bare: true }]);
    const able = l.ranked.filter((b) => b.fixed.length), full = able.filter((b) => b.fixed.length === l.failing.length);
    if (!l.failing.length) return done(text === was ? null : text, text === was ? 'none' : 'guess', [{ what: 'every shown example passes already', bare: true }]);
    for (const b of able.slice(0, FILLS)) b.act = act('DEF', show(b, f), stage);
    if (stage === 0) lacking = able.length ? [show((full[0] ? full : able)[0], f)] : [{ what: 'no value put in at any one place mends an example', examples: l.failing, bare: true }];
    for (const b of full.slice(0, 4)) if (!b.fills.length) b.fills = await ask(b, l, { lib, counts, seed, purses, k, text });
    const right = [];
    const offers = full.flatMap((b) => b.fills.map((x) => ({ b, ...x }))).sort((x, y) => x.bits - y.bits || x.b.place.id - y.b.place.id || (x.src < y.src ? -1 : 1));
    for (const o of offers) {
      if (right.length && (o.bits > right[0].bits + MARGIN || right.length >= 8)) break;
      if (no.size && no.has(hash(o.text))) continue;
      const r = await test(o.text); if (!r) break;
      const ok = r.every((x) => x.ok), i = act('INS', { at: o.b.place.start, was: o.b.place.text.slice(0, 160), now: o.src.slice(0, 400), how: o.how, bits: Math.round(o.bits * 10) / 10 }, stage + 1, o.b.act);
      act('EVA', { holds: ok, passed: r.filter((x) => x.ok).length, of: r.length }, stage + 1, i);
      if (ok && clean(o.text)) right.push(o);
    }
    if (right.length) {
      const [best] = right, fresh = nudged(f.visible), a = await k.tryFile(task, best.text, fresh);
      let differ = null;
      for (const o of right.slice(1)) { const z = await k.tryFile(task, o.text, fresh); const i = a.findIndex((x, j) => canon(x.got) !== canon(z[j].got) || !!x.threw !== !!z[j].threw); if (i >= 0) { differ = { args: fresh[i].args, gives: a[i].got ?? null, other: z[i].got ?? null, now: o.src.slice(0, 400) }; break; } }
      const pays = best.bits + MARGIN <= l.failing.reduce((s, e) => s + 4 + k.costOf(f.visible[e].want), 0);
      change.push(best.src); act('REC', { at: best.b.place.start, was: best.b.place.text.slice(0, 160), now: best.src.slice(0, 400), after: 'a failing check' }, stage, best.b.act);
      const status = !differ && pays && stage === 0 ? 'offer' : 'guess';
      return done(best.text, status, status === 'offer' ? [] : [{ ...show(best.b, f), what: differ ? 'another mending fits as well and answers this input differently' : stage ? 'put right step by step, not by one cause' : 'the mending is as long as the answers it explains' }], { change, bits: best.bits, ask: differ });
    }
    // nothing mends them all at once: keep the cheapest change that mends some and breaks none, and look again
    let part = null;
    for (const o of able.flatMap((b) => b.fills.slice(0, 4).map((x) => ({ b, ...x }))).sort((x, y) => y.b.fixed.length - x.b.fixed.length || x.bits - y.bits).slice(0, 40)) {
      const r = await test(o.text); if (!r) break;
      const n = r.filter((x) => x.ok).length;
      if (r.every((x, i) => x.ok || l.failing.includes(i)) && n > l.passing.length && clean(o.text)) { part = { ...o, n }; break; }
    }
    if (!part || stage === STAGES - 1) { for (const b of able.slice(0, FILLS)) if (!b.fills.length) act('NUL', { place: b.place.text.slice(0, 160), why: 'nothing small in scope gives these values' }, stage + 1, b.act); break; }
    act('REC', { at: part.b.place.start, was: part.b.place.text.slice(0, 160), now: part.src.slice(0, 400), after: 'a failing check', mends: part.n - l.passing.length, still: f.visible.length - part.n }, stage, part.b.act);
    text = part.text; change.push(part.src);
  }
  return done(null, 'none', lacking, { change });
}

/** The control: the same places, the same pieces, drawn at random, as many tries. The first that fits is handed in. */
export async function mendAtRandom(task, { budget = 2000, seed = 7, refused = [], typescript } = {}) {
  const k = await tools(typescript), f = task.fns[0], u = rng(seed), pick = (xs) => xs[Math.floor(u() * xs.length)], no = new Set(refused), hash = no.size ? await hasher() : null;
  const text = k.withArguments(task.files[task.edit], task.edit, f.name, f.params), read = k.readFunction(text, task.edit, f.name);
  if (!read) return { text: null, status: 'none', lacking: [], tried: 0, acts: [] };
  const said = k.quoted(task.say ?? ''), wanted = f.visible.flatMap((c) => k.inside(c.want)).filter((v) => k.data(v));
  const w = await k.watch(task, text, read), fields = new Map();
  const leaf = (p) => {
    const r = u();
    if (r < 0.2) return `(${k.literal(pick([0, 1, 2, '', ' ', true, false, null, ...read.literals, ...said.texts, ...said.numbers]))})`;
    if (r < 0.4) return `(${k.literal(pick(wanted))})`;
    if (r < 0.5) return p.chunk ? k.literal(p.value) : `(${p.text})`;
    const all = [...p.names, ...read.module.filter((x) => read.used.includes(x)), ...p.subs]; if (!all.length) return '0';
    const s = pick(all), i = [...p.names, ...read.module, ...p.subs].indexOf(s), key = `${p.id}:${s}`;
    if (!fields.has(key)) fields.set(key, [...new Set(w.rows[p.id].flatMap((x) => { const v = x.env[i]?.v; return k.plain(v) ? Object.keys(v).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n)) : []; }))].slice(0, 24));
    const fs2 = fields.get(key); return fs2.length && u() < 0.7 ? `(${s})?.${pick(fs2)}` : `(${s})`;
  };
  const make = (p) => { const r = u(); if (r < 0.35) return leaf(p); if (r < 0.45) return pick(k.ONE)[2](leaf(p)); if (r < 0.75) return pick(k.TWO)[2](leaf(p), leaf(p)); return `(${pick(k.TWO)[2](leaf(p), leaf(p))} ? ${leaf(p)} : ${p.chunk ? k.literal(p.value) : `(${p.text})`})`; };
  let tried = 0;
  while (tried < budget) {
    tried++;
    const p = pick(read.places), now = make(p), edited = put(text, p, now);
    if (no.size && no.has(hash(edited))) continue;
    if ((await k.tryFile(task, edited, f.visible)).every((x) => x.ok)) return { text: edited, status: 'guess', lacking: [{ what: 'drawn at random', now }], tried, acts: [], change: [now] };
  }
  return { text: null, status: 'none', lacking: [], tried, acts: [] };
}
