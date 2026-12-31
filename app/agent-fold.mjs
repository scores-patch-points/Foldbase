// agent-fold.mjs: what a model is given for one step of an agent's work, built the way The Fold builds a turn: from what has been established, not by
// stacking the transcript into the context window. An agent's client (OpenCode, or any tool that speaks the OpenAI or Ollama chat API) sends its whole
// transcript with every step. This folds it, with The Fold's own code (vendor/fold/, never edited):
//
//   the ask                   verbatim, last                                                                   fold.js buildTurnMessages
//   what the person said      every earlier message of theirs, verbatim, oldest first, while there is room        this file
//   the last exchanges        RECENCY_WINDOW turns, as they happened; the newest results in full, where       fold.js
//                             they happened (a call repeated with the same result is there once)
//   every earlier step        one addressed record each: what was done, to which file or command              fold.js buildWarrantRecord
//   the files                 as they stand now (a later read or write replaces an earlier one): those that   fold-chat-scope.js scopeFor / renderScope
//                             bear on the task in full, the rest by name
//
// WHAT IS NOT THE FOLD'S, and is this file's own: reading an agent's transcript (tool calls and their results) into those inputs, and a tool call asked for
// as structured output, so that no tool protocol has to cross the space. No model sums anything up and nothing is kept between calls: the same transcript
// always folds to the same prompt.
//
// WHERE THE FOLD DOES NOT REACH. The Fold's reader reads sentences into a graph; it reads no code and no tool output, so that half is not used here. Its
// running summary needs a model call for each turn, so only the records are kept. Its prompt door (fold-chat-gary.js composeTurn) strikes runs of spaces and
// addresses like name.py#3-9, which would change code, so it is not used. A file changed by a shell command is not seen until it is read again.

import { emptySummary, buildWarrantRecord, addWarrantRecord, buildTurnMessages, truncate, RECENCY_WINDOW, SUMMARY_MAX_CHARS } from './vendor/fold/fold.js';
import { scopeFor, renderScope } from './vendor/fold/fold-chat-scope.js';

export const F = {
  charsPerToken: 2.99,      // measured by The Fold through a real tokenizer, on code (the-fold experiments/context-growth/calibration.json, 017eb0b)
  window: 8192,             // typed gap: the context window taken for a model whose node does not say one
  frontierWindow: 32768,    // typed gap: the window taken for a frontier model that does not say one; generous, so that what was said still rides
  maxReply: 4096,           // typed gap: the most one reply is asked to run to
  replyShare: 4,            // typed gap: at most one part in this many of the window is set aside for the reply
  instructionShare: 0.4,    // typed gap: the most of the room a client's own instructions take before their middle is left out
  resultShare: 0.25,        // typed gap: the most of the room one earlier message takes when shown as it came
  saidShare: 0.75,          // typed gap: the most of the room left that what the person said earlier takes, ahead of the files
  latestShare: 0.5,         // typed gap: the most of the room the newest results take, shared among them
  briefArg: 200,            // typed gap: characters of one argument of a past call shown back
};

const str = (v) => (typeof v === 'string' ? v : '');
/** the words of a message's content: a string, or the text parts of a list (a picture is named, not carried: the space takes text) */
export function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (typeof p === 'string' ? p : p && typeof p.text === 'string' ? p.text : p && p.type ? `[a ${p.type} part: not carried]` : '')).join('\n');
}
const firstLine = (s) => String(s || '').split('\n').find((l) => l.trim())?.trim() || '';

