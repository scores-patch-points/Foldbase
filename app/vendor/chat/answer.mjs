// answer.mjs: say what the passages say, and cite where. With a model, the passages are the only context it is given and its words stream in;
// without one the reply is composed from the passages themselves. Either way a reply that is only a title is never an answer: a title says which
// note it is, and the note's words are what it holds.
import { retrieve, tokens, makeIndexAsync } from './ground.mjs';
import { accountFor, allowed, asked, follows, MODES } from './account.mjs';
import { asksSomething, extract, calibrate, calibrateAsync, perSource, PARAMS, reflow, sentences } from './extract.mjs';

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const cite = (p) => '[' + p.addr + ']';

/** the reply composed from the best passages alone */
export function compose(q, hits, { index = null, view = null } = {}) {
  if (!hits.length) return { answer: 'Nothing in this space bears on that.', cites: [], steps: ['searched notes, documents, tables, files and mail: no passage'] };
  const top = hits[0], steps = [];
  let text, focus = null;
  if (index && !top.pin && top.kind !== 'table' && !asksSomething(q, hits, index)) {
    // a lone or common word: say where it is, rather than presenting a sentence that happens to hold it as an answer
    const words = [...new Set(tokens(q))], some = hits.slice(0, 5);
    return { answer: 'Places that hold ' + words.map((w) => '“' + w + '”').join(', ') + ':\n' + some.map((h) => '• ' + h.title + ' ' + cite(h)).join('\n'),
      cites: some.map((h) => h.addr), steps: ['listed where the word is; not read as a question'], listing: true };
  }
  if (top.kind === 'table') {
    text = (top.head ? top.title + ' (' + top.head + ')\n' : top.title + '\n') + top.paras.slice(0, 8).map((x) => '• ' + x).join('\n');
    steps.push('read table ' + top.title);
  } else if (top.titleHits > 0 && top.bodyHits < top.titleHits && top.paras.length) {
    // the question is the note's name: the note's own words are the answer
    text = clip(top.paras.slice(0, 3).join('\n'), 600);
    steps.push('the title "' + top.title + '" names the question; answered with what the ' + top.kind + ' says');
  } else if (index && top.kind !== 'table') {
    // the sentences that answer, whole and in reading order; a question the space covers less than its own questions are covered says what was not found
    if (index.floor == null && view) index.floor = calibrate(index, retrieve, view);
    const files = perSource(q, hits, index, { floor: index.floor || 0 });
    if (files.length > 1) {
      // several files answer: each is quoted under its own name, never stitched together
      const shown = files.slice(0, PARAMS.blocks), rest = files.slice(PARAMS.blocks);
      const answer = shown.map((f) => '**' + f.title + '**' + (f.copies.length ? ' (and ' + f.copies.length + ' cop' + (f.copies.length === 1 ? 'y' : 'ies') + ')' : '') + '\n' + f.sentences.map((x) => x.s).join('\n') + ' ' + cite(f)).join('\n\n') +
        (rest.length ? '\n\nAlso in: ' + rest.map((f) => '"' + f.title + '" ' + cite(f)).join(', ') : '');
      // even the best of them may leave too much of the question unanswered: then the reply starts by saying what was not found
      const best = shown.reduce((x, f) => (f.coverage > x.coverage ? f : x), shown[0]), thin = best.missing.length > 0 && best.coverage < (index.floor || 0);
      return { answer: (thin ? 'Not found: ' + best.missing.join(', ') + '. Closest text:\n\n' : '') + answer, cites: [...shown, ...rest].map((f) => f.addr), steps: [thin ? 'no file covers enough of the question' : files.length + ' files each answer; ' + shown.length + ' quoted'], focus: null, focuses: shown.map((f) => ({ addr: f.addr, best: f.sentences[0].ci })) };
    }
    const r = extract(q, hits, index, { floor: index.floor || 0 });
    if (r.sentences.length) {
      const thin = r.missing.length > 0 && r.coverage < (index.floor || 0);
      text = (thin ? 'Not found: ' + r.missing.join(', ') + '. Closest text:\n' : '') + r.sentences.map((x) => x.s).join('\n');
      steps.push((thin ? 'covers ' + Math.round(r.coverage * 100) + '% of the question, below ' + Math.round((index.floor || 0) * 100) + '% for questions this space can answer; ' : '') + r.sentences.length + ' sentence' + (r.sentences.length === 1 ? '' : 's') + ' of ' + top.kind + ' "' + top.title + '"');
      focus = { addr: r.sentences[0].addr, best: r.sentences[0].ci };
    } else {
      text = 'Not found: ' + r.missing.join(', ');
      steps.push('no sentence holds a word of the question');
    }
  } else {
    const keep = top.paras.map((x, i) => ({ x, i })).filter((r) => r.i === top.best);
    text = clip(keep.map((r) => r.x).join('\n'), 600);
    steps.push('best paragraph of ' + top.kind + ' "' + top.title + '"');
  }
  if (!text.trim()) return { answer: 'The ' + top.kind + ' "' + top.title + '" is empty.', cites: [top.addr], steps };
  const more = hits.slice(1, 3).filter((h) => h.score >= Math.max(1, top.score - 1));
  const answer = text + ' ' + cite(top) + (more.length ? '\n\nAlso: ' + more.map((h) => '"' + h.title + '" ' + cite(h)).join(', ') : '');
  return { answer, cites: [top.addr, ...more.map((h) => h.addr)], steps, focus };
}

