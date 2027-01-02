// core.mjs: foldcode in a browser tab. The person's own key, the model's maker called straight from the page, the project's files held
// by the page. No server of ours takes part. Each step is one fresh message: the files that bear on the ask (surfed), a line per
// earlier step, the newest results, the ask last. What leaves is Gary-read (agent-gary.mjs) and sealed (agent-egress.mjs): secrets
// and addresses become stand-ins and are put back only here, as a file is written or a reply shown.
import { makeEgress, TOKEN } from '../agent-egress.mjs';
import { agentDoor } from '../agent-gary.mjs';
import { refuseOffDevice, farModel } from '../ai-doors.mjs';
import { scopeFor, renderScope } from '../vendor/fold/fold-chat-scope.js';

export const ROOM = 120_000;    // typed gap: characters of one step's files
export const STEPS = 30;        // typed gap: model calls for one ask
export const LOCAL_ROOM = 6000; // typed gap: characters of the one file a small local model is handed (a longer one is refused, never cut)
const RECENT = 2, REPLY = 16_000, ONE = 600;

export const SYSTEM = `This is coding work on a small project held in the person's browser. They are usually on a phone, so a few words serve them best.
What has happened so far reaches you as what is established: the files as they are now, one line for each earlier step, and the newest results. A file given here is current and whole.
There is no terminal and nothing installs: the files run as they are, in a browser. index.html is what the person sees in Preview, with the scripts and styles it names. What a page saves in Preview lasts only while Preview is open.
The edit tool changes an existing file.
Text like ⟦secret.1a2b3c4d⟧ is a stand-in for a value kept on their device: copied exactly where the value belongs, it becomes that value.`;
// A small model cannot be trusted to write a tool call, so it is never asked to (Bateson's rule): the machine names the file, the model
// writes its text, the machine puts it there.
export const LOCAL_SYSTEM = `You write one file of a small web page. The page runs as it is in a browser, with nothing installed. Answer with the whole file in one code block.`;
const NEXT = 'The steps above were taken for this ask or earlier ones; what comes now is the next step, or a few words if it is done.';

const str = { type: 'string' };
const tool = (name, description, keys) => ({ name, description, schema: { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, str])), required: keys, additionalProperties: false } });
export const TOOLS = [
  tool('write_file', 'Create a file, or replace it with this whole content.', ['path', 'content']),
  tool('edit_file', 'Replace one piece of a file that occurs once.', ['path', 'old', 'new']),
  tool('read_file', 'Read a file that was only outlined.', ['path']),
];

/** which maker a key is for, by how the maker writes its keys */
export const PROVIDERS = {
  anthropic: { name: 'Anthropic', starts: 'sk-ant-', base: 'https://api.anthropic.com/v1', first: 'claude-opus-5-6' },
  openrouter: { name: 'OpenRouter', starts: 'sk-or-', base: 'https://openrouter.ai/api/v1' },
  openai: { name: 'OpenAI', starts: 'sk-', base: 'https://api.openai.com/v1' },
  local: { name: 'Elinor' },   // no key, nothing leaves: models in this browser, or served on this computer
};
export const providerFor = (key) => Object.keys(PROVIDERS).find((id) => PROVIDERS[id].starts && String(key).startsWith(PROVIDERS[id].starts)) || null;

const headers = (id, key) => id === 'anthropic'
  ? { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
  : { 'content-type': 'application/json', authorization: 'Bearer ' + key };

async function answer(r) {
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error?.message || `the model's maker answered ${r.status}`);
  if (!j) throw new Error('the answer was not readable');
  return j;
}

export async function listModels({ provider, key, fetchImpl = (...a) => fetch(...a) }) {
  const url = PROVIDERS[provider].base + (provider === 'anthropic' ? '/models?limit=100' : '/models');
  // OpenRouter lists its models to anyone, so the key is asked about first
  if (provider === 'openrouter') await answer(await fetchImpl(PROVIDERS.openrouter.base + '/key', { headers: headers(provider, key) }));
  const j = await answer(await fetchImpl(url, { headers: headers(provider, key) }));
  return (j.data || []).map((m) => m.id).sort();
}

