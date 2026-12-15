// model-tie.mjs: where the small model sits. Only when the marks leave a tie: it is handed the two or three tied links
// (never the page), and it NOMINATES one. It never presses; the person is asked, with its nomination first.
// It is handed through the fold chat's own door (the-fold fold-chat-gary.js, Gary): the facts first, the person's own words as the
// final turn, a schema in `format` and no JSON asked for in prose.
import { home } from './env.mjs';
import os from 'node:os';

const FOLD = home('FOLD_HOME', 'the the-fold checkout');
const { door } = await import(`${FOLD}/fold-chat-gary.js`);
const { serviceUrl } = await import(`${FOLD}/chat/models.mjs`);
const MODEL = 'gemma2:2b';

export async function nominate(goal, tied) {
  const facts = tied.map((l, i) => {
    let where = '';
    try { where = new URL(l.href).pathname; } catch { /* not an address */ }
    return `${i + 1}. A link labelled "${l.text || '(no label)'}" leads to ${where}`;
  }).join('\n');
  const messages = [
    { role: 'system', content: `These links are on the page:\n${facts}\nThe number 0 means none of them is it.` },
    { role: 'user', content: goal },
  ];
  const options = { temperature: 0, num_predict: 12, num_ctx: 2048 };
  const read = door.hand(messages, { model: MODEL, maxTokens: options.num_predict, material: tied.length, question: goal });
  if (read.refused.length) return { nominated: null, refused: read.refused.map((r) => r.rule) };
  const format = { type: 'object', properties: { link: { type: 'integer', enum: [0, ...tied.map((_, i) => i + 1)] } }, required: ['link'] };
  const r = await fetch(`${serviceUrl()}/api/chat`, { method: 'POST', body: JSON.stringify({ model: MODEL, messages: read.messages, format, options, stream: false }) });
  const n = JSON.parse((await r.json()).message.content).link;
  return { nominated: tied[n - 1] ?? null, findings: read.findings.map((f) => f.rule), giver: `model:${MODEL}` };
}
