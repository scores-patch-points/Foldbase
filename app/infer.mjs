// infer.mjs: run a model on another device of the space. The log is the hub, as it is for automations: a request to think is an entry, a device that
// holds a model claims it, runs it on ITS OWN computer, and writes the answer back as an entry. Nothing is dialed: the request and the answer travel
// over whatever routes the space already uses (relay, mailbox, direct, LoRa...), sealed under the space key like every other entry.
//
//   infer+        a request:  { id, prompt | messages, system?, model?, temperature?, seed?, maxTokens?, format? }   (messages: a conversation, [{ role, content }])
//   infer-node=   a device saying what it serves:  { device, models, def }   (one address per device; the newest entry is what it serves now)
//   infer-claim+  a node taking a request, at one address per request: two nodes that take it at once surface as a conflict, and the lowest entry id goes on
//   infer-done+   the answer:  { req, text, model, ms }  or  { req, error }
//
//   const answer = await ask(space, { prompt, system, model })          // -> { text, model, node }; throws a coded error (NO_NODE, TIMEOUT, NODE_FAILED...)
//   const askModel = remoteAskModel(space)                              // the (user, system) => text shape swarm.mjs and automations already take
//   const stop = serve(space, { generate: ollama({ model: 'gemma2:2b' }) })   // what `node app/headless.mjs --infer` runs
//
// WHO MAY ASK, WHO MAY ANSWER. Only entries that COUNT (`ok`: signed by a device with a grant chain to the account, inside its scope) are read, so a
// device that was never let in, or an invite scoped away from `infer:` addresses, can neither spend a node's computer nor put words in its mouth. An
// answer counts only from a device that has said it serves models, and who gave it is read from the signed writer, never from a field of the body.
// A request carries a prompt and a model NAME. It never carries an address: the endpoint a node calls is the one its owner started it with, and a
// model not on that node's own list is refused. The prompt and the reply sit in the log, which is append-only: a withdrawal (a retraction) takes them
// out of every view but does not erase them, and every member of the space can read them. Streaming is not offered: the answer arrives whole.
//
// The Ask chat reaches its model through an Ollama-shaped address (The Fold's FOLD_MOUTH_URL). infer-proxy.mjs answers that shape on this computer and asks the
// space's nodes: `--infer-proxy` on a headless node. Nothing of The Fold or of the vendored chat changes.
//
// COORDINATION IS CAUSAL, NOT A CLOCK. A request is pending until an answer or a claim of a serving device references it. A node that died after claiming
// leaves its request unanswered; the asker, not a timer on the nodes, decides when it has waited enough: it withdraws that request and may ask again.

import { deadSet } from './history.mjs';

// typed gaps: lines someone chose and nobody measured. None of them decides what the system concludes; each only bounds how long or how much.
export const T = {
  maxPrompt: 64_000,    // typed gap: characters one request may carry (the asker will not write more, a node will not read more)
  maxTokens: 4096,      // typed gap: the most a node lets one answer run to
  waitMs: 120_000,      // typed gap: how long an asker waits before it withdraws the request
  pollMs: 1000,         // typed gap: how often an asker looks for the answer
  passMs: 2000,         // typed gap: how often a serving node looks for requests
  genMs: 300_000,       // typed gap: how long a node lets the model on its own computer work on one request
  maxFormat: 16_000,    // typed gap: characters of a JSON-schema a request may carry for the shape of the answer
};

