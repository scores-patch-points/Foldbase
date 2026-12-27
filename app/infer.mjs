// infer.mjs: run a model on another device of the space. The log is the hub, as it is for automations: a request to think is an entry, a device that
// holds a model claims it, runs it on ITS OWN computer, and writes the answer back as an entry. Nothing is dialed: the request and the answer travel
// over whatever routes the space already uses (relay, mailbox, direct, LoRa...), sealed under the space key like every other entry, and, inside that, sealed
// again so that only the asking device and the one serving device can read them (infer-seal.mjs).
//
//   infer+        a request:  { id, to, model?, seal }   `to` is the one device asked; `seal` holds, for it alone, { prompt | messages, system?, temperature?,
//                 seed?, maxTokens?, format? }   (messages: a conversation, [{ role, content }])
//   infer-node=   a device saying what it serves:  { device, models, def, windows?, schemaText?, seal: { pub, box, sig } }   (one address per device; the newest
//                 entry is what it serves now; windows: tokens per model; seal: the key to seal requests to it with, signed by its device key)
//   infer-claim+  a node taking a request: { req, node }. Where two processes of one device take it at once, the lowest entry id goes on
//   infer-done+   the answer:  { req, node, seal }, holding for the asker alone { text, model, ms, usage? } or { error }
//
//   const answer = await ask(space, { prompt, system, model })          // -> { text, model, node }; throws a coded error (NO_NODE, NO_SEAL, TIMEOUT, NODE_FAILED...)
//   const askModel = remoteAskModel(space)                              // the (user, system) => text shape swarm.mjs and automations already take
//   const stop = serve(space, { generate: ollama({ model: 'gemma2:2b' }) })   // what `node app/headless.mjs --infer` runs
//
// WHO CAN READ. The asking device, and the device the request is sealed to. A serving node publishes an X-Wing key (pq-wrap.mjs) made when it starts serving and
// held only in its memory, signed by its device key; not the box key it already publishes, which also opens the space's key changes. Once the node stops and the
// asker forgets the request's own key, nobody can open the exchange. The ASKER chooses the device (pick()): only one it trusts where it trusts any that serves the
// model, else any of them, so a member who offers to serve a model can then be asked and read what it was sent. There is no unsealed path: a node that publishes
// no key is not asked (NO_SEAL, nothing written), and a node that meets an unsealed request refuses it without running it.
// WHAT STILL SHOWS to every member: which device asked which, the model's name, when, how long the request and the reply were (nothing is padded), and whether
// it was claimed, answered or withdrawn. The serving device reads everything: it runs the model.
//
// WHO MAY ASK, WHO MAY ANSWER. Only entries that COUNT (`ok`: signed by a device with a grant chain to the account, inside its scope) are read, so a
// device that was never let in, or an invite scoped away from `infer:` addresses, can neither spend a node's computer nor put words in its mouth. An
// answer counts only from a device that has said it serves models, and who gave it is read from the signed writer, never from a field of the body.
// A request carries a prompt and a model NAME. It never carries an address: the endpoint a node calls is the one its owner started it with, and a
// model not on that node's own list is refused. The sealed request and reply sit in the log, which is append-only: a withdrawal (a retraction) takes them
// out of every view but does not erase them. Streaming is not offered: the answer arrives whole.
//
// The Ask chat reaches its model through an Ollama-shaped address (The Fold's FOLD_MOUTH_URL). infer-proxy.mjs answers that shape on this computer and asks the
// space's nodes: `--infer-proxy` on a headless node. Nothing of The Fold or of the vendored chat changes.
//
// COORDINATION IS CAUSAL, NOT A CLOCK. A request is pending until an answer or a claim of the device it is for references it. A node that died after claiming
// leaves its request unanswered; the asker, not a timer on the nodes, decides when it has waited enough: it withdraws that request and may ask again. A
// request nobody claims is also sent to the next device the asker would choose (claimMs); the first to claim goes on and the rest are withdrawn.

