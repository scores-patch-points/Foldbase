// fold.mjs: what Claude is given for one step. The work is stigmergic: a step gets the code it touches and the marks left on
// it, not the story. No conversation, no earlier asks, no transcript.
//   parts   the code, unchanged pieces first. `stable` counts those the last call also began with: only that much is worth
//           caching (engine.mjs marks its end); code still moving is paid as plain input
//   tail    what moved: the plan note on the log, the marks, this ask's steps and newest results, and the ask as written (gary.mjs)
// A large file is surfed inside: the pieces that bear on the ask, and one line for each of the others.
import { withoutRepeats } from '../agent-fold.mjs';
import { NEXT } from './gary.mjs';
import { scopeFor, termsOf } from '../vendor/fold/fold-chat-scope.js';
import { emptySummary, buildWarrantRecord, addWarrantRecord, buildRecordSystemMessage, truncate } from '../vendor/fold/fold.js';

export const ROOM = 60_000;      // typed gap: characters one step's prompt is held to
const WHOLE = 6_000;             // typed gap: a file up to this goes whole
const PIECE = 60;                // typed gap: lines a piece is split down to
const PER_FILE = 7_000;          // typed gap: characters of pieces the ask picks in one large file
const SURFED = 2_000;            // typed gap: files the surf reads

const cut = (s, max) => (s.length <= max ? s : `${s.slice(0, max >> 1)}\n[${s.length - max} characters not shown; read a range]\n${s.slice(-(max >> 1))}`);
const fence = (label, text) => `### ${label}\n\`\`\`\n${text}\n\`\`\`\n`;
const indent = (l) => l.length - l.trimStart().length;
const closer = (l) => /^\s*[)\]}<]?[)\]};,>]*\s*$|^\s*<\//.test(l);   // regex-ok: a line that only closes a bracket or tag

/** a text as pieces: split where the indentation returns to the margin, and inside any piece still too long, at the next margin in */
export function piecesOf(text, size = PIECE) {
  const lines = text.split('\n');
  const split = (from, to) => {
    if (to - from <= size) return [[from, to]];
    const margins = lines.slice(from + 1, to - 1).filter((l) => l.trim() && !closer(l)).map(indent);
    const at = margins.length ? Math.min(...margins) : null;
    const starts = [from];
    for (let i = from + 1; i < to; i++) if (at !== null && lines[i].trim() && !closer(lines[i]) && indent(lines[i]) <= at) starts.push(i);
    const got = starts.map((s, k) => [s, starts[k + 1] ?? to]);
    if (got.length === 1) return Array.from({ length: Math.ceil((to - from) / size) }, (_, k) => [from + k * size, Math.min(to, from + (k + 1) * size)]);
    return got.flatMap(([a, b]) => (b - a > size && b - a < to - from ? split(a, b) : [[a, b]]));
  };
  // small neighbours are joined, so a run of one-line declarations is one piece
  const joined = [];
  for (const [a, b] of split(0, lines.length)) { const last = joined.at(-1); if (last && b - last[0] <= 12) last[1] = b; else joined.push([a, b]); }
  return joined.map(([a, b]) => ({ from: a, to: b, text: lines.slice(a, b).join('\n'), head: (lines.slice(a, b).find((l) => l.trim() && !closer(l)) || '').trim().slice(0, 90) }));
}

const wordsIn = (s) => new Set((s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]{3,}/g) || []));   // regex-ok: identifier splitting

