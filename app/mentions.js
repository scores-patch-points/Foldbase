// mentions.js: where each name stands in the thing it was read from, who folded it into whom, and a map of the names that share sentences.
//
// WHERE. Every mention of a name carries the id of the thing it came from and its span in that thing's text: { source, sentence, start, end, surface, referent, inside }, and an address written source:start-end. The panel shows the address,
// so a statement can be found again in the text it was read from; the marks drawn on the screen (marks.js) are placed from the same spans. The reader's sentence offsets are not trusted as they come (they can stand a character early after white
// space), so each sentence is found again in the text by a plain search for the string the reader gave, from where the one before ended. A sentence it cannot find has no span, and its names have none: that is said, not guessed.
//
// WHO FOLDED. The reader binds several names to one referent and says why (its basis and tier). A person can say "not the same" for a name it folded in. That is a saying in the space's own stream (kinds.mjs, op `same=`, kind same_referent, cell CON·Figure,
// the one kind in one cell the way janus writes it, with a polarity): { key, a: the referent the reader gave, b: 'name:' and the name's normal form, polarity: 'deny' (not the same) or 'affirm' (the same: what putting it back says), surface, source, why }.
// Nothing is erased. Putting it back is the same writer saying it again at the same address with the other polarity; the log keeps both, and what the panel shows is the fold at the end: the latest saying of each writer.
// WHO SAID IT is the entry's own writer, read from the entry and never from a field of its body (a body can name anyone: that is how a colleague's entry would pass for yours in a reader that trusts it). A person's own view counts this
// device's sayings; another writer's sayings are shown as theirs ("another device said not the same") and do not change the picture. A retract of a saying takes it out (history.mjs deadSet); that is a removal, and the saying the other way is the undo.
// TYPED GAP: the standpoint is this device's writer, the way the app already says "you" (contested edits); the person's other devices are not yet counted as the person (the engine marks a device as yours by its key, members(), and the standpoint
// switch is unbuilt in interaction-design.md). Where the page has no space (opened without one) the sayings are kept for this page only. The suite's own reader of these (penelope's sameFor) takes the author from the body: reported upstream, not copied.
//
// THE MAP of how the names connect is not here: it is holodeck's orbit map, opened from connections.js.

'use strict';


/* ---- where ---- */
/** where each sentence begins in `text` (pageread.js prAlign: a plain search for the string the reader gave); null where it is not found */
const mnAlign = (text, sentences) => prAlign(text, sentences);
/** every mention the reader's names have in the text: [{ source, sentence, start, end, surface, referent, inside }], start and end counted in `text` */
function mnMentions(read, text, source) {
  const starts = mnAlign(text, read.sentences), out = [];
  read.sentences.forEach((s, i) => {
    if (starts[i] === null) return;
    for (const x of prSpans(s.text, read.where[i], read.admitted)) out.push({ source: String(source), sentence: i, start: starts[i] + x.start, end: starts[i] + x.end, surface: x.surface, referent: read.admitted.get(x.surface) || null, inside: x.inside });
  });
  return out;
}
const mnAddr = (m) => m.source + ':' + m.start + '-' + m.end;