import { refuseOffDevice, farModel } from './ai-doors.mjs';
import { ledger, inTurn, waitState } from './commons-ledger.mjs';
import { enforced } from './release.mjs';
import { deadSet } from './history.mjs';
import { newBox, isHybridKey, sealRequest, openRequest, sealReply, openReply } from './infer-seal.mjs';

// typed gaps: lines someone chose and nobody measured. None of them decides what the system concludes; each only bounds how long or how much.
export const T = {
  maxPrompt: 64_000,    // typed gap: characters one request may carry (the asker will not write more, a node will not read more)
  maxTokens: 4096,      // typed gap: the most a node lets one answer run to
  waitMs: 120_000,      // typed gap: how long an asker waits before it withdraws the request
  claimMs: 15_000,      // typed gap: how long an asker waits for a claim before it also asks the next device it would choose
  pollMs: 1000,         // typed gap: how often an asker looks for the answer
  passMs: 2000,         // typed gap: how often a serving node looks for requests
  genMs: 300_000,       // typed gap: how long a node lets the model on its own computer work on one request
  maxFormat: 16_000,    // typed gap: characters of a JSON-schema a request may carry for the shape of the answer
  charsPerToken: 2.99,  // measured by The Fold on code (the-fold experiments/context-growth/calibration.json): how long a prompt is in tokens, roughly
  fitsAsIs: 2048,       // typed gap: a prompt under this many tokens is left to the runtime's own context window
};

/** what a node says to a request that came unsealed, from a device too old to seal */
export const NOT_SEALED = 'this device runs sealed requests only: update the asking device';

const fail = (code, message) => Object.assign(new Error(message), { code });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** the device a writer name belongs to (the same reading the engine's peers() makes: the tab part is dropped) */
export const deviceOf = (writer) => String(writer).split('.').slice(0, String(writer).startsWith('guest.') ? 2 : 1).join('.');
const isText = (v) => typeof v === 'string' && v.length > 0;
const names = (v) => (Array.isArray(v) ? [...new Set(v.filter(isText))].sort() : []);
/** tokens per model, only for models listed and only whole positive numbers */
const windowsOf = (v, models) => Object.fromEntries(models.map((m) => [m, v && v[m]]).filter(([, w]) => Number.isInteger(w) && w > 0));
/** token counts as a runtime reports them, or null */
const usageOf = (u) => (u && Number.isInteger(u.in) && Number.isInteger(u.out) && u.in >= 0 && u.out >= 0 ? { in: u.in, out: u.out } : null);

const ROLES = new Set(['system', 'user', 'assistant']);
/** a conversation as a model takes it, or null: roles from this list only, text only, and no more than one request may carry */
function turnsOf(v) {
  if (!Array.isArray(v) || !v.length) return null;
  let n = 0;
  for (const m of v) { if (!m || typeof m !== 'object' || !ROLES.has(m.role) || typeof m.content !== 'string') return null; n += m.content.length; }
  return n <= T.maxPrompt ? v.map((m) => ({ role: m.role, content: m.content })) : null;
}
/**
 * the shape an answer is asked to take: 'json', or a schema (data for the runtime, never an address), or null. A schema may come written as text: the log
 * sorts the keys of what it holds, and a runtime writes a reply's fields in the order the schema names them.
 */
const formatOf = (v) => {
  if (v === 'json') return 'json';
  if (typeof v === 'string') { if (v.length > T.maxFormat) return null; try { v = JSON.parse(v); } catch { return null; } }
  return v && typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length <= T.maxFormat ? v : null;
};
const lastSaid = (turns) => { for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'user' && turns[i].content) return turns[i].content; return ''; };