// Elinor's models. A local model's id is "where|name": 'browser', or a server's address on this computer.
// Tried 2026-12-31 in Chrome on a Mac's graphics chip, one run each: "a page with a button that counts", then "make the button green". The first here did
// both and a shopping list; the second made the counter and left the colour. SmolLM2 360M and Qwen2.5 Coder 0.5B made counters that do not count: not offered.
export const IN_BROWSER = [
  { repo: 'onnx-community/Qwen2.5-Coder-1.5B-Instruct', revision: '774cc908b6c2be23bc4e8d4e401e4f8b8fba7daf', label: 'Qwen2.5 Coder 1.5B (1.3–1.9 GB)' },
  { repo: 'HuggingFaceTB/SmolLM2-1.7B-Instruct', revision: '31b70e2e869a7173562077fd711b654946d38674', label: 'SmolLM2 1.7B (1.1–1.7 GB)' },
];
export const OLLAMA = 'http://127.0.0.1:11434';
export const SERVERS = [['Ollama', OLLAMA], ['LM Studio', 'http://127.0.0.1:1234'], ['llama.cpp', 'http://127.0.0.1:8080'], ['Jan', 'http://127.0.0.1:1337'], ['GPT4All', 'http://127.0.0.1:4891']];
export const whereAndName = (id) => { const at = id.indexOf('|'); return at < 0 ? [OLLAMA, id] : [id.slice(0, at), id.slice(at + 1)]; };
/** a server's address, only if it is on this computer; else null */
export function here(address) {
  try { const u = new URL(address); return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) ? u.origin : null; } catch { return null; }
}

/** what Elinor can run: the in-browser models, then whatever answers on this computer -> [{ id, label, group }] */
export async function localModels({ extra = '', fetchImpl = (...a) => fetch(...a) } = {}) {
  const writes = (name) => !name.includes('embed') && !name.startsWith('bge-');
  const servers = [...SERVERS, ...(here(extra) && !SERVERS.some(([, at]) => at === here(extra)) ? [[here(extra), here(extra)]] : [])];
  const found = await Promise.all(servers.map(async ([group, at]) => {
    const get = async (path) => (await answer(await fetchImpl(at + path, { signal: AbortSignal.timeout(2000) })));
    try {
      const names = at === OLLAMA
        ? (await get('/api/tags')).models.filter((m) => m.details?.family !== 'bert' && !farModel(m))   // one that runs on its makers' servers is not a local one
          .sort((a, b) => a.size - b.size).map((m) => m.name)
        : (await get('/v1/models')).data.filter((m) => !farModel(m.id)).map((m) => m.id);
      return names.filter(writes).map((name) => ({ id: `${at}|${name}`, label: name, group: `${group} on this computer` }));
    } catch { return []; }   // nothing there, or it does not let this page in
  }));
  return [...IN_BROWSER.map((m) => ({ id: `browser|${m.repo}`, label: m.label, group: 'In this browser' })), ...found.flat()];
}

// Claude models that take the server's own fallback when a request is declined
const FALLBACK = ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-opus-5'];

/** one step asked of a model: -> { text, calls: [{ name, input }] } */
export async function ask({ provider, key, model, system, prompt, signal, inBrowser, fetchImpl = (...a) => fetch(...a) }) {
  let at = '';
  if (provider === 'local') {
    [at, model] = whereAndName(model);
    if (at === 'browser') return { text: await inBrowser({ repo: model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], signal }), calls: [] };
    if (!here(at)) throw new Error('that server is not on this computer');
    if (farModel(model)) throw new Error('that model runs on its makers’ servers, not on this computer');
  }
  const claude = provider === 'anthropic';
  const url = at ? `${at}/v1/chat/completions` : PROVIDERS[provider].base + (claude ? '/messages' : '/chat/completions');
  refuseOffDevice(url, { sealed: true });
  const messages = [{ role: 'user', content: prompt }];
  const fallback = claude && FALLBACK.includes(model);
  const body = claude
    ? { model, max_tokens: REPLY, system, messages, tools: TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })), ...(fallback ? { fallbacks: 'default' } : {}) }
    : { model, messages: [{ role: 'system', content: system }, ...messages], ...(provider === 'local' ? {} : { tools: TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) }) };
  const j = await answer(await fetchImpl(url, { method: 'POST', headers: { ...(provider === 'local' ? { 'content-type': 'application/json' } : headers(provider, key)), ...(fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}) }, body: JSON.stringify(body), signal }));
  if (claude) {
    if (j.stop_reason === 'refusal') throw new Error('the model declined that');
    const calls = j.content.filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input }));
    if (calls.length ? j.stop_reason !== 'tool_use' : !['end_turn', 'stop_sequence'].includes(j.stop_reason)) throw new Error(`the answer stopped early (${j.stop_reason}); nothing from that step ran`);
    return { text: j.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), calls };
  }
  const choice = j.choices?.[0];
  if (!choice) throw new Error('the model answered with nothing');
  if (choice.finish_reason === 'length') throw new Error('the answer was cut off; nothing from that step ran');
  const calls = (choice.message.tool_calls || []).map((c) => { let input = null; try { input = JSON.parse(c.function.arguments || '{}'); } catch { /* answered as a failed step */ } return { name: c.function.name, input }; });
  return { text: choice.message.content || '', calls };
}