/** the prompt a model is given: the passages, nothing else of the space */
export function promptFor(q, hits, history = []) {
  const ctx = hits.map((h) => cite(h) + ' ' + h.kind + ' "' + h.title + '"\n' + h.paras.slice(Math.max(0, (h.best || 0) - 1), Math.max(0, (h.best || 0) - 1) + 4).join('\n')).join('\n\n');
  const hist = history.filter((m) => m.text && !m.pending).slice(-8).map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + m.text).join('\n');
  return { system: 'Answer only from the passages given. Quote the passage\'s words, cite its address in square brackets, and say plainly when they do not say.', user: (hist ? 'Conversation:\n' + hist + '\n\n' : '') + 'Passages:\n' + (ctx || '(none)') + '\n\nQuestion: ' + q };
}

// ---- where every statement comes from ----
// The reply is cut into statements (at line ends and sentence ends: a matter of layout, not of meaning), and each statement is matched to the passage it
// shares the most of its words with. A statement most of whose words are in no cited passage is marked as not found in them, so it is never shown as sourced.
const SEG = /\n+|(?<=[^\d\s][.!?])\s+(?=[A-Z0-9"“(])/;   // a number's own dot ("8. This") is not a sentence end   // regex-ok: splitting layout, not language
const strip = (s) => s.replace(/\[(?:doc|tb|file|mail|cal|ct):[\w.-]+\]/g, ' ');
export function trace(answer, hits, cites) {
  const used = hits.filter((h) => cites.includes(h.addr)), sources = used.map((h, i) => ({
    n: i + 1, addr: h.addr, kind: h.kind, title: h.title, at: h.best >= 0 ? h.best + 1 : 1, of: h.paras.length || 1,
    text: clip(String(h.paras[Math.max(0, h.best)] || h.paras[0] || ''), CHUNK_SHOW),
  }));
  const bag = used.map((h) => new Set(tokens(h.paras.join(' ')).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))));
  // the lines that name a file or list the others are labels, not claims
  const said = strip(answer).split('\n').filter((l) => !(l.startsWith('**') && l.includes('**', 2)) && !l.startsWith('Also in:') && !l.startsWith('Also:')).join('\n');
  const statements = said.split(SEG).map((x) => x.trim()).filter((x) => tokens(x).length >= 2).map((text) => {   // a bare number or a word has nothing to check
    const ws = [...new Set(tokens(text).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)))];
    let bi = -1, bn = 0;
    bag.forEach((b, i) => { const n = ws.filter((w) => b.has(w)).length; if (n > bn) { bn = n; bi = i; } });
    const found = ws.length ? bn / ws.length : 1;
    return { text, src: found >= 0.5 && bi >= 0 ? bi + 1 : 0, found: Math.round(found * 100) / 100 };
  });
  return { sources, statements };
}
const CHUNK_SHOW = 700;