/** the pieces of one large file that bear: those marked (touched or found), then those sharing most with the ask */
function pick(pieces, terms, marked) {
  const rare = (w) => Math.log(1 + pieces.length / (1 + pieces.filter((p) => p.words.has(w)).length));
  const want = [...terms.words, ...terms.idents.map((i) => i.toLowerCase())];
  const scored = pieces.map((p, i) => ({ i, score: want.reduce((n, w) => n + (p.words.has(w) ? rare(w) * (p.headWords.has(w) ? 3 : 1) : 0), 0) + terms.idents.reduce((n, id) => n + (p.text.includes(id) ? 4 : 0), 0) }));
  const out = new Set(pieces.map((p, i) => (marked.some((m) => m(p)) ? i : -1)).filter((i) => i >= 0));
  let used = 0;
  for (const { i, score } of scored.sort((a, b) => b.score - a.score)) {
    if (score <= 0 || used + pieces[i].text.length > PER_FILE) continue;
    used += pieces[i].text.length; out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

/** what one session has already been given, in order: kept so that the next prompt begins with the same bytes */
export const newView = () => ({ parts: new Map(), last: [] });

/**
 * asks: [{ ask }], the last in hand. steps: [{ name, args, result, ok, fresh, turn }]; turn = asks.length when taken.
 * names: the repository's paths. text(path): its contents now, or null. view: newView(), kept between steps.
 */
export function compose({ asks, steps, names, text, room = ROOM, view = newView(), plan = '' }) {
  const ask = asks.at(-1).ask, turn = asks.length;
  const mine = steps.filter((s) => (s.turn ?? turn) === turn);
  const done = withoutRepeats(mine.map((s) => ({ type: 'step', name: s.name, args: s.args, result: s.result, ok: s.ok, fresh: s.fresh })));

  const texts = {};
  for (const p of names.slice(0, SURFED)) { const t = text(p); if (t !== null) texts[p] = t; }
  // marks: where work has been done, whenever it was done
  const changed = steps.filter((s) => s.ok && (s.name === 'edit_file' || s.name === 'write_file') && s.args.path in texts);
  const last = changed.at(-1)?.turn, latestMarks = changed.filter((s) => s.turn === last);
  const found = mine.filter((s) => s.name === 'search' && s.ok).flatMap((s) => [...String(s.result).matchAll(/^([^:\n]+):(\d+):/gm)].map((m) => [m[1], Number(m[2]) - 1]));   // regex-ok: path:line:text from git grep
  const marked = (p) => [...latestMarks.filter((s) => s.args.path === p && s.args.new).map((s) => (piece) => piece.text.includes(s.args.new.split('\n').find((l) => l.trim()) || s.args.new)),
    ...found.filter(([f]) => f === p).map(([, line]) => (piece) => line >= piece.from && line < piece.to)];

  // the note on the log is a mark like any other: what it names is surfaced
  const asked = plan ? `${ask}\n${plan}` : ask;
  const scope = scopeFor(texts, asked, { budget: room, keep: [...new Set(latestMarks.map((s) => s.args.path))] });
  const bearing = [...new Set([...latestMarks.map((s) => s.args.path), ...found.map(([f]) => f), ...scope.include.map((x) => x.path)])].filter((p) => p in texts);

  const terms = termsOf(asked);
  const want = new Map();   // key -> block, in the order this step would give them
  const whole = new Set();
  for (const p of bearing) {
    const t = texts[p];
    if (t.length <= WHOLE) { want.set(`${p}\0${t}`, { path: p, block: fence(p, t) }); whole.add(p); continue; }
    const pieces = piecesOf(t).map((x) => ({ ...x, words: wordsIn(x.text), headWords: wordsIn(x.head) }));
    const heads = `### ${p}: large, so given in pieces. Every piece begins:\n${cut(pieces.map((x) => `  ${x.head}`).join('\n'), 2_000)}\n`;
    want.set(`${p}\0heads\0${heads}`, { path: p, block: heads });
    for (const i of pick(pieces, terms, marked(p))) want.set(`${p}\0${pieces[i].text}`, { path: p, block: fence(`${p}, a piece`, pieces[i].text), text: pieces[i].text });
  }

  // what was given before stays where it was, if the file still says it; what is new goes after
  for (const [key, v] of view.parts) {
    const now = texts[v.path];
    const holds = now !== undefined && (want.has(key) || (v.text !== undefined && now.includes(v.text)));
    if (!holds) view.parts.delete(key);
    else if (v.text === undefined && !want.has(key) && now.length <= WHOLE) whole.add(v.path);
  }
  for (const [key, v] of want) if (!view.parts.has(key)) view.parts.set(key, v);
  const size = () => [...view.parts.values()].reduce((n, v) => n + v.block.length, 0);
  if (size() > room * 0.8) view.parts = new Map(want);
  const large = [];
  for (const [key, v] of [...view.parts].reverse()) if (size() > room * 0.8) { view.parts.delete(key); whole.delete(v.path); large.push(v.path); }

  let summary = emptySummary();
  done.filter((s) => !s.fresh).forEach((s, i) => {
    const at = String(s.args.path || s.args.command || s.args.pattern || s.args.args?.join(' ') || '');
    summary = addWarrantRecord(summary, buildWarrantRecord({ turn: i + 1, gist: `${s.name} ${at}${s.ok ? '' : ' (failed)'}`, channels: [s.name], refs: at ? [truncate(at, 120)] : [] }));
  });
  const fresh = done.filter((s) => s.fresh);
  const results = fresh.map((s) => `${s.name} ${truncate(JSON.stringify(s.args), 200)}${s.ok ? '' : ' FAILED'}:\n${s.name === 'read_file' && s.ok && !s.args.from && !s.args.to && whole.has(s.args.path) ? '(given above)' : cut(s.result, Math.floor(room * 0.3 / Math.max(1, fresh.length)))}`).join('\n\n');
  const marks = latestMarks.map((s) => `  ${s.args.path}: ${truncate((s.args.new || s.args.content || '').split('\n').find((l) => l.trim())?.trim() || '', 90)}`);

  const parts = [...view.parts.values()].map((v) => v.block);
  const tail = [
    !parts.length && `FILES\n${cut(names.join('\n'), 4_000)}`,
    large.length && `Too large to give: ${[...new Set(large)].join(', ')} (search them, then read a range)`,
    plan && `PLAN ON THE LOG\n${cut(plan, 2_000)}`,
    marks.length && `CHANGED LAST\n${[...new Set(marks)].join('\n')}`,
    buildRecordSystemMessage(summary)?.content,
    results && `LATEST RESULTS\n${results}`,
    mine.length > 0 && NEXT,
    `THE ASK\n${ask}`,
  ].filter(Boolean).join('\n\n');
  const prompt = [...parts, tail].join('\n');
  let stable = 0;
  while (stable < parts.length && parts[stable] === view.last[stable]) stable++;
  view.last = parts;
  return { prompt, parts, stable, tail, full: [...new Set([...view.parts.values()].map((v) => v.path))], whole: [...whole], chars: prompt.length, repo: Object.values(texts).reduce((n, t) => n + t.length, 0) };
}