/** the transcript as it stands: the client's instructions, and in order what was asked, said and done. Takes OpenAI's shapes and Ollama's. */
export function readTranscript(messages) {
  const instructions = [], events = [], byId = new Map(), waiting = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'system' || m.role === 'developer') { const t = textOf(m.content); if (t) instructions.push(t); continue; }
    if (m.role === 'user') { events.push({ type: 'ask', text: textOf(m.content) }); continue; }
    if (m.role === 'assistant') {
      const t = textOf(m.content);
      if (t.trim()) events.push({ type: 'reply', text: t });
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const f = (c && c.function) || {};
        let args = f.arguments;
        if (typeof args === 'string') { try { args = JSON.parse(args || '{}'); } catch { args = { raw: args }; } }
        const step = { type: 'step', id: str(c.id), name: str(f.name) || 'tool', args: args && typeof args === 'object' ? args : {}, result: null };
        events.push(step); waiting.push(step);
        if (step.id) byId.set(step.id, step);
      }
      continue;
    }
    if (m.role === 'tool') {
      const step = (m.tool_call_id && byId.get(m.tool_call_id)) || waiting.find((s) => s.result === null && (!m.tool_name || s.name === m.tool_name));
      if (!step) { events.push({ type: 'step', id: '', name: str(m.tool_name || m.name) || 'tool', args: {}, result: textOf(m.content) }); continue; }
      step.result = textOf(m.content);
      const at = waiting.indexOf(step); if (at >= 0) waiting.splice(at, 1);
    }
  }
  return { instructions, events };
}

const pick = (a, ...keys) => { for (const k of keys) if (typeof a[k] === 'string') return a[k]; return null; };
/** what a step did, read off the shape of its arguments, not the tool's name: any agent's tools are folded without a table of them */
export function stepKind(args) {
  const path = pick(args, 'path', 'filePath', 'file_path', 'filename', 'file'), content = pick(args, 'content', 'contents'), command = pick(args, 'command', 'cmd');
  const was = pick(args, 'oldString', 'old_string', 'find'), now = pick(args, 'newString', 'new_string', 'replace'), sought = pick(args, 'pattern', 'query', 'text', 'url');
  if (command !== null) return { kind: 'run', at: command };
  if (path !== null && was !== null && now !== null) return { kind: 'edit', at: path, was, now, all: !!(args.replaceAll || args.replace_all) };
  if (path !== null && content !== null) return { kind: 'write', at: path, content };
  if (sought !== null) return { kind: 'search', at: sought };
  if (path !== null) return { kind: 'view', at: path, from: Number(args.offset ?? args.start_line) > 1 ? Number(args.offset ?? args.start_line) : null };
  return { kind: 'other', at: '' };
}

const NUMBERED = /^\s*\d+(?::(?: |$)|\t|\|(?: |$))/;   // regex-ok: a tool's line-number format ("12: ", "12<tab>"), not language
/** a tool that returns a file often numbers its lines, under a header of its own. The numbers come off, so a file is read and edited as it is. */
export function unnumber(text) {
  const lines = String(text || '').split('\n'), first = lines.findIndex((l) => NUMBERED.test(l));
  if (first < 0 || first > 2) return { head: '', body: String(text || '') };
  let end = first;
  while (end < lines.length && NUMBERED.test(lines[end])) end++;
  return { head: lines.slice(0, first).join('\n'), body: [...lines.slice(first, end).map((l) => l.replace(NUMBERED, '')), ...lines.slice(end)].join('\n') };   // regex-ok: the same line-number format
}

/** the path a step's view of a file is held at: a part read further down is its own view */
const heldAt = (k) => (k.kind === 'view' && k.from ? `${k.at} (from line ${k.from})` : k.at);

/**
 * a step done again with the same answer says nothing new: only the latest is kept (The Fold: the latest holds). Left in, the repeats teach a small model
 * to do it once more (2026-12-14: gemma2:2b re-read one file without end; replayed, 0 of 6 answered with the repeats and 6 of 6 without, the newest result
 * shown where it happened).
 */
export function withoutRepeats(events) {
  const seen = new Map(), out = [];
  for (let i = events.length - 1; i >= 0; i--) {
    let e = events[i];
    if (e.type === 'step' && e.result !== null) {
      const key = JSON.stringify([e.name, e.args, e.result]), kept = seen.get(key);
      if (kept) { kept.times++; continue; }
      e = { ...e, times: 1 };
      seen.set(key, e);
    }
    out.unshift(e);
  }
  return out;
}