const line = (s, max) => { const one = String(s).split('\n').join(' ').trim(); return one.length > max ? `${one.slice(0, max - 1)}…` : one; };
const block = (path, text) => `### ${path}\n\`\`\`\n${text}\n\`\`\``;

/** what a model is given for one step. files: {path: text}; asks: earlier {ask, reply}; steps: {name, path, result, ok, fresh} */
export function compose({ files, asks = [], ask: now, steps = [], seal = (s) => s, room = ROOM }) {
  const texts = Object.fromEntries(Object.entries(files).map(([p, t]) => [p, seal(t)]));
  const paths = Object.keys(texts).sort();
  let shown = paths.map((p) => block(p, texts[p])).join('\n\n');
  if (shown.length > room) {
    const touched = [...new Set(steps.map((s) => s.path).filter((p) => p in texts))];
    const scope = scopeFor(texts, [now, ...asks.map((a) => a.ask)].join('\n'), { budget: room, keep: touched });
    let used = 0;
    const full = [], left = [];
    for (const p of [...touched, ...scope.include.map((x) => x.path).filter((p) => !touched.includes(p))]) {
      if (used + texts[p].length > room) continue;
      used += texts[p].length; full.push(p);
    }
    for (const p of paths) if (!full.includes(p)) left.push(scope.outline.find((o) => o.path === p) || { path: p, defs: [] });
    shown = [...full.map((p) => block(p, texts[p])), renderScope(texts, { include: [], outline: left })].join('\n\n');
  }
  const before = asks.slice(-RECENT).map((a) => `Asked: "${line(seal(a.ask), ONE)}"\nAnswered: ${line(seal(a.reply || '(nothing)'), ONE)}`).join('\n');
  const said = (s) => `- ${s.name} ${line(s.path, 120)}${s.ok ? '' : ` (failed: ${line(seal(s.result), 200)})`}`;
  const older = steps.filter((s) => !s.fresh).map(said).join('\n');
  const newest = steps.filter((s) => s.fresh).map((s) => `${s.name} ${s.path}${s.ok ? '' : ' FAILED'}: ${seal(s.result)}`).join('\n\n');
  return [
    paths.length ? `FILES IN THE PROJECT (${paths.length})\n${paths.join('\n')}` : 'The project has no files yet.',
    before && `BEFORE\n${before}`,
    older && `EARLIER STEPS\n${older}`,
    newest && `LATEST RESULTS\n${newest}`,
    shown && `FILES AS THEY ARE NOW\n\n${shown}`,
    steps.length ? NEXT : '',
    `THE ASK\n${seal(now)}`,
  ].filter(Boolean).join('\n\n');
}

export const goodPath = (p) => typeof p === 'string' && p.length > 0 && p.length < 200 && !p.startsWith('/') && !p.includes('\\') && p.split('/').every((s) => s && s !== '.' && s !== '..' && s !== '__proto__');
const unknownStandIn = (s) => { TOKEN.lastIndex = 0; return TOKEN.test(s); };

/** one tool call done on the files (values already unsealed). Throws what the model should be told. */
export function perform(files, name, input) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new Error('there is no such tool');
  if (!input || t.schema.required.some((k) => typeof input[k] !== 'string')) throw new Error('that call was missing something');
  if (!goodPath(input.path)) throw new Error('that is not a path inside the project');
  const has = Object.hasOwn(files, input.path);
  if (name === 'read_file') { if (!has) throw new Error('there is no such file'); return files[input.path]; }
  const incoming = name === 'write_file' ? input.content : input.new;
  if (unknownStandIn(incoming)) throw new Error('that names a stand-in that does not exist; nothing was written');
  if (name === 'write_file') files[input.path] = input.content;
  else {
    if (!has) throw new Error('there is no such file');
    const parts = files[input.path].split(input.old);
    if (!input.old || parts.length !== 2) throw new Error(`the passage occurs ${input.old ? parts.length - 1 : 0} times; it must occur once`);
    files[input.path] = parts.join(input.new);
  }
  return 'written';
}

/** the file a local model is handed: one the ask names, else the page */
export const target = (files, text) => Object.keys(files).filter((p) => text.includes(p)).sort((a, b) => b.length - a.length)[0]
  || ('index.html' in files || !Object.keys(files).length ? 'index.html' : Object.keys(files).sort()[0]);

/** the file in an answer: its first code block, or a bare page. null when there is none */
export function fileIn(said, path) {
  const [, block] = said.split('```');
  if (block !== undefined) return said.split('```').length > 2 ? block.slice(block.indexOf('\n') + 1) : null;
  return path.endsWith('.html') && said.trim().startsWith('<') ? said.trim() + '\n' : null;
}

