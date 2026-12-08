// reader-client.mjs: Ask through the real reader. The reader is the core chat (Zenodotus native/chat/server.mjs), reached at ./reader/ when serve-reader.mjs
// runs beside this page; it never leaves this device. The notes are told to it as sentences, the question is asked of what it read, and a reply that rests
// on a sentence cites the note that sentence is in. Where the reader has no answer, that is said, and the page may go on to quote.
const END = ['.', '!', '?', '。', '！', '？'];
const closed = (s) => END.some((e) => s.endsWith(e));

const PART = 30000;   // typed gap: the chat refuses a request over 40,000 characters, so a long text is told in parts under that

/** what a space gives the chat to read: each item as one text, cut into parts where it is too long to send at once. A line that asks something is left out of a note. */
export function tellings(view) {
  const out = [];
  for (const d of view.docs || []) {
    const lines = (d.paras || []).map((p) => String(p).trim()).filter((t) => t && !t.endsWith('?') && !t.endsWith('\uff1f')).map((t) => (closed(t) ? t : t + '.'));
    let part = '';
    for (const line of lines) {
      if (part && part.length + line.length > PART) { out.push({ addr: d.addr || 'doc:' + d.id, text: part }); part = ''; }
      part += (part ? '\n' : '') + line.slice(0, PART);
    }
    if (part) out.push({ addr: d.addr || 'doc:' + d.id, text: part });
  }
  return out;
}

export function makeReaderAsk({ fetch: f = (...a) => fetch(...a), base = './reader' } = {}) {
  const post = async (path, body) => { const r = await f(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error('the reader answered ' + r.status); return r.json(); };
  let key = null, told = [], turn = Promise.resolve();
  const available = async () => { try { const r = await f(base + '/api/state', { cache: 'no-store' }); return r.ok && String(r.headers.get('content-type') || '').includes('json'); } catch (e) { return false; } };
  const run = async (q, view, at, voice) => {
    if (key !== at) { key = null; await post('/api/new', {}); told = []; key = at; }   // the space changed: the reader starts over, so nothing deleted stays read
    // only what it has not read yet is told: a question may bring a few more passages, and nothing is read twice
    const have = new Set(told.map((t) => t.addr + '\n' + t.text));
    for (const t of tellings(view)) if (!have.has(t.addr + '\n' + t.text)) {
      await post('/api/chat', { message: t.text, attached: true });   // read as the person's file, by the chat's own reader
      told.push(t);
    }
    const r = await post('/api/chat', { message: q, ...(voice ? { mouth: true } : { mouth: false }) });
    const text = String(r.text || '').trim();   // said as the chat says it
    const said = [...(r.evidence || []).map((e) => e.text), ...(r.cites || []).map((c) => c.quote)].filter(Boolean);
    const cites = [...new Set(said.map((s) => (told.find((t) => t.text.includes(s)) || {}).addr).filter(Boolean))];
    return { answered: !!text && r.handled !== false, text, cites };
  };
  // one at a time: the reader holds one thread
  const ask = (q, view, at, { voice = false } = {}) => { const next = turn.then(() => run(q, view, at, voice)); turn = next.catch(() => { key = null; }); return next; };
  return { available, ask };
}