/** the files as they stand after every step: path -> { text, note }. A later read or write replaces an earlier one (The Fold: the latest holds). */
export function filesAfter(steps) {
  const files = new Map();
  const drop = (path) => { for (const k of [...files.keys()]) if (k === path || k.startsWith(path + ' (from line ')) files.delete(k); };
  for (const s of steps) {
    const k = stepKind(s.args), said = firstLine(s.result).slice(0, F.briefArg);
    if (s.result === null) continue;
    if (k.kind === 'view') files.set(heldAt(k), { text: unnumber(s.result).body, note: '' });
    else if (k.kind === 'write') { drop(k.at); files.set(k.at, { text: k.content, note: `as ${s.name} was asked to write it; it answered: ${said}` }); }
    else if (k.kind === 'edit') {
      const held = files.get(k.at);
      if (held && held.text.includes(k.was)) files.set(k.at, { text: k.all ? held.text.split(k.was).join(k.now) : held.text.replace(k.was, () => k.now), note: `after ${s.name}; it answered: ${said}` });
      else if (held) held.note = `${s.name} was tried on it and answered: ${said}. Read it again to see it as it is now`;
    }
  }
  return files;
}

/** head and tail of what will not fit, saying how much is not shown (never a silent cut) */
function fit(text, max) {
  const s = String(text || '');
  if (s.length <= max) return s;
  const half = Math.max(0, Math.floor((max - 90) / 2));
  return `${s.slice(0, half)}\n[${s.length - 2 * half} characters not shown: too large for this model's window]\n${half ? s.slice(-half) : ''}`;
}
/** the client's instructions, whole when they fit; else their first and last paragraphs, saying what was left out */
function instructionsFit(text, max) {
  if (text.length <= max) return { text, left: 0 };
  const paras = text.split('\n\n'), head = [], tail = [];
  let used = 0, i = 0, j = paras.length - 1;
  for (; i <= j; i++) { if (used + paras[i].length > max / 2) break; head.push(paras[i]); used += paras[i].length + 2; }
  for (let t = 0; j >= i; j--) { if (t + paras[j].length > max / 2) break; tail.unshift(paras[j]); t += paras[j].length + 2; }
  const left = text.length - head.join('\n\n').length - tail.join('\n\n').length;
  return { text: [...head, `[${left} characters of these instructions are left out: too long for this model's window]`, ...tail].join('\n\n'), left };
}

// ---- tools as structured output ------------------------------------------------------------------------------------------------------------
const fnOf = (t) => (t && (t.function || t)) || {};
const toolNames = (tools) => tools.map((t) => str(fnOf(t).name)).filter(Boolean);
/** only what decides the shape of an answer: a grammar reads types and names, the words about them are for the catalogue */
function bare(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 6) return {};
  const out = {};
  for (const k of ['type', 'enum', 'const', 'required']) if (schema[k] !== undefined) out[k] = schema[k];
  if (schema.properties) { out.type ||= 'object'; out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, bare(v, depth + 1)])); }
  if (schema.items) out.items = bare(schema.items, depth + 1);
  return out;
}
function catalogue(tools) {
  return tools.map((t) => {
    const f = fnOf(t), p = f.parameters || {}, need = new Set(p.required || []);
    const args = Object.keys(p.properties || {}).map((k) => (need.has(k) ? k : `${k}?`)).join(', ');
    const d = firstLine(f.description), stop = d.indexOf('. ');
    return `- ${f.name}(${args})${d ? `: ${(stop > 0 ? d.slice(0, stop + 1) : d).slice(0, F.briefArg)}` : ''}`;
  }).join('\n');
}
/**
 * the shape the reply is held to: one tool call, or words to the person. `limit`: the most characters a space request may carry for it.
 * The field that chooses is `tool`, and it is named first: a runtime writes a reply's fields in the order the schema names them, and a model that writes
 * its words before it chooses makes them up (2026-12-14, qwen2.5-coder:1.5b, one OpenCode request replayed: keys sorted by the log, `text` came first and
 * it invented a file's contents). The log sorts keys, so the shape crosses the space as text (agent-door.mjs). Named `action` instead, the same model
 * answered without reading 10 times in 10; named `tool`, it read the file 10 times in 10.
 */