/** what a model is asked to do, or null when it is not something this module would write */
function contentOf(b) {
  if (!b || typeof b !== 'object') return null;
  const turns = b.messages == null ? null : turnsOf(b.messages);
  if (b.messages != null && !turns) return null;
  const hasPrompt = typeof b.prompt === 'string' && b.prompt.length > 0 && b.prompt.length <= T.maxPrompt;
  if (!hasPrompt && !turns) return null;
  if (b.system != null && (typeof b.system !== 'string' || b.system.length > T.maxPrompt)) return null;
  const format = b.format == null ? null : formatOf(b.format);
  if (b.format != null && !format) return null;
  return { prompt: hasPrompt ? b.prompt : lastSaid(turns), messages: turns, system: b.system || '',
    temperature: Number.isFinite(b.temperature) ? Math.min(2, Math.max(0, b.temperature)) : 0.2, seed: Number.isInteger(b.seed) ? b.seed : null,
    maxTokens: Number.isInteger(b.maxTokens) && b.maxTokens > 0 ? Math.min(b.maxTokens, T.maxTokens) : T.maxTokens, format };
}

/** the request in an entry: sealed to one device (`to`, `seal`), or unsealed, as an older device writes it, which a node answers only to refuse */
function requestOf(e) {
  const b = e.body;
  if (!b || !isText(b.id) || (b.model != null && typeof b.model !== 'string')) return null;
  const head = { id: b.id, entry: e.id, by: deviceOf(e.writer), model: b.model || '' };
  if (b.seal != null) return isText(b.to) && typeof b.seal === 'object' ? { ...head, to: b.to, seal: b.seal } : null;
  return contentOf(b) ? { ...head, to: '', seal: null } : null;
}

/** the key to seal to, from a node's own entry, only when the device it names signed it */
const cardOf = (space, c, device) => (c && isHybridKey(c.box) && typeof space.inferCardFrom === 'function' && space.inferCardFrom(c, device) ? { pub: c.pub, box: c.box } : null);
const trusts = (space, pub) => typeof space.trustsDevice === 'function' && space.trustsDevice(pub);