async function runLocal({ files, asks, text, model, signal, onEvent, fetchImpl, inBrowser }) {
  const path = target(files, text), now = files[path];
  if (now && now.length > LOCAL_ROOM) throw new Error(`${path} is too long for a small local model; use a hosted one for it`);
  const before = asks.slice(-RECENT).map((a) => `- ${line(a.ask, ONE)}`).join('\n');
  const prompt = [before && `Asked before:\n${before}`, now === undefined ? `Write the file ${path}.` : `This is ${path} as it is now:\n\n${block(path, now)}`, `The ask: ${text}`].filter(Boolean).join('\n\n');
  const read = agentDoor.hand([{ role: 'system', content: LOCAL_SYSTEM }, { role: 'user', content: prompt }], { model: whereAndName(model)[1], material: 1, own: LOCAL_SYSTEM, window: null });
  if (read.refused.length) throw new Error(`Elinor refused the prompt (${read.refused.map((r) => r.rule).join(', ')})`);
  const got = await ask({ provider: 'local', model, system: read.messages[0].content, prompt: read.messages[1].content, signal, fetchImpl, inBrowser });
  const written = fileIn(got.text, path);
  if (written === null || !written.trim()) throw new Error('the model gave no whole file; nothing was written');
  if (written.trim() === now?.trim()) {   // words that ask for no change, "hi" among them, end here
    const none = `Nothing changed in ${path}. Say what to make or change.`;
    onEvent({ type: 'say', text: none });
    return none;
  }
  files[path] = written;
  onEvent({ type: 'step', name: 'write_file', path, ok: true });
  return `Wrote ${path}.`;
}

/**
 * one ask, to its end. `files` is changed in place. `sealKey` (32 bytes) keeps stand-ins the same across asks.
 * onEvent: {type:'say'|'step', ...}. -> what the model said at the end.
 */
export async function run({ files, asks = [], text, provider, key, model, sealKey, signal, onEvent = () => {}, fetchImpl, inBrowser }) {
  if (provider === 'local') return runLocal({ files, asks, text, model, signal, onEvent, fetchImpl, inBrowser });
  const egress = makeEgress({ key: sealKey, names: [], roots: [] });
  const seal = (s) => egress.sealText(String(s));
  seal(key);   // the key itself, should it be written into a file, leaves as a stand-in too
  const steps = [];
  for (let n = 0; n < STEPS; n++) {
    const prompt = compose({ files, asks, ask: text, steps, seal });
    const read = agentDoor.hand([{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { model, material: 1, own: SYSTEM, window: null });
    if (read.refused.length) throw new Error(`Elinor refused the prompt (${read.refused.map((r) => r.rule).join(', ')})`);
    const got = await ask({ provider, key, model, system: read.messages[0].content, prompt: read.messages[1].content, signal, fetchImpl });
    const said = egress.restoreText(got.text);
    if (said) onEvent({ type: 'say', text: said });
    if (!got.calls.length) return said;
    for (const s of steps) s.fresh = false;
    for (const call of got.calls) {
      const input = call.input && egress.restoreValue(call.input);
      const step = { name: call.name, path: String(input?.path ?? ''), result: '', ok: true, fresh: true };
      try { step.result = perform(files, call.name, input); } catch (e) { step.ok = false; step.result = e.message; }
      steps.push(step);
      onEvent({ type: 'step', name: step.name, path: step.path, ok: step.ok });
    }
  }
  throw new Error(`stopped after ${STEPS} steps`);
}

// ---- taking the files away: a zip with nothing compressed -----------------------------------------------------------------------------
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zip(files) {
  const te = new TextEncoder(), parts = [], dir = [];
  let at = 0;
  const rec = (size, fields) => { const b = new Uint8Array(size), v = new DataView(b.buffer); for (const [o, n, w] of fields) w === 4 ? v.setUint32(o, n, true) : v.setUint16(o, n, true); return b; };
  for (const [path, text] of Object.entries(files)) {
    const name = te.encode(path), data = te.encode(text), crc = crc32(data);
    const head = rec(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]]);
    dir.push(rec(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, at, 4]]), name);
    parts.push(head, name, data);
    at += head.length + name.length + data.length;
  }
  const size = dir.reduce((n, b) => n + b.length, 0), n = dir.length / 2;
  const all = [...parts, ...dir, rec(22, [[0, 0x06054b50, 4], [8, n, 2], [10, n, 2], [12, size, 4], [16, at, 4]])];
  const out = new Uint8Array(all.reduce((m, b) => m + b.length, 0));
  let o = 0;
  for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}