export function answerShape(tools, { reply = true, limit = 16_000 } = {}) {
  const calls = tools.map((t) => ({ type: 'object', properties: { tool: { const: fnOf(t).name }, arguments: bare(fnOf(t).parameters || { type: 'object' }) }, required: ['tool', 'arguments'] }));
  if (reply) calls.push({ type: 'object', properties: { tool: { const: 'reply' }, text: { type: 'string' } }, required: ['tool', 'text'] });
  const exact = { anyOf: calls };
  if (JSON.stringify(exact).length <= limit) return exact;
  return { type: 'object', properties: { tool: { type: 'string', enum: [...toolNames(tools), ...(reply ? ['reply'] : [])] }, arguments: { type: 'object' }, text: { type: 'string' } }, required: ['tool'] };
}
// The shape of the reply is carried by `format` (the schema), never asked for as JSON in prose (Gary's no-json-ask): the first field chooses the tool
// or reply, and the schema fixes the fields. These words state that fact only.
const CONTRACT = (reply) => `The first field of the reply chooses a tool and gives its arguments.${reply ? ' To say something to the person, or when the work is done, it chooses reply and puts the words in the text field.' : ''}`;

// ---- the fold ------------------------------------------------------------------------------------------------------------------------------
const briefArgs = (args) => Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' && v.length > F.briefArg ? `(${v.length} characters)` : v]));

/**
 * One step of an agent's work, as the model is given it.
 *   messages, tools, toolChoice   as the client sent them
 *   window                        the context window of the model, in tokens, when its node says one
 *   maxTokens, format             what the client asked of the reply
 *   limit                         the most characters one request of the space may carry
 * -> { messages: [{ role: system | user | assistant, content }], format, maxTokens, toolNames, report }
 * Throws { code: 'TOO_LONG' } when the person's own ask cannot be fitted: it is never cut.
 */
