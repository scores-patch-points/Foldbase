// mail-summary.mjs: a conversation summed up and its to-dos listed, by a model on THIS device. Nothing is written: the words of sealed mail must not go into
// the space's log, so this never asks another device (infer.mjs would keep every request). It never writes, drafts or suggests a reply.

// typed gaps: bounds someone chose and nobody measured; they limit length, they decide nothing
export const T = { maxChars: 6000, maxTokens: 400, maxTodos: 6 };

export const SYSTEM = 'You read an email conversation for the person who received it. Answer in JSON with two fields. "summary": one or two plain sentences on what the conversation says. ' +
  '"todos": the things the reader is asked to do or needs to do, each a short phrase that starts with a verb. A question the reader has to answer is one of them. ' +
  'An empty list only when nothing is asked of the reader. Never write, draft or suggest a reply.';
export const SHAPE = { type: 'object', properties: { summary: { type: 'string' }, todos: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'todos'] };

/** the conversation as the model reads it: the newest messages that fit, oldest of them first. parts: [{ from, words }] in the order written */
export function conversation(parts, max = T.maxChars) {
  const out = [];
  let used = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const one = `From ${parts[i].from}:\n${String(parts[i].words || '').trim()}`;
    if (used + one.length > max && out.length) break;
    out.unshift(one.slice(0, max));
    used += one.length;
  }
  return out.join('\n\n');
}

/** what the model answered, or null when it did not answer in the shape asked */
export function reading(text) {
  let j;
  try { j = JSON.parse(String(text)); } catch { return null; }
  if (!j || typeof j.summary !== 'string' || !Array.isArray(j.todos)) return null;
  const todos = j.todos.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
  return { summary: j.summary.trim(), todos: [...new Set(todos)].slice(0, T.maxTodos) };
}

/** generate: the local runtime (infer.mjs ollama()). Resolves to { summary, todos } or null. */
export async function sumUp(generate, model, parts) {
  const prompt = conversation(parts);
  if (!prompt) return null;
  const got = await generate.generate({ system: SYSTEM, prompt, model, temperature: 0, format: SHAPE, maxTokens: T.maxTokens });
  return reading(got && got.text);
}