const fail = (code, message) => Object.assign(new Error(message), { code });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** the device a writer name belongs to (the same reading the engine's peers() makes: the tab part is dropped) */
export const deviceOf = (writer) => String(writer).split('.').slice(0, String(writer).startsWith('guest.') ? 2 : 1).join('.');
const isText = (v) => typeof v === 'string' && v.length > 0;
const names = (v) => (Array.isArray(v) ? [...new Set(v.filter(isText))].sort() : []);

const ROLES = new Set(['system', 'user', 'assistant']);
/** a conversation as a model takes it, or null: roles from this list only, text only, and no more than one request may carry */
function turnsOf(v) {
  if (!Array.isArray(v) || !v.length) return null;
  let n = 0;
  for (const m of v) { if (!m || typeof m !== 'object' || !ROLES.has(m.role) || typeof m.content !== 'string') return null; n += m.content.length; }
  return n <= T.maxPrompt ? v.map((m) => ({ role: m.role, content: m.content })) : null;
}
/** the shape an answer is asked to take: 'json', or a schema (data for the runtime, never an address), or null */
const formatOf = (v) => (v === 'json' ? 'json' : v && typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length <= T.maxFormat ? v : null);
const lastSaid = (turns) => { for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'user' && turns[i].content) return turns[i].content; return ''; };

/** the request in an entry, or null when it is not one this module would write */
function requestOf(e) {
  const b = e.body;
  if (!b || !isText(b.id)) return null;
  const turns = b.messages == null ? null : turnsOf(b.messages);
  if (b.messages != null && !turns) return null;
  const hasPrompt = typeof b.prompt === 'string' && b.prompt.length > 0 && b.prompt.length <= T.maxPrompt;
  if (!hasPrompt && !turns) return null;
  if (b.system != null && (typeof b.system !== 'string' || b.system.length > T.maxPrompt)) return null;
  if (b.model != null && typeof b.model !== 'string') return null;
  const format = b.format == null ? null : formatOf(b.format);
  if (b.format != null && !format) return null;
  return { id: b.id, entry: e.id, by: deviceOf(e.writer), prompt: hasPrompt ? b.prompt : lastSaid(turns), messages: turns, system: b.system || '', model: b.model || '',
    temperature: Number.isFinite(b.temperature) ? Math.min(2, Math.max(0, b.temperature)) : 0.2, seed: Number.isInteger(b.seed) ? b.seed : null,
    maxTokens: Number.isInteger(b.maxTokens) && b.maxTokens > 0 ? Math.min(b.maxTokens, T.maxTokens) : T.maxTokens, format };
}

/** everything the log says about inference: who serves what, which requests stand, who claimed them, who answered. Only what counts is read. */
export function read(space) {
  const L = space.view(), dead = deadSet(L);
  const live = (e) => e.ok && e.body && !dead.has(e.id);
  const nodes = new Map();   // device -> { device, models, def, entry }   (the log is in causal order: the newest says what it serves now)
  for (const e of L) if (e.op === 'infer-node=' && live(e)) { const device = deviceOf(e.writer); nodes.set(device, { device, models: names(e.body.models), def: isText(e.body.def) ? e.body.def : '', entry: e.id }); }
  const requests = [], claims = new Map(), done = new Map();
  for (const e of L) {
    if (!live(e)) continue;
    if (e.op === 'infer+') { const r = requestOf(e); if (r) requests.push(r); continue; }
    if (e.op !== 'infer-claim+' && e.op !== 'infer-done+') continue;
    const device = deviceOf(e.writer), req = e.body.req;
    if (!nodes.has(device) || !isText(req)) continue;   // a claim or an answer counts only from a device that says it serves models
    const into = e.op === 'infer-claim+' ? claims : done;
    (into.get(req) || into.set(req, []).get(req)).push({ id: e.id, device, body: e.body });
  }
  for (const list of claims.values()) list.sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const list of done.values()) list.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { nodes, requests, claims, done };
}

/** the devices that say they serve models, and which (the newest word of each) */
export const serving = (space) => [...read(space).nodes.values()].filter((n) => n.models.length);
/** the devices that can answer for `model` (any model when none is named) */
export const nodesFor = (space, model = '') => serving(space).filter((n) => !model || n.models.includes(model));

/** the answer to a request: the lowest answer entry of a serving device, whatever it says (a failure is an answer too) */
export function answerOf(space, id) {
  const a = (read(space).done.get(id) || [])[0];
  return a ? { entry: a.id, node: a.device, text: typeof a.body.text === 'string' ? a.body.text : '', model: a.body.model || '', error: a.body.error ? String(a.body.error) : '' } : null;
}