export function foldTurn({ messages = [], tools = [], toolChoice = null, window = null, maxTokens = null, format = null, limit = 60_000, formatLimit = 16_000 } = {}) {
  let offered = (Array.isArray(tools) ? tools : []).filter((t) => str(fnOf(t).name));
  if (toolChoice === 'none') offered = [];
  const only = toolChoice && typeof toolChoice === 'object' ? str(toolChoice.function?.name) : '';
  if (only) offered = offered.filter((t) => fnOf(t).name === only);
  const mayReply = !only && toolChoice !== 'required';

  const w = Number.isFinite(window) && window > 0 ? window : F.window;
  const reply = Math.max(1, Math.min(Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : F.maxReply, F.maxReply, Math.floor(w / F.replyShare)));
  const room = Math.min(limit, Math.floor((w - reply) * F.charsPerToken));

  const read = readTranscript(messages), instructions = read.instructions, events = withoutRepeats(read.events);
  const allSteps = read.events.filter((e) => e.type === 'step');
  const steps = events.filter((e) => e.type === 'step'), asks = events.filter((e) => e.type === 'ask');
  const ask = asks.at(-1)?.text || '';
  const left = [];

  // the client's instructions, the tools, and how to answer
  const own = instructionsFit(instructions.join('\n\n'), Math.floor(room * F.instructionShare));
  if (own.left) left.push(`${own.left} characters of the client's instructions`);
  const base = [own.text, offered.length ? `TOOLS\n${catalogue(offered)}\n\n${CONTRACT(mayReply)}` : ''].filter(Boolean).join('\n\n');

  // the exchange as turns. The last one is what is answered; RECENCY_WINDOW before it ride as they happened; everything older is only records and files
  const resultRoom = Math.floor(room * F.resultShare);
  // the newest results are given in full, where they happened; a file given there is not given again among the files
  const newest = new Set();
  for (let i = events.length - 1; i >= 0 && events[i].type === 'step'; i--) newest.add(events[i]);
  const newestRoom = Math.floor((room * F.latestShare) / Math.max(1, newest.size)), held = filesAfter(steps), given = new Set();
  const again = (e) => (e.times > 1 ? `\n(Asked ${e.times} times now; the result has been the same each time.)` : '');
  const resultOf = (e) => said(e) + again(e);
  const said = (e) => {
    if (e.result === null) return `No result of ${e.name} yet.`;
    const k = stepKind(e.args), at = k.at ? ` ${fit(k.at, F.briefArg)}` : '';
    if (k.kind === 'view') {
      if (!newest.has(e)) return `Result of ${e.name}${at}: done. The file as it stands is under FILES.`;
      const view = held.get(heldAt(k)), text = view ? view.text : unnumber(e.result).body;
      given.add(heldAt(k));
      return text.length <= newestRoom ? `Result of ${e.name}${at}:\n${text}` : `Result of ${e.name}${at}: ${text.length} characters, too large for this model's window. Read a part of it with offset and limit.`;
    }
    if (k.kind === 'write' || k.kind === 'edit') return `Result of ${e.name}${at}: ${fit(firstLine(e.result), F.briefArg)}. The file as it stands is under FILES.`;
    return `Result of ${e.name}${at}:\n${fit(e.result, newest.has(e) ? newestRoom : resultRoom)}`;
  };
  const turns = [];
  for (const e of events) {
    if (e.type === 'ask') turns.push({ role: 'user', content: e.text, event: e });
    else if (e.type === 'reply') turns.push({ role: 'assistant', content: offered.length ? JSON.stringify({ tool: 'reply', text: fit(e.text, resultRoom) }) : fit(e.text, resultRoom), event: e });
    else {
      turns.push({ role: 'assistant', content: JSON.stringify({ tool: e.name, arguments: briefArgs(e.args) }), event: e });
      turns.push({ role: 'user', content: null, event: e });
    }
  }
  if (!turns.length) throw Object.assign(new Error('nothing to ask'), { code: 'EMPTY' });
  const shown = turns.slice(-(RECENCY_WINDOW + 1)), inWindow = new Set(shown.map((t) => t.event));
  for (const t of shown) if (t.content === null) t.content = resultOf(t.event);
  const last = shown.at(-1);
  // the person's own message is last and verbatim; after a tool's result, the ask is said again beneath it, so it is never out of sight
  const question = last.event.type === 'ask' || !ask ? last.content : `${last.content}\n\nYou were asked: ${ask}\nIf you can answer that now, reply; otherwise take the next step.`;
  const history = shown.slice(0, -1).map((t) => ({ role: t.role, content: t.event.type === 'ask' ? fit(t.content, resultRoom) : t.content }));

  // records: every step no longer shown as a turn
  let summary = emptySummary();
  const older = steps.filter((s) => !inWindow.has(s));
  for (const s of older) {
    const k = stepKind(s.args);
    summary = addWarrantRecord(summary, buildWarrantRecord({ turn: steps.indexOf(s) + 1, gist: `${s.name} ${k.at}${k.kind === 'run' || k.kind === 'other' ? ` → ${firstLine(s.result)}` : ''}`, channels: [s.name], refs: k.at ? [truncate(k.at, F.briefArg)] : [] }));
  }
  if (asks.length > 1 && !inWindow.has(asks[0])) summary = { ...summary, topic: truncate(asks[0].text, SUMMARY_MAX_CHARS) };

  const built = (sourceBlock) => buildTurnMessages({ basePrompt: base, summary, history, question, sourceBlock, recencyWindow: RECENCY_WINDOW });
  const size = (list) => list.reduce((n, m) => n + m.content.length, 0);
  const without = size(built(null));
  if (without > room && question.length > room / 2) throw Object.assign(new Error(`this request is too large for the model's window (${question.length} characters in the last message, room for about ${room})`), { code: 'TOO_LONG' });

  // what the person said before the window, as they said it. A record of a step says what was done; nothing else holds what was
  // told, and picking the sentences an ask needs takes a reader (typed gap). So none is picked: all ride, and when they cannot
  // all fit the oldest are left out and counted.
  const told = asks.filter((e) => !inWindow.has(e) && e.text), kept = [];
  let saidRoom = Math.floor(Math.max(0, room - without - 400) * F.saidShare);
  for (let i = told.length - 1; i >= 0 && told[i].text.length + 1 <= saidRoom; i--) { kept.unshift(told[i].text); saidRoom -= told[i].text.length + 1; }
  if (kept.length < told.length) left.push(`${told.length - kept.length} of the person's earlier messages`);
  const saidBlock = kept.length ? `EARLIER, the person said, oldest first\n${kept.join('\n')}` : '';

  // the files, in what room is left
  const touched = new Set(shown.map((t) => t.event).filter((e) => e.type === 'step').map((e) => heldAt(stepKind(e.args))).filter((p) => held.has(p) && !given.has(p)));
  const filesRoom = Math.max(0, room - without - saidBlock.length - 400);
  const inFull = [...given].filter((p) => held.has(p)), named = [];
  let block = null;
  if ([...held.keys()].some((p) => !given.has(p))) {
    const texts = Object.fromEntries([...held].filter(([p]) => !given.has(p)).map(([p, f]) => [p, f.text]));
    const scope = scopeFor(texts, asks.map((a) => a.text).join('\n'), { budget: filesRoom, keep: [...touched] });
    // what the scoper does not read (not code, not prose it knows) is shown when a step just touched it, else named
    const seen = new Set([...scope.include, ...scope.outline].map((x) => x.path));
    const extra = Object.keys(texts).filter((p) => !seen.has(p));
    const want = [...scope.include.map((x) => x.path), ...extra.filter((p) => touched.has(p))].sort((a, b) => Number(touched.has(b)) - Number(touched.has(a)));
    let used = 0;
    const parts = [];
    for (const p of want) {
      const f = held.get(p), piece = `### ${p}${f.note ? ` (${f.note})` : ''}\n\`\`\`\n${f.text}\n\`\`\``;
      if (used + piece.length > filesRoom) {
        if (touched.has(p)) parts.push(`### ${p}\n[${f.text.length} characters: too large for this model's window. Read a part of it with offset and limit.]`);
        named.push(p); continue;
      }
      used += piece.length; inFull.push(p); parts.push(piece);
    }
    const rest = [...scope.outline, ...extra.filter((p) => !want.includes(p)).map((path) => ({ path, defs: [] })), ...named.filter((p) => !touched.has(p)).map((path) => ({ path, defs: [] }))];
    const outline = rest.length ? renderScope(texts, { include: [], outline: rest }) : '';
    named.push(...rest.map((o) => o.path).filter((p) => !named.includes(p)));
    const all = [...parts, outline].filter(Boolean).join('\n\n');
    if (all) block = `FILES as they stand now (as last read or written in this work)\n\n${fit(all, filesRoom + 400)}`;
  }
  const out = built([saidBlock, block].filter(Boolean).join('\n\n') || null);
  const shape = offered.length ? answerShape(offered, { reply: mayReply, limit: formatLimit }) : format;
  return {
    messages: out, format: shape || null, maxTokens: reply, toolNames: toolNames(offered), own: offered.length ? CONTRACT(mayReply) : '',
    report: {
      received: (Array.isArray(messages) ? messages : []).reduce((n, m) => n + textOf(m && m.content).length + (m && m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0) + (offered.length ? JSON.stringify(tools).length : 0),
      sent: size(out), window: w, steps: allSteps.length, repeated: allSteps.length - steps.length, recorded: older.length, inFull, named, left,
    },
  };
}

/** what a model's reply under answerShape says: words, or one tool call */
export function readReply(text, names) {
  const raw = String(text || '').trim();
  let j = null;
  try { j = JSON.parse(raw); } catch { const a = raw.indexOf('{'), b = raw.lastIndexOf('}'); if (a >= 0 && b > a) { try { j = JSON.parse(raw.slice(a, b + 1)); } catch { /* not an object */ } } }
  if (!j || typeof j !== 'object') return { content: raw, call: null };
  const act = j.tool;
  if (names.includes(act) && !(act === 'reply' && typeof j.text === 'string')) return { content: '', call: { name: act, arguments: j.arguments && typeof j.arguments === 'object' ? j.arguments : {} } };
  if (act === 'reply' || (!act && typeof j.text === 'string')) return { content: String(j.text ?? ''), call: null };
  return { content: raw, call: null };
}
