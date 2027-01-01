// "It fits" is not enough. When the search wrote a function because it fits the examples, this runs the other
// expressions that fitted them just as well, on inputs made by small changes to the examples' own, and finds an
// input where they part. That input is the example worth asking the person for.
//   findRivals({ repo, extra, changed, exs, name, file, base, offers, kept }) ->
//        { others, apart, ask: { call, answers: [{ value, expression, chosen }] } | null }
// Runs only in the sandbox. Does NOT: know which one is right, or see fits the search never reached.
import fs from 'node:fs';
import path from 'node:path';
import { copyRepo, dropBox } from './tools.mjs';
import { sandbox } from './deps.mjs';
import { canon, applyEdit } from './propose/common.mjs';

/** A value written as code. */
export function show(v) {
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${show(x)}`).join(', ')} }`;
  return typeof v === 'string' ? JSON.stringify(v) : Object.is(v, -0) ? '-0' : String(v);
}
/** Inputs near a value, of the same kind. */
export function around(v) {
  if (typeof v === 'number') return [v + 1, v - 1, 0, -v, v * 2, 7];
  if (typeof v === 'string') return ['', v + v, [...v].reverse().join(''), v.toUpperCase(), v.slice(1), `${v} b`];
  if (typeof v === 'boolean') return [!v];
  if (Array.isArray(v)) return [[], [...v].reverse(), v.slice(1), [...v, ...v], ...(v.length ? around(v[0]).slice(0, 3).map((x) => [x, ...v.slice(1)]) : [])];
  if (v && typeof v === 'object') return Object.keys(v).flatMap((k) => around(v[k]).slice(0, 2).map((x) => ({ ...v, [k]: x })));
  return [];
}
export function inputs(exs, max = 60) {
  const seen = new Set(exs.map((e) => canon(e.args))), out = [];
  const add = (args) => { const k = canon(args); if (!seen.has(k)) { seen.add(k); out.push(args); } };
  for (const e of exs) for (const f of exs) if (e.args.length === f.args.length) e.args.forEach((_, i) => add(e.args.map((x, j) => (j === i ? f.args[i] : x))));
  for (const e of exs) e.args.forEach((x, i) => { for (const y of around(x)) add(e.args.map((z, j) => (j === i ? y : z))); });
  return out.slice(0, max);
}

export function findRivals({ repo, extra = null, modules = false, changed, exs, name, file, base, offers, kept }) {
  const mine = offers.filter((o) => o.target === name), chosen = mine.findIndex((o) => o.start === kept.start && o.end === kept.end && o.text === kept.text);
  const none = { others: Math.max(0, mine.length - 1), apart: 0, ask: null };
  if (chosen < 0 || mine.length < 2) return none;
  const tries = inputs(exs);
  const { box, root } = copyRepo(repo, { modules });
  try {
    for (const [f, t] of Object.entries({ ...(extra ?? {}), ...changed })) if (t != null) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); }
    const ext = path.extname(file), copies = mine.map((o, i) => { const p = path.join(root, `${file.slice(0, -ext.length)}.rival${i}${ext}`); fs.writeFileSync(p, applyEdit(base, o)); return p; });
    const runner = path.join(box, 'tmp', 'rivals.mjs');
    // values go across as source text, so undefined, NaN and -0 survive
    fs.writeFileSync(runner, `const show = ${show.toString()};
const tries = () => [${tries.map(show).join(',\n')}], out = [];
for (const p of ${JSON.stringify(copies)}) { let f = null; try { const m = await import(p); f = m[${JSON.stringify(name)}] ?? m.default?.[${JSON.stringify(name)}]; } catch {}
  out.push(typeof f !== 'function' ? null : tries().map((a) => { try { return show(f(...a)); } catch { return 'an error'; } })); }
process.stdout.write('\\nRIVALS' + JSON.stringify(out));`);
    const r = sandbox.node(box, [runner], { timeout: 20_000 }), at = (r.stdout ?? '').lastIndexOf('RIVALS');
    if (at < 0) return none;
    const got = JSON.parse(r.stdout.slice(at + 6)); if (!got[chosen]) return none;
    const said = mine.map((o) => /return ([\s\S]*?);?\s*\}\s*$/.exec(o.text)?.[1] ?? o.text);
    const apart = new Set(); let best = null;
    tries.forEach((args, t) => {
      const groups = new Map();
      got.forEach((g, i) => { if (!g) return; if (g[t] !== got[chosen][t]) apart.add(i); if (!groups.has(g[t])) groups.set(g[t], i); });
      if (groups.size < 2) return;
      const odd = [...groups.keys()].filter((v) => /^(an error|undefined|NaN|-?Infinity)$/.test(v)).length;
      const call = `${name}(${args.map(show).join(', ')})`, score = (groups.size - odd) * 1000 - odd * 100 - call.length;
      if (!best || score > best.score) best = { score, call, answers: [...groups].map(([value, i]) => ({ value, expression: said[got[chosen][t] === value ? chosen : i], chosen: got[chosen][t] === value })) };
    });
    return { others: mine.length - 1, apart: apart.size, ask: best ? { call: best.call, answers: best.answers.sort((a, b) => b.chosen - a.chosen) } : null };
  } finally { dropBox(box); }
}