/** requests nobody has taken: no answer, no claim, not withdrawn. `serves(request)` narrows to what a node can do. */
export function pending(space, serves = () => true) {
  const { requests, claims, done } = read(space);
  return requests.filter((r) => !done.has(r.id) && !claims.has(r.id) && serves(r));
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
// one sync at a time per space, each started after the call that asks for it: several askers of one space (a chat, an automation) do not sync over each other,
// and a sync asked for after an entry was written always carries that entry
const syncing = new WeakMap();
const syncQuietly = (space) => {
  if (typeof space.syncOnce !== 'function') return Promise.resolve();
  const next = (syncing.get(space) || Promise.resolve()).then(() => space.syncOnce()).catch(() => { /* offline: act on the log held here */ });
  syncing.set(space, next);
  return next;
};
/** take a request back, and send that on: a device that does not sync by itself would otherwise leave the request standing for every node. `infer`: the app's own retraction, kept out of the person's actions */
async function withdraw(space, entryId) {
  try { space.append('retract', { of: entryId, why: 'infer' }); await space.settle(); } catch { return; }   // nothing to take back
  await syncQuietly(space);
}

/**
 * ask a device of the space to run a model. Resolves to { text, model, node }. Throws an Error with a `code`:
 *   TOO_LONG    the prompt is over the line a node reads
 *   NO_NODE     no device of the space says it serves that model (the message says how to start one)
 *   TIMEOUT     nobody answered in time; the request is withdrawn
 *   ABORTED     the caller's signal fired; the request is withdrawn
 *   NODE_FAILED a node took it and could not answer; its words are in the message
 */
export async function ask(space, { prompt, messages = null, system = '', model = '', temperature, seed, maxTokens, format = null, waitMs = T.waitMs, pollMs = T.pollMs, signal = null } = {}) {
  prompt = String(prompt == null ? '' : prompt); system = String(system || '');
  let turns = null;
  if (messages != null) {
    if (!Array.isArray(messages) || messages.some((m) => m && typeof m.content === 'string' && m.content.length > T.maxPrompt)) throw fail('TOO_LONG', `a request may carry at most ${T.maxPrompt} characters`);
    turns = turnsOf(messages);
    if (!turns) throw fail('BAD_MESSAGES', `messages are [{ role: system | user | assistant, content: text }], at most ${T.maxPrompt} characters in all`);
  } else if (!prompt) throw fail('EMPTY', 'nothing to ask');
  if (prompt.length > T.maxPrompt || system.length > T.maxPrompt) throw fail('TOO_LONG', `a request may carry at most ${T.maxPrompt} characters`);
  if (format != null && !formatOf(format)) throw fail('BAD_FORMAT', `format is "json" or a schema of at most ${T.maxFormat} characters`);
  await syncQuietly(space);   // who is serving is a thing the log says: look before asking
  if (!nodesFor(space, model).length) throw fail('NO_NODE', model
    ? `no device of this space serves "${model}". Start one: node app/headless.mjs --dir <dir> --passphrase <pw> --join <link> --infer --infer-model ${model}`
    : 'no device of this space serves a model. Start one: node app/headless.mjs --dir <dir> --passphrase <pw> --join <link> --infer --infer-model <name>');
  const id = newId();
  const body = { id, ...(turns ? { messages: turns } : { prompt }), ...(system ? { system } : {}), ...(model ? { model } : {}), ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(Number.isInteger(seed) ? { seed } : {}), ...(Number.isInteger(maxTokens) && maxTokens > 0 ? { maxTokens } : {}), ...(format ? { format } : {}) };
  const sent = space.append('infer+', body);
  await space.settle();   // signed before it is offered: a node reads only what counts
  const until = Date.now() + waitMs;
  for (;;) {
    await syncQuietly(space);
    const a = answerOf(space, id);
    if (a) {
      if (a.error) throw fail('NODE_FAILED', a.error);
      return { text: a.text, model: a.model, node: a.node };
    }
    if (signal && signal.aborted) { await withdraw(space, sent.id); throw fail('ABORTED', 'stopped'); }
    if (Date.now() >= until) { await withdraw(space, sent.id); throw fail('TIMEOUT', `no device answered within ${Math.round(waitMs / 1000)} s`); }
    await sleep(Math.min(pollMs, Math.max(0, until - Date.now())));
  }
}

/** an `askModel(user, system)` that runs on another device: the shape swarm.mjs and automations already take */
export const remoteAskModel = (space, base = {}) => async (user, system) => (await ask(space, { ...base, prompt: user, system: system || base.system || '' })).text;

// ---- serving ------------------------------------------------------------------------------------------------------------------------------

/** the models this node can serve right now, and the one a request that names none gets: what its own runtime lists, never what the log says */
async function offered(generate, signal) {
  const have = names(await generate.models({ signal }));
  const def = have.includes(generate.def) ? generate.def : have[0] || '';
  return { models: have, def };
}

/** say what this device serves, when that differs from what its newest entry says (it is read back from the log, so a restart does not repeat itself) */
async function advertise(space, { models, def }) {
  const me = deviceOf(space.writer), mine = read(space).nodes.get(me);
  if (mine && mine.def === def && JSON.stringify(mine.models) === JSON.stringify(models)) return false;
  if (!mine && !models.length) return false;   // nothing served and nothing said: stay quiet
  space.append('infer-node=', { device: me, models, def });
  await space.settle();
  return true;
}

/**
 * one pass of a serving node: say what it serves, take what is pending that it can answer, run it, write it back. The model on this computer works on
 * one request at a time. `generate` is { models(), generate(), def } (see ollama() / openaiCompatible()).
 */
export async function serveOnce(space, { generate, signal = null } = {}) {
  const out = { advertised: false, served: [], skipped: [], errors: [] };
  await syncQuietly(space);
  let offer;
  try { offer = await offered(generate, signal); }
  catch (e) { offer = { models: [], def: '' }; out.errors.push({ error: `the model runtime did not answer: ${e && e.message || e}` }); }   // a node that cannot run a model stops saying it can
  out.advertised = await advertise(space, offer);
  if (out.advertised) await syncQuietly(space);   // said out loud now: whoever asks next looks for it before it writes anything
  if (!offer.models.length) return out;
  const me = deviceOf(space.writer);
  for (const r of pending(space, (q) => !q.model || offer.models.includes(q.model))) {
    const claim = space.append('infer-claim+', { req: r.id, node: me, at: Date.now() }, [r.entry]);
    await space.settle(); await syncQuietly(space);
    const first = (read(space).claims.get(r.id) || [])[0];
    if (!first || first.id !== claim.id) { out.skipped.push({ req: r.id, why: 'another node took it first' }); continue; }   // the lowest claim goes on; both nodes read the same order
    const model = r.model || offer.def, t0 = Date.now();
    try {
      const got = await generate.generate({ prompt: r.prompt, messages: r.messages, system: r.system, model, temperature: r.temperature, seed: r.seed, format: r.format, maxTokens: r.maxTokens, signal: signal || AbortSignal.timeout(T.genMs) });
      const text = typeof got === 'string' ? got : String(got && got.text || '');
      space.append('infer-done+', { req: r.id, node: me, model, text, ms: Date.now() - t0 }, [claim.id]);
    } catch (e) {
      // short and local-detail free: the asker reads this, and so does every member of the space
      space.append('infer-done+', { req: r.id, node: me, model, error: `the model on that device did not answer (${e && e.name === 'TimeoutError' ? 'too slow' : 'failed'})` }, [claim.id]);
      out.errors.push({ req: r.id, error: String(e && e.message || e) });
    }
    await space.settle(); await syncQuietly(space);
    out.served.push({ req: r.id, model });
  }
  return out;
}

/** keep serving: a pass every `passMs`, never two at once. Returns a function that stops it. */
export function serve(space, { generate, passMs = T.passMs, onPass = () => {}, onError = () => {} } = {}) {
  let stopped = false, busy = false;
  const pass = async () => {
    if (busy || stopped) return; busy = true;
    try { onPass(await serveOnce(space, { generate })); } catch (e) { onError(e); } finally { busy = false; }
  };
  pass();
  const timer = setInterval(pass, passMs);
  return () => { stopped = true; clearInterval(timer); };
}

// ---- runtimes on this computer ---------------------------------------------------------------------------------------------------------------
// Both talk to an address the node's owner chose when starting it. A request cannot change it.

const trim = (u) => String(u).replace(/\/+$/, '');   // regex-ok: trailing slashes on a URL, not language
async function json(r, what) { if (!r.ok) throw new Error(`${what} answered ${r.status}`); return r.json(); }
/** what the runtime is told: the conversation when the request carries one (with the request's own system text first), else the one question */
const chatOf = ({ system, prompt, messages }) => (messages ? [...(system ? [{ role: 'system', content: system }] : []), ...messages] : [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }]);