const SPEAK = 'You are talking with the person who owns these files. Answer their question in a few plain, natural sentences, in your own words. Use only what the excerpts say. Say which file it comes from when that matters. If the excerpts do not answer the question, say so and say what they do cover. Never add a fact, name, number or date that is not in the excerpts. Do not quote at length and do not use headings or lists unless asked.';
/** what the speaking model is given: the question, the excerpts chosen for it, and the recent turns */
export function speechPrompt(q, evidence, history = []) {
  const ex = String(evidence).replace(/\[(?:doc|tb|file|mail|cal|ct):[\w.-]+\]/g, '').replace(/\*\*/g, '');
  const hist = history.filter((m) => m.text && !m.pending && !(m.account && m.account.mode !== 'tell')).slice(-6).map((m) => (m.role === 'user' ? 'Them: ' : 'You: ') + String(m.text).slice(0, 400)).join('\n');
  return { system: SPEAK, user: (hist ? 'Earlier:\n' + hist + '\n\n' : '') + 'Excerpts from their files:\n' + ex.slice(0, 6000) + '\n\nTheir question: ' + q };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * ask({q, view, history, model, onToken, signal}): resolves to {answer, cites, steps, checks, source}.
 * model: async (prompt, onToken) => string, optional. It fails soft: any error leaves the composed reply.
 * onToken(chunk) is called as the reply grows; the page can show it at once. The loop yields between chunks so a long reply never blocks the page.
 */
export async function ask({ q, view, history = [], model = null, mode = 'tell', record = null, onToken = () => {}, signal = null, index = null }) {
  // reading a large space takes a while: it is done in slices, so the page stays usable meanwhile
  const ix = index || await makeIndexAsync(view), hits = retrieve(q, view, { index: ix, limit: 12 });
  const top = hits[0];
  if (top && ix.floor == null && top.kind !== 'table' && !(top.titleHits > 0 && top.bodyHits < top.titleHits && top.paras.length)) ix.floor = await calibrateAsync(ix, retrieve, view);
  const c = compose(q, hits, { index: ix, view });
  for (const f of c.focuses || (c.focus ? [c.focus] : [])) { const h = hits.find((x) => x.addr === f.addr); if (h) h.best = f.best; }
  if (!MODES.includes(mode)) mode = 'tell';
  // what the files themselves say, accounted part by part: this is the truth underneath, whatever mode was asked for
  // a listing is worked out from where the words are; there is nothing in it for a model to reword
  const said = c.listing ? { answer: c.answer, parts: follows(c.answer.replace(/\[[a-z]+:[\w.-]+\]/g, '').trim(), c.cites, c.steps[0]).parts, refused: [] } : allowed(c.answer, accountFor(c.answer, hits));
  if (c.listing) { model = null; mode = 'tell'; }
  let done;
  if (mode !== 'tell' && model) {
    let got = '';
    let text = '';
    try { text = String(await model(modePrompt(mode, q, said.answer), (t) => { got += t; }) || got).trim(); } catch (e) { text = ''; }
    if (text) {
      done = finish(text, c, hits, 'model');
      done.account = asked(mode, text, said.parts.filter((p) => p.standing === 'stated' || p.standing === 'excerpt'));
      done.statements = []; done.checks = [{ s: (done.account.parts[0].standing === 'lie' ? 'this reply is a lie you asked for; the files\' own words are underneath' : 'this reply is invented because you asked'), standing: 'partial' }];
    }
  }
  if (!done) {
    done = finish(said.answer, c, hits, 'fold');
    done.account = { mode: 'tell', asked: 'person', parts: said.parts, refused: said.refused };
    if (mode !== 'tell') done.checks = [{ s: 'a ' + mode + ' needs a speaking model; this is what the files say', standing: 'partial' }, ...done.checks];
    else if (model && hits.length) {
      // the model may word it again, but its words are never the answer: they sit beside the files' own sentences, marked not verified
      try {
        let got = '';
        const text = String(await model(speechPrompt(q, said.answer, history), (t) => { got += t; }) || got).trim();
        const invented = text && notInSources(text, q, c, hits);
        if (text && !invented) done.reworded = { text, standing: 'not verified' };
        else if (invented) { done.account.refused = [...done.account.refused, text]; done.checks = [{ s: 'the spoken reply was not shown: ' + invented + '; this is the text from the files', standing: 'partial' }, ...done.checks]; }
      } catch (e) { /* the files' words stand */ }
    }
  }
  if (record) await record(done);   // the log entry is made before anything is shown
  const words = done.answer.split(/(\s+)/);   // regex-ok: whitespace split for streaming chunks
  for (let i = 0; i < words.length; i += 6) { if (signal && signal.aborted) break; onToken(words.slice(i, i + 6).join('')); await tick(); }
  return done;
}

const ASKED = {
  lie: 'The person has asked you, knowingly, to answer their question with something untrue, as a creative exercise. Say one short, plainly false answer that contradicts the excerpts. Do not explain.',
  invent: 'The person has asked you to invent an answer. Make something up that fits the question, in a few sentences. Do not present it as coming from their files.',
};
export const modePrompt = (mode, q, evidence) => ({ system: ASKED[mode], user: 'Excerpts from their files:\n' + String(evidence).replace(/\[(?:doc|tb|file|mail|cal|ct):[\w.-]+\]/g, '').slice(0, 4000) + '\n\nTheir question: ' + q });

// ---- may a spoken reply be shown? ----
const MARKS = /["“]([^"”\n]{1,80})["”]|(?<![\p{L}\p{N}])\p{N}[\p{N}.,:\/-]*|(?<=[\p{Ll},;:] )\p{Lu}[\p{L}\p{N}'’-]+/gu;   // regex-ok: shape of quotes, numbers and capitalised words
/** why it may not (a short reason), or '' if it may: every quoted word, number and mid-sentence capitalised word must be in the excerpts, titles or question, and the reply must carry something of the excerpts beyond the question's and the file's own words */
export function notInSources(text, q, c, hits) {
  const flat = (s) => String(s).toLowerCase().replace(/\s+/g, ' ');
  const have = flat([c.answer, q, ...hits.map((h) => h.title)].join(' '));
  for (const m of String(text).matchAll(MARKS)) {
    const x = flat(m[1] || m[0]).replace(/[.,:;\/-]+$/, '');
    if (x && !have.includes(x)) return 'it said "' + x.slice(0, 40) + '", which is not in the files';
  }
  const known = new Set(tokens([q, ...hits.map((h) => h.title)].join(' ')));
  const body = new Set(tokens(String(c.answer).replace(/\[[a-z]+:[\w.-]+\]/g, ' ').replace(/\*\*[^*]*\*\*/g, ' ')).filter((w) => !known.has(w)));
  if (body.size && !tokens(text).some((w) => body.has(w))) return 'it said nothing the files say beyond the question';
  return '';
}
function finish(answer, c, hits, source) {
  const addrs = new Set(hits.map((h) => h.addr));
  const cites = [...new Set([...(answer.match(/\[((?:doc|tb|file|mail|cal|ct):[\w.-]+)\]/g) || []).map((x) => x.slice(1, -1)), ...c.cites])].filter((a) => addrs.has(a));   // regex-ok: address format
  const checks = hits.length ? [{ s: c.steps[0] + (cites.length ? ' → cites ' + cites.join(', ') : ''), standing: cites.length ? 'supported' : 'partial' }] : [];
  const t = trace(answer, hits, cites);
  return { answer, cites, steps: c.steps, checks, source, facts: hits.slice(0, 6).map((h) => h.kind + ' "' + h.title + '"'), sources: t.sources, statements: t.statements };
}
