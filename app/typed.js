/* typed.js: words typed in a note, a list or a new record are written at each pause (TYPED_MS after the last key) and when the page is hidden or closing,
   so nothing has to be closed to be kept. One save per pause, holding only what changed since the last. */
const TYPED_MS = 600;   // typed gap: as long as a document waits (editing.js SAVE_MS)

/** a new note or list, written as it is typed. `append(op, body)` writes one entry and gives it back ({ id }); `uid(prefix)` makes an id; `html(x)` the shown form of a text.
 *  `save(s, final)` writes what changed since the last save and gives the note's id (null while there is nothing to keep).
 *  s: { ws, list, title, text, rows: [{ key, x, done }], color, pinned, labels, vanishMs, asDoc }. The note is made at the first save with words in it.
 *  A title left empty is taken from the first words, and brought up to date when the note is closed or left (`final`). */
function keepWriter({ append: put, uid, html, now = () => Date.now(), id: planned = null }) {   // `id`: the id the note is to have when it is made, so words kept before then name it (typingBack)
  let id = null, title = '', meta = '', kind = 'note', para = null, made = [];   // made: every entry this note has written, so an emptied note can be taken back whole
  const append = async (op, body) => { const e = await put(op, body); if (op !== 'retract' && e && e.id) made.push(e.id); return e; };
  const empty = (s) => !s.title && !s.text && !s.rows.some((r) => r.x) && !s.asDoc;
  const rows = new Map();   // a row's key -> { b, eid, x, done }, as written
  const named = (s) => (s.title || s.text || (s.rows.find((r) => r.x) || {}).x || (s.asDoc ? 'Untitled document' : 'Note')).split('\n')[0].slice(0, 48);
  const metaOf = (s) => JSON.stringify([s.color, !!s.pinned, s.labels, s.vanishMs || 0]);
  const metaBody = (s) => ({ id, color: s.color, pinned: !!s.pinned, labels: s.labels, ...(s.vanishMs ? { vanish: now() + s.vanishMs } : {}) });
  async function write(s, final) {
    if (!id) {
      if (!s.title && !s.text && !s.rows.some((r) => r.x) && !(final && s.asDoc)) return null;
      id = planned || uid('d'); planned = null; title = s.title || named(s); kind = final && s.asDoc ? 'doc' : 'note';
      await append('doc+', { id, ws: s.ws, title, kind });
      meta = metaOf(s);
      if (s.color !== 'none' || s.pinned || s.labels.length || s.vanishMs) await append('doc=', metaBody(s));
      if (!s.list) { para = { b: uid('b'), x: s.text }; await append('blk+', { doc: id, id: para.b, after: null, t: 'p', x: s.text, h: html(s.text) }); }
      else if (!s.rows.some((r) => r.x) && s.rows.length) { const r = s.rows[0], b = uid('b'); const e = await append('blk+', { doc: id, id: b, after: null, t: 'todo', x: '', h: null }); rows.set(r.key, { b, eid: e && e.id, x: '', done: false }); }   // a list with only a title is still a list
    } else if (final && empty(s)) {   // emptied before it was closed or left: nothing is kept, and the words once typed are withdrawn
      for (const eid of made.reverse()) await put('retract', { of: eid });
      id = null; title = ''; meta = ''; kind = 'note'; para = null; made = []; rows.clear();
      return null;
    } else {
      const want = s.title || (final ? named(s) : title);
      if (want !== title) { title = want; await append('doc=', { id, title }); }
      if (metaOf(s) !== meta) { meta = metaOf(s); await append('doc=', { ...metaBody(s), ...(s.vanishMs ? {} : { vanish: null }) }); }
      if (!s.list && para && s.text !== para.x) { para.x = s.text; await append('blk=', { doc: id, id: para.b, x: s.text, h: html(s.text) }); }
    }
    if (s.list) {
      const here = new Set(s.rows.map((r) => r.key));
      for (const [k, w] of [...rows]) if (!here.has(k)) { rows.delete(k); if (w.eid) { made = made.filter((m) => m !== w.eid); await append('retract', { of: w.eid }); } }
      let after = null;
      for (const r of s.rows) {
        const w = rows.get(r.key);
        if (!w) {
          if (!r.x) continue;
          const b = uid('b'), e = await append('blk+', { doc: id, id: b, after, t: 'todo', x: r.x, h: null });
          rows.set(r.key, { b, eid: e && e.id, x: r.x, done: false }); after = b;
          if (r.done) { await append('blk=', { doc: id, id: b, done: true }); rows.get(r.key).done = true; }
          continue;
        }
        if (r.x !== w.x) { w.x = r.x; await append('blk=', { doc: id, id: w.b, x: r.x, h: html(r.x) }); }
        if (!!r.done !== w.done) { w.done = !!r.done; await append('blk=', { doc: id, id: w.b, done: w.done }); }
        after = w.b;
      }
    }
    if (final && s.asDoc && kind !== 'doc') { kind = 'doc'; await append('doc=', { id, kind: 'doc' }); }
    return id;
  }
  let chain = Promise.resolve(null);
  return { save: (s, final) => (chain = chain.catch(() => null).then(() => write(s, final))), get id() { return id; }, get next() { return id || planned; },
    blockOf: (key) => (rows.get(key) || {}).b || null, get para() { return para ? para.b : null; } };
}

/** the page's side. Typing in a field `typed(el)` says is kept, then a pause, saves; so does leaving the page (hidden, pagehide, beforeunload).
 *  `save(el, leaving)`: el is the field last typed in. A change already written (its value unchanged since) is not passed on again, so leaving a field after a save writes nothing more. */
function typedWatch({ doc, win, typed, save, ms = TYPED_MS, later = setTimeout, stop = clearTimeout }) {
  let timer = 0, el = null;
  const now = (leaving) => { stop(timer); timer = 0; const x = el; el = null; return Promise.resolve().then(() => save(x, !!leaving)); };
  doc.addEventListener('input', (e) => { const x = e.target; if (!typed(x)) return; if (x.__kept === undefined) x.__kept = x.defaultValue; el = x; stop(timer); timer = later(() => now(false), ms); }, true);
  doc.addEventListener('change', (e) => { const x = e.target; if (!typed(x)) return; if (x.__kept === x.value) { e.stopImmediatePropagation(); return; } x.__kept = x.value; }, true);
  const leave = () => { now(true).catch(() => {}); };
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) leave(); });
  win.addEventListener('pagehide', leave);
  win.addEventListener('beforeunload', leave);
  return { now };
}
/** a field whose words are not yet written: the value it had when last written (or drawn) differs */
const typedUnkept = (x) => !!x && (x.__kept === undefined ? x.defaultValue : x.__kept) !== x.value;

/** "instantly": every key also overwrites one sealed slot on this device (not the log), so words typed just before a crash are not lost. A slot write waits for
 *  the one before it and only the newest is written, so fast typing is never a queue. `saved(gen)` empties it after a pause's save, unless more was typed since.
 *  put(v): writes v, or empties the slot for null. describe(el): what to keep for the field, or null. */
function typedScratch({ put, describe }) {
  let gen = 0, next, busy = null;
  const pump = async () => { while (next !== undefined) { const v = next; next = undefined; try { await put(v); } catch (e) { /* the save at the pause still keeps it */ } } busy = null; };
  const want = (v) => { next = v; if (!busy) busy = pump(); return busy; };
  return {
    get gen() { return gen; },
    key(el) { gen++; const v = describe(el); return v ? want(v) : busy || Promise.resolve(); },
    saved(g) { return g === gen ? want(null) : busy || Promise.resolve(); },
  };
}
