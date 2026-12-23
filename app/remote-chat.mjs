// remote-chat.mjs: chatting with a model that runs on another device of the space, with nothing to set up (infer.mjs carries it, sealed to that device).
// One line above the chat says where answers come from; one switch shares this computer's model with the others.
import { askable, ask, serve, ollama } from './infer.mjs';

export const offers = (space) => [...new Set(askable(space).flatMap((n) => n.models))].sort();
/** which far model answers: the person's choice if it is still offered; otherwise one only where this device cannot answer itself. null: answer here. */
export function chosen(models, saved, localReady) {
  if (saved === 'here') return null;
  if (models.includes(saved)) return saved;
  return localReady ? null : models[0] || null;
}
/** the conversation so far, the question, and the text of what was attached to it: nothing else of the space is sent */
export function messagesFor(history, q, files = []) {
  const past = (history || []).filter((m) => m.text).slice(-12).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
  if (past.length && past[past.length - 1].role === 'user' && past[past.length - 1].content === q) past.pop();   // the question is already in the log
  return [...past, { role: 'user', content: files.length ? `${files.join('\n\n')}\n\n${q}` : q }];
}
export const chatFar = async (space, { model, history, q, files }) => (await ask(space, { model, messages: messagesFor(history, q, files) })).text;

let stop = null;
export const sharing = () => !!stop;
/** share the model running on this computer (Ollama) with the space's devices, while this page is open. Resolves to '' or to why not, in plain words. */
export async function share(space, on, { generate = ollama() } = {}) {
  if (stop) { stop(); stop = null; }
  if (!on) return '';
  try { if (!(await generate.models()).length) return 'Ollama is running but has no model yet. Run: ollama pull gemma2:2b'; }
  catch { return 'No model found on this computer. Start Ollama, and if this page is not on this computer, allow its address with OLLAMA_ORIGINS.'; }
  stop = serve(space, { generate });
  return '';
}