/* ---- who said it ---- */
let MN_MEM = [];   // sayings of this page only, where there is no space: written by the writer 'page'
const mnLive = () => typeof ENGINE !== 'undefined' && !!ENGINE && typeof ENGINE.view === 'function' && typeof appendQ === 'function';
/** this observer's writer: the device's own, the way the page says "you" */
const mnSelf = () => (mnLive() ? ENGINE.writer : 'page');
/** every saying in the log, not retracted: [{ id, seq, at, writer, key, a, name, polarity, surface, source, why }]. The writer is the entry's, never the body's; seq is that writer's own running number, which is what orders its sayings. */
function mnEntries() {
  const out = MN_MEM.slice(); if (!mnLive()) return out;
  try {
    const log = ENGINE.view(), dead = typeof H !== 'undefined' && H && typeof H.deadSet === 'function' ? H.deadSet(log) : new Set();
    for (const e of log) {
      const b = e.op === 'same=' && !dead.has(e.id) ? e.body : null;
      if (b && typeof b.key === 'string' && typeof b.a === 'string' && typeof b.b === 'string' && b.b.startsWith('name:') && (b.polarity === 'deny' || b.polarity === 'affirm')) out.push({ id: e.id, seq: e.seq, at: e.ts, writer: e.writer, key: b.key, a: b.a, name: b.b.slice(5), polarity: b.polarity, surface: String(b.surface || ''), source: String(b.source || ''), why: String(b.why || '') });
    }
  } catch (e) { /* the log cannot be read now: only this page's sayings */ }
  return out;
}
const mnPair = (e) => e.a + '|' + e.name;
/** the latest saying of each writer about each pair: Map(writer + ' ' + pair -> saying). A writer's own order is its seq (the engine gives each writer a strictly rising number; its clock is not enough, two entries in one millisecond carry one time and ids that are not in order); the time and then the id break a tie only where there is no seq (sayings of this page only). Sayings of different writers are never compared with each other. */
function mnLatest(entries) { const out = new Map(); for (const e of [...entries].sort((x, y) => (x.seq - y.seq) || (x.at - y.at) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) out.set(e.writer + ' ' + mnPair(e), e); return out; }
/** the names (with their referent) this writer has set apart: a Set of 'referent|name' */
function mnApart(entries = mnEntries(), who = mnSelf()) { const s = new Set(); for (const e of mnLatest(entries).values()) if (e.writer === who && e.polarity === 'deny') s.add(mnPair(e)); return s; }
/** the pairs other writers have set apart (and this one has not said otherwise about): Map('referent|name' -> how many other writers) */
function mnElse(entries = mnEntries(), who = mnSelf()) { const m = new Map(); for (const e of mnLatest(entries).values()) if (e.writer !== who && e.polarity === 'deny') m.set(mnPair(e), (m.get(mnPair(e)) || 0) + 1); return m; }
/** say it: polarity 'deny' ("not the same") or 'affirm' (the same, putting it back) for a name the reader folded into a referent. `read` gives the name's normal form. Resolves { ok, id }; ok is false when nothing was written (the person did not save the space). */
async function mnSay(polarity, { read, surface, referent, source, why = '', at = Date.now() }) {
  const name = read.key(surface), body = { key: referent + '~name:' + name, a: referent, b: 'name:' + name, polarity, surface: String(surface).slice(0, 120), source: String(source), why: String(why).slice(0, 200) };
  if (mnLive()) { const r = await appendQ('same=', body); return r && r.id ? { ok: true, id: r.id } : { ok: false }; }
  const e = { id: 'm' + (MN_MEM.length + 1), seq: MN_MEM.length + 1, at, writer: 'page', key: body.key, a: referent, name, polarity, surface: body.surface, source: body.source, why: body.why }; MN_MEM.push(e); return { ok: true, id: e.id };
}

/* ---- the panel's parts (pageread.js calls these when this file is loaded) ---- */
const mnEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
/** the names folded into a referent, why, and the way to say "not the same"; and the ones set apart, and the way to put them back */
function mnFoldHtml(P, read) {
  if (!P.referent) return '';
  const row = (name, extra) => '<div class="pr-q"><b>' + mnEsc(name) + '</b>' + extra + '</div>';
  const reason = (name) => { const w = read.why && read.why.get(name); return w && w.basis ? ' <small>' + mnEsc(w.basis) + (w.tier ? ' · ' + mnEsc(w.tier) + ' tier' : '') + '</small>' : ''; };
  const btn = (act, name, label) => ' <button class="b g" onclick="mnAct(\'' + act + '\',this.dataset.n)" data-n="' + mnEsc(name) + '">' + label + '</button>';
  const others = typeof mnElse === 'function' ? mnElse() : new Map(), said = (n) => (others.get(P.referent + '|' + read.key(n)) ? ' <small>another device said not the same</small>' : '');
  const folded = P.names.filter((n) => read.key(n) !== read.key(P.surface)).map((n) => row(n, reason(n) + said(n) + btn('split', n, 'Not the same'))).join('');
  const apart = (P.apart || []).map((n) => row(n, ' <small>set apart by you</small>' + said(n) + btn('rejoin', n, 'Put back'))).join('');
  if (!folded && !apart) return '';
  return '<h4>Names the reader folded into this one</h4>' + (folded || '<p class="note">None now.</p>') + (apart ? '<h4>Set apart</h4>' + apart : '') + '<p class="note">Saying "not the same" adds an entry to this Foldbase; it does not erase what the reader did, and putting it back adds another.</p>';
}
/** the buttons' action: write the saying for the page being read and draw the panel again; say so when nothing was written */
async function mnAct(act, name) {
  if (typeof PR === 'undefined' || !PR) return;
  const id = PR.read.admitted.get(name) || (PR.picked && PR.picked.k === 'n' && PR.read.admitted.get(PR.picked.v)); if (!id) return;
  const r = await mnSay(act === 'split' ? 'deny' : 'affirm', { read: PR.read, surface: name, referent: id, source: PR.id, why: act === 'split' ? 'said not the same' : 'put back' });
  if (!r.ok && typeof snack === 'function') snack('Nothing was written: this Foldbase is not saved.');
  if (typeof prRepaint === 'function') prRepaint();
}
