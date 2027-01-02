// remote-chat.mjs: chatting with a model that runs on another device of the space, with nothing to set up (infer.mjs carries it, sealed to that device).
// One line above the chat says where answers come from; one switch shares this computer's model with the others.
// This computer's OpenCode server can be shared the same way (opencodeGenerate / shareOpencode): a device of the space asks over the log, this
// page's OpenCode agent runs the turn where the files are, and the answer is sealed back to the asking device. Nothing is dialed by the asker.
import { askable, ask, isWork, serve, ollama, noted } from './infer.mjs';
import * as Opencode from './opencode.mjs';

export const offers = (space) => [...new Set(askable(space).flatMap((n) => n.models))].filter((m) => !isWork(m)).sort();
/** those offered by a device this person has reason to trust */
export const ownOffers = (space) => [...new Set(askable(space).filter((n) => space.trustsDevice?.(n.card.pub)).flatMap((n) => n.models))].filter((m) => !isWork(m)).sort();
/** which far model answers: the person's choice if it is still offered. Without a choice, one is taken only where this device cannot answer itself, and only from
 *  `own` devices: a question is never sent to someone else's device because it happened to offer a model. null: answer here, or ask the person to choose. */
export function chosen(models, saved, localReady, own = []) {
  if (saved === 'here') return null;
  if (models.includes(saved)) return saved;
  return localReady ? null : own[0] || null;
}
/** the conversation so far, the question, and the text of what was attached to it: nothing else of the space is sent */
export function messagesFor(history, q, files = []) {
  const past = (history || []).filter((m) => m.text).slice(-12).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
  if (past.length && past[past.length - 1].role === 'user' && past[past.length - 1].content === q) past.pop();   // the question is already in the log
  return [...past, { role: 'user', content: files.length ? `${files.join('\n\n')}\n\n${q}` : q }];
}
export const chatFar = async (space, { model, history, q, files, waitMs } = {}) => (await ask(space, { model, messages: messagesFor(history, q, files), ...(waitMs ? { waitMs } : {}) })).text;

let stop = null, turn = 0;   // turn: the latest press of the switch wins over one still starting
export const sharing = () => !!stop;
/** share the model running on this computer (Ollama) with the space's devices, while this page is open. Resolves to '' or to why not, in plain words. */
export async function share(space, on, { generate = ollama() } = {}) {
  const mine = ++turn;
  if (stop) { stop(); stop = null; }
  if (!on) return '';
  try { if (!(await generate.models()).length) return 'Ollama is running but has no model yet. Run: ollama pull gemma2:2b'; }
  catch { return 'No model found on this computer. Start Ollama, and if this page is not on this computer, allow its address with OLLAMA_ORIGINS.'; }
  if (mine !== turn) return '';   // pressed again while this was starting
  stop = serve(space, { generate });
  return '';
}

// ---- OpenCode on this computer, shared with the space -------------------------------------------------------------------------------------------------
/** the name a device of the space is offered under: the OpenCode agent, which runs whichever model its server is set to */
export const OPENCODE = 'opencode';

/** what OpenCode is told: the same conversation the space carried, as one text (OpenCode keeps no history of its own across asks) */
export function opencodeText({ prompt = '', system = '', messages = null } = {}) {
  const say = (m) => `${m.role === 'assistant' ? 'Assistant' : m.role === 'system' ? 'System' : 'User'}: ${m.content}`;
  const body = messages && messages.length ? messages.map(say).join('\n\n') : String(prompt);
  return (system ? `System: ${system}\n\n` : '') + body;
}

/** a `generate` for infer.mjs that runs the OpenCode server this page is set up to reach; one OpenCode session per ask, so one question's tools and files never leak into another's */
export function opencodeGenerate({ cfg = { url: '/oc', bridge: true }, model = OPENCODE, timeoutMs = 300000 } = {}) {
  const config = { ...cfg, url: cfg.url || '/oc', bridge: cfg.bridge ?? /\/oc\/?$/.test(String(cfg.url || '/oc')) };
  return {
    kind: 'opencode', url: config.url, def: model,
    async models() { return [model]; },
    async generate({ prompt, system, messages, model: m, signal } = {}) {
      await noted('this device', m || model);
      const sess = await Opencode.createSession(config, { cwd: config.cwd || '.' });
      const got = await Opencode.chat(config, sess.id, opencodeText({ prompt, system, messages }), { timeoutMs, ...(signal ? { signal } : {}) });
      const text = String(got && got.text || '').trim();
      if (!text) throw new Error('OpenCode gave no text');
      return { text, model: m || model };
    },
  };
}

let ocStop = null, ocTurn = 0;
export const sharingOpencode = () => !!ocStop;
/** share the OpenCode server connected to this computer with the space's devices, while this page is open. Resolves to '' or to why not, in plain words. */
export async function shareOpencode(space, on, cfg = { url: '/oc', bridge: true }) {
  const mine = ++ocTurn;
  if (ocStop) { ocStop(); ocStop = null; }
  if (!on) return '';
  const config = { url: cfg.url || '/oc', bridge: cfg.bridge ?? /\/oc\/?$/.test(String(cfg.url || '/oc')), password: cfg.password || '', username: cfg.username || 'opencode', cwd: cfg.cwd || '.' };
  let there = null;
  try { there = await Opencode.info(config); } catch { there = null; }
  if (!there) return `No OpenCode answered at ${config.url}. It has to be one that Foldbase starts, whose address ends in /oc.`;
  if (mine !== ocTurn) return '';   // pressed again while this was starting
  ocStop = serve(space, { generate: opencodeGenerate({ cfg: config }) });
  return '';
}