/** everything the log says about inference: who serves what, which requests stand, who claimed them, who answered. Only what counts is read. */
export function read(space) {
  const L = space.view(), dead = deadSet(L);
  const live = (e) => e.ok && e.body && !dead.has(e.id);
  const nodes = new Map(), held = new Map(), known = new Map();   // device -> { device, models, def, card, entry }   (the log is in causal order: the newest says what it serves now)
  const ours = (pub) => (known.has(pub) ? known : known.set(pub, trusts(space, pub))).get(pub);
  for (const e of L) if (e.op === 'infer-node=' && live(e)) {
    const device = deviceOf(e.writer), models = names(e.body.models), card = cardOf(space, e.body.seal, device);
    if (card && held.has(device) && held.get(device) !== card.pub) continue;   // a second key under a trusted device's name does not speak over it
    if (card && ours(card.pub)) held.set(device, card.pub);
    nodes.set(device, { device, models, def: isText(e.body.def) ? e.body.def : '', windows: windowsOf(e.body.windows, models), schemaText: e.body.schemaText === true, card, entry: e.id });
  }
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
/** names that are not models but other work a device does (work.mjs): a question that names no model never goes to them */
export const WORK = 'work:', isWork = (name) => String(name).startsWith(WORK);
/** the devices that can answer for `model` (any model when none is named) */
export const nodesFor = (space, model = '') => serving(space).filter((n) => (model ? n.models.includes(model) : n.models.some((m) => !isWork(m))));

/** those that can be asked: they also publish a key to seal to */
export const askable = (space, model = '') => nodesFor(space, model).filter((n) => n.card);

/** why nobody can be asked for `model`, or null when somebody can */
export function whyNot(space, model = '') {
  const all = nodesFor(space, model), what = model ? `"${model}"` : 'a model';
  if (!all.length) return fail('NO_NODE', `no device of this space serves ${what}. Start one: node app/headless.mjs --dir <dir> --passphrase <pw> --join <link> --infer --infer-model ${model || '<name>'}`);
  if (!all.some((n) => n.card)) return fail('NO_SEAL', `${all.map((n) => n.device).join(', ')} serves ${what} but cannot be sent a sealed request: update it. Nothing was sent.`);
  return null;
}

// the devices (by key) that did not claim in time, asked last by this process; never written, never a verdict on them
const silent = new WeakMap();
const silentOf = (space) => silent.get(space) || silent.set(space, new Set()).get(space);

/**
 * which device to seal the next copy to, or null when none is left to try. If this person has reason to trust any device that serves the model
 * (space.trustsDevice), only those are ever asked. Among them, those that went silent come last, and otherwise it is chance, so no member can steer it.
 */
function pick(space, model, tried) {
  const ours = askable(space, model).filter((n) => trusts(space, n.card.pub));   // never anyone else's: it would read the request in the clear
  const open = ours.filter((n) => !tried.has(n.card.box)), quiet = silentOf(space);
  const from = open.some((n) => !quiet.has(n.card.pub)) ? open.filter((n) => !quiet.has(n.card.pub)) : open;
  return from[Math.floor(Math.random() * from.length)] || null;
}

/** of a list of claims or answers for a request, those that count for it: a sealed request's are its own device's only */
const forIt = (list, r) => (list.get(r.id) || []).filter((x) => !r.to || x.device === r.to);

/** the first answer entry of a request, as the log shows it. A sealed one's words are only for the asker, who opens it with the request's key. */
export function answerOf(space, id) {
  const { requests, done } = read(space), r = requests.find((x) => x.id === id) || { id, to: '' };
  const a = forIt(done, r)[0];
  return a ? { entry: a.id, node: a.device, sealed: !!a.body.seal, error: a.body.error ? String(a.body.error) : '' } : null;
}

/** what was answered, oldest answer first, with how long each question waited */
function answered(space) {
  const { requests, done } = read(space), at = new Map(space.viewAll().map((e) => [e.id, e.ts])), out = [];
  for (const r of requests) { const a = forIt(done, r)[0]; if (a && !a.body.error) out.push({ asker: deviceOf(r.by), server: a.device, at: at.get(a.id), wait: at.get(a.id) - at.get(r.entry) }); }
  return out.sort((a, b) => a.at - b.at);
}

/** how answering is going for the whole space now: 'ok' | 'strained' | 'unknown' (too little seen to say) */
export function answerHealth(space, now = Date.now()) {
  const at = new Map(space.viewAll().map((e) => [e.id, e.ts])), waiting = pending(space);
  const oldest = waiting.reduce((m, r) => Math.max(m, now - at.get(r.entry) || 0), 0);
  return { ...waitState(answered(space).map((a) => a.wait).filter((w) => w >= 0), oldest), waiting: waiting.length };
}

/** the space's shared books: storage and answers (commons-ledger.mjs) */
export function books(space) {
  const answers = answered(space);
  const entries = space.viewAll().filter((e) => e.ok !== false).map((e) => ({ id: e.id, kind: e.op, by: e.writer, body: e.body, of: e.op === 'retract' ? [e.body.of] : e.of || [] }));
  return ledger(entries, answers);
}

/** each asker's first question before anyone's second, so that one who queues many does not hold up the rest */
export const turns = (requests) => { const n = new Map(); return requests.map((r, i) => { const k = n.get(r.by) || 0; n.set(r.by, k + 1); return { r, k, i }; }).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.r); };

