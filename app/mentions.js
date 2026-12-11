// mentions.js: where each name stands in the thing it was read from, who folded it into whom, and a map of the names that share sentences.
//
// WHERE. Every mention of a name carries the id of the thing it came from and its span in that thing's text: { source, sentence, start, end, surface, referent, inside }, and an address written source:start-end. The panel shows the address,
// so a statement can be found again in the text it was read from; the marks drawn on the screen (marks.js) are placed from the same spans. The reader's sentence offsets are not trusted as they come (they can stand a character early after white
// space), so each sentence is found again in the text by a plain search for the string the reader gave, from where the one before ended. A sentence it cannot find has no span, and its names have none: that is said, not guessed.
//
// WHO FOLDED. The reader binds several names to one referent and says why (its basis and tier). A person can say "not the same" for a name it folded in; that is recorded as a new entry, DEF.split, and putting it back is a new entry, DEF.rejoin, that
// supersedes it. Nothing is erased: the log is append-only, each entry has an id that can be recomputed from what it holds, and what the panel shows is the fold of the log at the end. Each entry says for whom it holds (an observer, today
// always this device); it does not decide for anyone else. TYPED GAP: the log is kept on this device (like the confirmed same-item bindings in wikiprofile.js), not in the space's stream, so another device does not yet see it; it joins the
// stream in the entry shape the suite's identity code uses once that is settled.
//
// THE MAP of how the names connect is not here: it is holodeck's orbit map, opened from connections.js.

'use strict';

const MN_KEY = 'eodb-judgements';
const MN_KEEP = 500;   // typed gap: a hand-set number of entries kept on this device, so the store cannot grow without end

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

/* ---- who folded ---- */
let MN_MEM = [];
function mnEntries() { try { const v = JSON.parse(localStorage.getItem(MN_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return MN_MEM; } }
function mnSave(all) { MN_MEM = all; try { localStorage.setItem(MN_KEY, JSON.stringify(all)); } catch (e) { /* kept for this page only */ } }
/** for whom an entry holds: an observer's frame and its name. Today the one frame is this device. */
function mnWho() { let name = ''; try { name = (typeof netSummary === 'function' && netSummary().deviceName) || ''; } catch (e) { /* no name */ } return { frame: 'device', name: String(name) }; }
const mnSame = (a, b) => !!a && !!b && a.frame === b.frame && a.name === b.name;
/** an entry's id: a short hash of what it holds, so that anyone can recompute it */
function mnId(e) {
  let h = 0x811c9dc5; for (const c of JSON.stringify([e.at, e.kind, e.key, e.referent, e.source, e.for && e.for.frame, e.for && e.for.name, e.supersedes || null])) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'j' + h.toString(36);
}
const mnPair = (e) => e.referent + '|' + e.key;
/** the fold of the log for one observer: pair (referent|name key) -> the entry that stands now. An entry that another names in `supersedes` no longer stands. */
function mnFold(entries, who) {
  const mine = entries.filter((e) => mnSame(e.for, who)), gone = new Set(mine.map((e) => e.supersedes).filter(Boolean)), out = new Map();
  for (const e of mine.filter((x) => !gone.has(x.id)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))) out.set(mnPair(e), e);
  return out;
}
/** the names (normal forms, with their referent) set apart for this observer: a Set of 'referent|key' */
function mnApart(entries = mnEntries(), who = mnWho()) { const s = new Set(); for (const [k, e] of mnFold(entries, who)) if (e.kind === 'DEF.split') s.add(k); return s; }
/** record a person's "not the same" (kind DEF.split) or putting it back (DEF.rejoin) for a name folded into a referent. `read` gives the name's normal form. Returns the entry. */
function mnRecord(kind, { read, surface, referent, source, why = '', at = Date.now(), who = mnWho() }) {
  const all = mnEntries(), key = read.key(surface), cur = mnFold(all, who).get(referent + '|' + key);
  const e = { at, kind, key, surface: String(surface).slice(0, 120), referent, source: String(source), for: who, why: String(why).slice(0, 200), supersedes: cur ? cur.id : null };
  e.id = mnId(e); all.push(e); while (all.length > MN_KEEP) all.shift(); mnSave(all); return e;
}

/* ---- the panel's parts (pageread.js calls these when this file is loaded) ---- */
const mnEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
/** the names folded into a referent, why, and the way to say "not the same"; and the ones set apart, and the way to put them back */
function mnFoldHtml(P, read) {
  if (!P.referent) return '';
  const row = (name, extra) => '<div class="pr-q"><b>' + mnEsc(name) + '</b>' + extra + '</div>';
  const reason = (name) => { const w = read.why && read.why.get(name); return w && w.basis ? ' <small>' + mnEsc(w.basis) + (w.tier ? ' · ' + mnEsc(w.tier) + ' tier' : '') + '</small>' : ''; };
  const btn = (act, name, label) => ' <button class="b g" onclick="mnAct(\'' + act + '\',this.dataset.n)" data-n="' + mnEsc(name) + '">' + label + '</button>';
  const folded = P.names.filter((n) => n !== P.surface).map((n) => row(n, reason(n) + btn('split', n, 'Not the same'))).join('');
  const apart = (P.apart || []).map((n) => row(n, ' <small>set apart by you</small>' + btn('rejoin', n, 'Put back'))).join('');
  if (!folded && !apart) return '';
  return '<h4>Names the reader folded into this one</h4>' + (folded || '<p class="note">None now.</p>') + (apart ? '<h4>Set apart</h4>' + apart : '') + '<p class="note">Saying "not the same" adds an entry on this device; it does not erase what the reader did, and putting it back adds another.</p>';
}
/** the buttons' action: record the entry for the page being read and draw the panel again */
function mnAct(act, name) {
  if (typeof PR === 'undefined' || !PR) return;
  const id = PR.read.admitted.get(name) || (PR.picked && PR.picked.k === 'n' && PR.read.admitted.get(PR.picked.v)); if (!id) return;
  mnRecord(act === 'split' ? 'DEF.split' : 'DEF.rejoin', { read: PR.read, surface: name, referent: id, source: PR.id, why: act === 'split' ? 'said not the same' : 'put back' });
  if (typeof prRepaint === 'function') prRepaint();
}
