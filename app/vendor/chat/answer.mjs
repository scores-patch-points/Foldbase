// answer.mjs: say what the passages say, and cite where. With a model, the passages are the only context it is given and its words stream in;
// without one the reply is composed from the passages themselves. Either way a reply that is only a title is never an answer: a title says which
// note it is, and the note's words are what it holds.
import { retrieve } from './ground.mjs';

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const cite = (p) => '[' + p.addr + ']';

/** the reply composed from the best passages alone */
export function compose(q, hits) {
  if (!hits.length) return { answer: 'Nothing in this space bears on that.', cites: [], steps: ['searched notes, documents, tables, files and mail: no passage'] };
  const top = hits[0], steps = [];
  let text;
  if (top.kind === 'table') {
    text = (top.head ? top.title + ' (' + top.head + ')\n' : top.title + '\n') + top.paras.slice(0, 8).map((x) => '• ' + x).join('\n');
    steps.push('read table ' + top.title);
  } else if (top.titleHits > 0 && top.bodyHits < top.titleHits && top.paras.length) {
    // the question is the note's name: the note's own words are the answer
    text = clip(top.paras.slice(0, 3).join('\n'), 600);
    steps.push('the title "' + top.title + '" names the question; answered with what the ' + top.kind + ' says');
  } else {
    const keep = top.paras.map((x, i) => ({ x, i })).filter((r) => r.i === top.best);
    text = clip(keep.map((r) => r.x).join('\n'), 600);
    steps.push('best paragraph of ' + top.kind + ' "' + top.title + '"');
  }
  if (!text.trim()) return { answer: 'The ' + top.kind + ' "' + top.title + '" is empty.', cites: [top.addr], steps };
  const more = hits.slice(1, 3).filter((h) => h.score >= Math.max(1, top.score - 1));
  const answer = text + ' ' + cite(top) + (more.length ? '\n\nAlso: ' + more.map((h) => '"' + h.title + '" ' + cite(h)).join(', ') : '');
  return { answer, cites: [top.addr, ...more.map((h) => h.addr)], steps };
}

/** the prompt a model is given: the passages, nothing else of the space */
export function promptFor(q, hits, history = []) {
  const ctx = hits.map((h) => cite(h) + ' ' + h.kind + ' "' + h.title + '"\n' + h.paras.slice(Math.max(0, (h.best || 0) - 1), Math.max(0, (h.best || 0) - 1) + 4).join('\n')).join('\n\n');
  const hist = history.filter((m) => m.text && !m.pending).slice(-8).map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + m.text).join('\n');
  return { system: 'Answer only from the passages given. Quote the passage\'s words, cite its address in square brackets, and say plainly when they do not say.', user: (hist ? 'Conversation:\n' + hist + '\n\n' : '') + 'Passages:\n' + (ctx || '(none)') + '\n\nQuestion: ' + q };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * ask({q, view, history, model, onToken, signal}): resolves to {answer, cites, steps, checks, source}.
 * model: async (prompt, onToken) => string, optional. It fails soft: any error leaves the composed reply.
 * onToken(chunk) is called as the reply grows; the page can show it at once. The loop yields between chunks so a long reply never blocks the page.
 */
export async function ask({ q, view, history = [], model = null, onToken = () => {}, signal = null, index = null }) {
  const hits = retrieve(q, view, { index });
  const c = compose(q, hits);
  let answer = c.answer, source = 'fold';
  if (model && hits.length) {
    try {
      let got = '';
      const r = await model(promptFor(q, hits, history), (t) => { got += t; onToken(t); });
      const text = String(r || got).trim();
      if (text) { answer = text; source = 'model'; if (!got) onToken(text); return finish(answer, c, hits, source); }
    } catch (e) { /* the composed reply stands */ }
  }
  const words = answer.split(/(\s+)/);   // regex-ok: whitespace split for streaming chunks
  for (let i = 0; i < words.length; i += 6) { if (signal && signal.aborted) break; onToken(words.slice(i, i + 6).join('')); await tick(); }
  return finish(answer, c, hits, source);
}
function finish(answer, c, hits, source) {
  const addrs = new Set(hits.map((h) => h.addr));
  const cites = [...new Set([...(answer.match(/\[((?:doc|tb|file|mail|cal|ct):[\w.-]+)\]/g) || []).map((x) => x.slice(1, -1)), ...c.cites])].filter((a) => addrs.has(a));   // regex-ok: address format
  const checks = hits.length ? [{ s: c.steps[0] + (cites.length ? ' → cites ' + cites.join(', ') : ''), standing: cites.length ? 'supported' : 'partial' }] : [];
  return { answer, cites, steps: c.steps, checks, source, facts: hits.map((h) => h.kind + ' "' + h.title + '"') };
}