/** requests nobody has taken: no answer, no claim, not withdrawn. `serves(request)` narrows to what a node can do. */
export function pending(space, serves = () => true) {
  const { requests, claims, done } = read(space);
  return requests.filter((r) => !forIt(done, r).length && !forIt(claims, r).length && serves(r));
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

/** the reply to one sealed request, if an answer of its device opens with its key: what someone without the key wrote is not an answer */
async function replyTo(done, s) {
  for (const a of forIt(done, { id: s.id, to: s.node.device })) { const got = await openReply(s.key, s.ctx, a.body.seal); if (got) return got; }
  return null;
}

let record = null;
/** where each question to a model is written down before it is asked: the page's own log (index.html aiNoted) or a folder's record (connect/keeper.mjs journalOf). None: nothing is asked. */
export const recordAsks = (write) => { record = write; };
export async function noted(door, model) {
  if (!record) throw fail('NO_RECORD', 'nothing here writes down what a model is shown, so it was not asked');
  try { await record({ agent: model || 'a model', door, tool: 'ask', mode: 'device', released: 1 }); } catch (e) { throw fail('NO_RECORD', `what a model is shown could not be written down, so it was not asked: ${e.message}`); }
}

/**
 * ask a device of the space to run a model. Resolves to { text, model, node }. Throws an Error with a `code`:
 *   TOO_LONG    the prompt is over the line a node reads
 *   NO_NODE     no device of the space says it serves that model (the message says how to start one)
 *   NO_SEAL     devices serve it, but none can be sent a sealed request; nothing is written
 *   TIMEOUT     nobody answered in time; the request is withdrawn
 *   ABORTED     the caller's signal fired; the request is withdrawn
 *   NO_RECORD   the question could not be written down first (recordAsks); nothing is sent
 *   NODE_FAILED a node took it and could not answer; its words are in the message
 */
export async function ask(space, { prompt, messages = null, system = '', model = '', temperature, seed, maxTokens, format = null, waitMs = T.waitMs, pollMs = T.pollMs, claimMs = T.claimMs, signal = null, door = 'own device' } = {}) {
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
  const no = whyNot(space, model);
  if (no) throw no;
  if (!askable(space, model).some((n) => trusts(space, n.card.pub))) throw fail('NOT_YOURS', 'no device of yours serves that model. If one here is yours, say so under Devices. Nothing was sent.');
  const content = { ...(turns ? { messages: turns } : { prompt }), ...(system ? { system } : {}), ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(Number.isInteger(seed) ? { seed } : {}), ...(Number.isInteger(maxTokens) && maxTokens > 0 ? { maxTokens } : {}), ...(format ? { format } : {}) };
  await noted(door, model);
  const tried = new Set();   // the keys a copy was sealed to
  let sent = [];             // the copies standing: { id, entry, node, key, ctx, at }
  const send = async () => {
    for (let node; (node = pick(space, model, tried));) {
      tried.add(node.card.box);
      const id = newId(), ctx = { log: space.logName, id, from: deviceOf(space.writer), to: node.device, model };
      let sealed;
      try { sealed = await sealRequest(node.card.box, ctx, content); } catch { continue; }   // a key that cannot be sealed to: the next device
      const e = space.append('infer+', { id, to: node.device, ...(model ? { model } : {}), seal: sealed.seal });
      await space.settle();   // signed before it is offered: a node reads only what counts
      sent.push({ id, entry: e.id, node, key: sealed.key, ctx, at: Date.now() });
      return;
    }
  };
  const takeBack = async (list) => { for (const s of list) await withdraw(space, s.entry); sent = sent.filter((s) => !list.includes(s)); };
  await send();
  if (!sent.length) throw fail('NO_SEAL', 'no device serving it has a key that can be sealed to. Nothing was sent.');
  const until = Date.now() + waitMs;
  for (;;) {
    await syncQuietly(space);
    const { nodes, claims, done } = read(space);
    for (const s of sent) {
      const a = await replyTo(done, s);
      if (!a) continue;
      silentOf(space).delete(s.node.card.pub);
      await takeBack(sent.filter((o) => o !== s && !forIt(claims, { id: o.id, to: o.node.device }).length));
      if (a.error) throw fail('NODE_FAILED', String(a.error));
      const usage = usageOf(a.usage);
      return { text: typeof a.text === 'string' ? a.text : '', model: a.model || '', node: s.node.device, ...(usage ? { usage } : {}) };
    }
    if (signal && signal.aborted) { await takeBack(sent); throw fail('ABORTED', 'stopped'); }
    if (Date.now() >= until) {
      await takeBack(sent);
      const all = askable(space, model), ours = all.filter((n) => trusts(space, n.card.pub)).length;   // say so when others were left unasked on purpose
      throw fail('TIMEOUT', `no device answered within ${Math.round(waitMs / 1000)} s${ours && ours < all.length ? '. Only devices you trust were asked; others that serve it were not' : ''}`);
    }
    const taken = sent.filter((s) => forIt(claims, { id: s.id, to: s.node.device }).length);
    if (taken.length) {
      for (const s of taken) silentOf(space).delete(s.node.card.pub);
      await takeBack(sent.filter((s) => !taken.includes(s)));   // one has it: the others are not to run it too
    } else {
      const last = sent.at(-1);
      const moved = nodes.get(last.node.device)?.card?.box !== last.node.card.box;   // it started again, or stopped serving: what was sealed to its old key cannot be opened
      const quiet = Date.now() - last.at >= claimMs;
      if (quiet) silentOf(space).add(last.node.card.pub);
      if (moved || quiet) await send();
    }
    await sleep(Math.min(pollMs, Math.max(0, until - Date.now())));
  }
}

/** an `askModel(user, system)` that runs on another device: the shape swarm.mjs and automations already take */
export const remoteAskModel = (space, base = {}) => async (user, system) => (await ask(space, { ...base, prompt: user, system: system || base.system || '' })).text;

// ---- serving ------------------------------------------------------------------------------------------------------------------------------

/** the models this node can serve right now, and the one a request that names none gets: what its own runtime lists, never what the log says */
async function offered(generate, signal) {
  const have = names(await generate.models({ signal }));
  const def = have.includes(generate.def) ? generate.def : have.find((m) => !isWork(m)) || '';
  return { models: have, def, windows: windowsOf(generate.windows ? generate.windows() : {}, have) };
}

// this process's key to be sealed to: made when it first serves, held in memory only, so it is gone when the process is
const keys = new WeakMap();
function ownKey(space) {
  let k = keys.get(space);
  if (!k) { const b = newBox(); keys.set(space, k = { secret: b.secret, card: space.inferCard(b.pub), said: false, unreadable: new Map() }); }
  return k;
}

/** say what this device serves and how to seal to it, when that differs from what its newest entry says */
async function advertise(space, { models, def, windows = {} }) {
  const me = deviceOf(space.writer), mine = read(space).nodes.get(me), key = ownKey(space);
  const same = mine && mine.def === def && mine.schemaText && JSON.stringify(mine.models) === JSON.stringify(models) && JSON.stringify(mine.windows) === JSON.stringify(windows);
  // a newer entry under this device with another key (a second tab of it) is not fought over: this key is said once, and again only when a request shows it is needed
  if (same && (mine.card?.box === key.card.box || key.said)) return false;
  if (!mine && !models.length) return false;   // nothing served and nothing said: stay quiet
  space.append('infer-node=', { device: me, models, def, schemaText: true, seal: key.card, ...(Object.keys(windows).length ? { windows } : {}) });
  await space.settle();
  key.said = true;
  return true;
}

/**
 * one pass of a serving node: say what it serves, take what is pending that it can answer, run it, write it back. The model on this computer works on
 * one request at a time. `generate` is { models(), generate(), def } (see ollama() / openaiCompatible()).
 */
export async function serveOnce(space, { generate, signal = null, from = null } = {}) {
  const out = { advertised: false, served: [], skipped: [], errors: [] };
  await syncQuietly(space);
  let offer;
  try { offer = await offered(generate, signal); }
  catch (e) { offer = { models: [], def: '' }; out.errors.push({ error: `the model runtime did not answer: ${e && e.message || e}` }); }   // a node that cannot run a model stops saying it can
  out.advertised = await advertise(space, offer);
  if (out.advertised) await syncQuietly(space);   // said out loud now: whoever asks next looks for it before it writes anything
  if (!offer.models.length) return out;
  const me = deviceOf(space.writer), key = ownKey(space);
  const waiting = pending(space, (q) => (!q.seal || q.to === me) && (q.model ? offer.models.includes(q.model) : !!offer.def) && (!from || from(q)));   // `from`: a node that serves only some askers leaves the rest alone
  const inOrder = turns(waiting);
  for (const r of enforced() ? inTurn(inOrder, books(space), answerHealth(space)) : inOrder) {
    let opened = null, ctx = null;
    if (r.seal) {
      ctx = { log: space.logName, id: r.id, from: r.by, to: me, model: r.model };
      opened = await openRequest(key.secret, ctx, r.seal);
      if (!opened) {   // sealed to a key this process does not hold: an earlier run of it, or another tab of this device
        const seen = key.unreadable.get(r.entry) || 0; key.unreadable.set(r.entry, seen + 1);
        if (seen === 1) key.said = false;   // still unclaimed a pass later: say this key again, and the asker seals to it
        out.skipped.push({ req: r.id, why: 'sealed to a key this device does not hold' }); continue;
      }
    }
    const claim = space.append('infer-claim+', { req: r.id, node: me, at: Date.now() }, [r.entry]);
    await space.settle(); await syncQuietly(space);
    const first = forIt(read(space).claims, r)[0];
    if (!first || first.id !== claim.id) { out.skipped.push({ req: r.id, why: 'another node took it first' }); continue; }   // the lowest claim goes on; both nodes read the same order
    if (!opened) {   // came unsealed: not run, and the asker is told why
      space.append('infer-done+', { req: r.id, node: me, error: NOT_SEALED }, [claim.id]);
      await space.settle(); await syncQuietly(space);
      out.errors.push({ req: r.id, error: 'the request came unsealed: refused' }); continue;
    }
    const model = r.model || offer.def, t0 = Date.now(), want = contentOf(opened.content);
    let reply;
    if (!want) reply = { error: 'that is not a request this device reads' };
    else try {
      const got = await generate.generate({ ...want, model, signal: signal || AbortSignal.timeout(T.genMs) });
      const text = typeof got === 'string' ? got : String(got && got.text || ''), usage = usageOf(got && got.usage);
      reply = { model, text, ms: Date.now() - t0, ...(usage ? { usage } : {}) };
    } catch (e) {
      // short and local-detail free: the asker reads this
      reply = { model, error: `the model on that device did not answer (${e && e.name === 'TimeoutError' ? 'too slow' : 'failed'})` };
      out.errors.push({ req: r.id, error: String(e && e.message || e) });
    }
    space.append('infer-done+', { req: r.id, node: me, seal: await sealReply(opened.key, ctx, reply) }, [claim.id]);
    await space.settle(); await syncQuietly(space);
    out.served.push({ req: r.id, model });
  }
  return out;
}

/** keep serving: a pass every `passMs`, never two at once. Returns a function that stops it. */
export function serve(space, { generate, from = null, passMs = T.passMs, onPass = () => {}, onError = () => {} } = {}) {
  let stopped = false, busy = false;
  const pass = async () => {
    if (busy || stopped) return; busy = true;
    try { onPass(await serveOnce(space, { generate, from })); } catch (e) { onError(e); } finally { busy = false; }
  };
  pass();
  const timer = setInterval(pass, passMs);
  return () => { stopped = true; clearInterval(timer); };   // a pass under way ends by itself
}

// ---- runtimes on this computer ---------------------------------------------------------------------------------------------------------------
// Both talk to an address the node's owner chose when starting it. A request cannot change it.

const trim = (u) => String(u).replace(/\/+$/, '');   // regex-ok: trailing slashes on a URL, not language
async function json(r, what) { if (!r.ok) throw new Error(`${what} answered ${r.status}`); return r.json(); }
/** what the runtime is told: the conversation when the request carries one (with the request's own system text first), else the one question */
const chatOf = ({ system, prompt, messages }) => (messages ? [...(system ? [{ role: 'system', content: system }] : []), ...messages] : [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }]);