/** Ollama (https://ollama.com): /api/tags lists models, /api/show says what each can do, /api/chat runs one */
export function ollama({ url = 'http://127.0.0.1:11434', model = '', fetch: f = globalThis.fetch } = {}) {
  const base = trim(url), can = new Map();   // can: model name + digest -> whether it can write text (asked once, not every pass)
  const writes = async (m, signal) => {
    const key = `${m.name || m.model}\n${m.digest || ''}`;
    if (!can.has(key)) {
      let caps = null;
      try { const r = await f(`${base}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ model: m.name || m.model }) }); if (r.ok) caps = (await r.json()).capabilities; } catch { /* a runtime that cannot say */ }
      can.set(key, !Array.isArray(caps) || caps.includes('completion'));   // an embedding model cannot write text; a runtime that does not say is believed
    }
    return can.get(key);
  };
  return {
    kind: 'ollama', url: base, def: model,
    async models({ signal } = {}) {
      const tags = (await json(await f(`${base}/api/tags`, { signal }), 'ollama')).models || [], out = [];
      for (const m of tags) if (await writes(m, signal)) out.push(m.name || m.model);
      return out;
    },
    async generate({ prompt, system, messages, model: m, temperature, seed, format, maxTokens, signal }) {
      const j = await json(await f(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ model: m, stream: false, messages: chatOf({ system, prompt, messages }), ...(format ? { format } : {}),
          options: { temperature, ...(Number.isInteger(seed) ? { seed } : {}), ...(maxTokens ? { num_predict: maxTokens } : {}) } }) }), 'ollama');
      if (j.error) throw new Error(`ollama: ${String(j.error).slice(0, 120)}`);
      return { text: String(j.message && j.message.content || '').trim(), model: m };
    },
  };
}

/** anything that speaks the OpenAI chat API on this computer or its network: llama.cpp's server, LM Studio, vLLM, Ollama's /v1. The key, if it needs one, comes from the node's own settings. */
export function openaiCompatible({ url = 'http://127.0.0.1:8080/v1', model = '', key = '', fetch: f = globalThis.fetch } = {}) {
  const base = trim(url), head = { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  return {
    kind: 'openai', url: base, def: model,
    async models({ signal } = {}) { const j = await json(await f(`${base}/models`, { headers: head, signal }), 'model server'); return (j.data || []).map((m) => m.id); },
    async generate({ prompt, system, messages, model: m, temperature, seed, format, maxTokens, signal }) {
      const j = await json(await f(`${base}/chat/completions`, { method: 'POST', headers: head, signal,
        body: JSON.stringify({ model: m, stream: false, messages: chatOf({ system, prompt, messages }), temperature, ...(Number.isInteger(seed) ? { seed } : {}),
          ...(format ? { response_format: { type: 'json_object' } } : {}), ...(maxTokens ? { max_tokens: maxTokens } : {}) }) }), 'model server');
      const c = j.choices && j.choices[0];
      return { text: String(c && c.message && c.message.content || '').trim(), model: m };
    },
  };
}
