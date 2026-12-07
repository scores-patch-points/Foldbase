// reader-client.mjs: Ask through the real reader. The reader is the core chat (Zenodotus native/chat/server.mjs), reached at ./reader/ when serve-reader.mjs
// runs beside this page; it never leaves this device. The notes are told to it as sentences, the question is asked of what it read, and a reply that rests
// on a sentence cites the note that sentence is in. Where the reader has no answer, that is said, and the page may go on to quote.
const END = ['.', '!', '?', '。', '！', '？'];
const closed = (s) => END.some((e) => s.endsWith(e));

/** the sentences a space tells the reader, each with the item it is in. A line that asks something is left out: telling it would be asking it. */
export function tellings(view) {
  const out = [];
  for (const d of view.docs || []) for (const p of d.paras || []) {
    const text = String(p).trim();
    if (!text || text.endsWith('?') || text.endsWith('？')) continue;
    out.push({ addr: 'doc:' + d.id, text: closed(text) ? text : text + '.' });
  }
  return out;
}

export function makeReaderAsk({ fetch: f = (...a) => fetch(...a), base = './reader' } = {}) {
  const post = async (path, body) => { const r = await f(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error('the reader answered ' + r.status); return r.json(); };
  let key = null, told = [], turn = Promise.resolve();
  const available = async () => { try { const r = await f(base + '/api/state', { cache: 'no-store' }); return r.ok && String(r.headers.get('content-type') || '').includes('json'); } catch (e) { return false; } };
  const run = async (q, view, at) => {
    if (key !== at) {   // the space changed: the reader starts over, so nothing deleted stays read
      key = null; await post('/api/new', {}); told = tellings(view);
      for (const t of told) await post('/api/chat', { message: t.text });
      key = at;
    }
    const r = await post('/api/chat', { message: q });
    // the reader's note about its own lookups being held back is not part of what it says about the files
    const cut = String(r.text || '').indexOf(' (Your privacy settings');
    const text = (cut < 0 ? String(r.text || '') : String(r.text).slice(0, cut)).trim();
    const said = [...(r.evidence || []).map((e) => e.text), ...(r.cites || []).map((c) => c.quote)].filter(Boolean);
    const cites = [...new Set(said.map((s) => (told.find((t) => t.text.includes(s) || s.includes(t.text)) || {}).addr).filter(Boolean))];
    return { answered: !!text && r.handled !== false, text, cites };
  };
  // one at a time: the reader holds one thread
  const ask = (q, view, at) => { const next = turn.then(() => run(q, view, at)); turn = next.catch(() => { key = null; }); return next; };
  return { available, ask };
}