/** Ollama (https://ollama.com): /api/tags lists models, /api/show says what each can do, /api/chat runs one */
export function ollama({ url = 'http://127.0.0.1:11434', model = '', fetch: f = globalThis.fetch } = {}) {
  refuseOffDevice(url);
  const base = trim(url), can = new Map(), windows = {};   // can: model name + digest -> whether it can write text (asked once, not every pass), and its window
  const writes = async (m, signal) => {
    const name = m.name || m.model, key = `${name}\n${m.digest || ''}`;
    if (!can.has(key)) {
      let shown = null;
      try { const r = await f(`${base}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ model: name }) }); if (r.ok) shown = await r.json(); } catch { /* a runtime that cannot say */ }
      const caps = shown && shown.capabilities;
      const window = Object.entries((shown && shown.model_info) || {}).find(([k, v]) => k.endsWith('.context_length') && Number.isInteger(v) && v > 0)?.[1] || 0;
      can.set(key, { writes: !Array.isArray(caps) || caps.includes('completion'), window });   // an embedding model cannot write text; a runtime that does not say is believed
    }
    const known = can.get(key);
    if (known.window) windows[name] = known.window;
    return known.writes;
  };
  /** Ollama cuts a prompt that does not fit its default window without saying so: a long one is given a window it fits, up to what the model has */
  const windowFor = (m, chars, maxTokens) => {
    const prompt = Math.ceil(chars / T.charsPerToken);
    if (prompt <= T.fitsAsIs) return 0;
    const most = windows[m] || 0, need = prompt + Math.min(maxTokens || T.maxTokens, most ? Math.floor(most / 4) : T.maxTokens);
    const size = 2 ** Math.ceil(Math.log2(need));   // by powers of two, so the runtime does not reload the model at every step
    return most ? Math.min(size, most) : size;
  };
  return {
    kind: 'ollama', url: base, def: model,
    windows: () => ({ ...windows }),
    async models({ signal } = {}) {
      const tags = (await json(await f(`${base}/api/tags`, { signal }), 'ollama')).models || [], out = [];
      for (const m of tags) if (!farModel(m) && await writes(m, signal)) out.push(m.name || m.model);
      return out;
    },
    async generate({ prompt, system, messages, model: m, temperature, seed, format, maxTokens, signal }) {
      refuseOffDevice(url, { model: m }); await noted('this device', m);
      const said = chatOf({ system, prompt, messages }), ctx = windowFor(m, said.reduce((n, x) => n + x.content.length, 0), maxTokens);
      const j = await json(await f(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ model: m, stream: false, messages: said, ...(format ? { format } : {}),
          options: { temperature, ...(Number.isInteger(seed) ? { seed } : {}), ...(maxTokens ? { num_predict: maxTokens } : {}), ...(ctx ? { num_ctx: ctx } : {}) } }) }), 'ollama');
      if (j.error) throw new Error(`ollama: ${String(j.error).slice(0, 120)}`);
      const usage = usageOf({ in: j.prompt_eval_count, out: j.eval_count });
      return { text: String(j.message && j.message.content || '').trim(), model: m, ...(usage ? { usage } : {}) };
    },
  };
}

/** anything that speaks the OpenAI chat API on this computer or its network: llama.cpp's server, LM Studio, vLLM, Ollama's /v1. The key, if it needs one, comes from the node's own settings. */
export function openaiCompatible({ url = 'http://127.0.0.1:8080/v1', model = '', key = '', fetch: f = globalThis.fetch } = {}) {
  refuseOffDevice(url);
  const base = trim(url), head = { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  return {
    kind: 'openai', url: base, def: model,
    async models({ signal } = {}) { const j = await json(await f(`${base}/models`, { headers: head, signal }), 'model server'); return (j.data || []).map((m) => m.id); },
    async generate({ prompt, system, messages, model: m, temperature, seed, format, maxTokens, signal }) {
      await noted('this device', m);
      const j = await json(await f(`${base}/chat/completions`, { method: 'POST', headers: head, signal,
        body: JSON.stringify({ model: m, stream: false, messages: chatOf({ system, prompt, messages }), temperature, ...(Number.isInteger(seed) ? { seed } : {}),
          ...(format ? { response_format: typeof format === 'object' ? { type: 'json_schema', json_schema: { name: 'reply', schema: format } } : { type: 'json_object' } } : {}), ...(maxTokens ? { max_tokens: maxTokens } : {}) }) }), 'model server');
      const c = j.choices && j.choices[0];
      const usage = usageOf({ in: j.usage?.prompt_tokens, out: j.usage?.completion_tokens });
      return { text: String(c && c.message && c.message.content || '').trim(), model: m, ...(usage ? { usage } : {}) };
    },
  };
}
