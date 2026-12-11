// panini.js: the page's side of Panini's reader (panini-bridge.mjs, on this computer). When it is set up, a page you are reading is also read by Panini's canonical reader, and a click on a sentence shows what
// it says: the clauses, as who did what to whom, whether it was denied, and each word's role (Panini's own labels, with a plain word beside each). When it is not set up the page says so by name and reads as before,
// with the names the page reader finds; nothing is guessed in its place.
//
// The text goes to this computer only (the bridge answers behind the server's key, on the same address as the page), and what comes back is kept there by the hash of the text, so asking again costs nothing.
// The language is declared, not found: English, the language of the articles and notes this reads, and the panel says so.
//
// Aligning Panini's sentences with the page's (they are cut by different readers) is by offset: a sentence of the page belongs to the last sentence Panini started at or before it. The rest is plain functions of what
// they are given, tested without a page.
'use strict';

const PN_LANGUAGE = 'eng';   // declared: the reader is told this is English, not told by anything that found it
/** Panini's own labels for the roles a word has in what is said (kāraka), with a plain word beside each. A label with no word here is shown as it is. */
const PN_GLOSS = { 'kartṛ': 'doer', 'karman': 'done-to', 'kriyā': 'the action', 'karaṇa': 'by what means', 'sampradāna': 'to whom', 'apādāna': 'from where', 'adhikaraṇa': 'where or when', 'viśeṣaṇa': 'describes', 'samāsa': 'part of a name', 'sahāyaka': 'helper verb', 'kriyāviśeṣaṇa': 'describes the action' };

/** which of Panini's sentences each of the page's sentences is in: by offset. Returns an array, one index (or -1) for each of the page's sentences. */
function pnAlign(pageSentences, paniniSentences) {
  const starts = (paniniSentences || []).map((s) => s.offset);
  return (pageSentences || []).map((s) => { let at = -1; for (let i = 0; i < starts.length; i++) if (starts[i] <= s.offset) at = i; else break; return at; });
}
const pnEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
/** what Panini read of one sentence, as HTML for the panel: the clauses and the roles of the words, and its gaps for that sentence */
function pnSentenceHtml(pr, i) {
  if (!pr || !pr.panini || !pr.pnMap) return '';
  const k = pr.pnMap[i], s = k >= 0 ? pr.panini.sentences[k] : null; if (!s) return '<h4>Panini</h4><p class="note">Panini has no reading of this sentence.</p>';
  const roles = new Map((s.roles || []).map((r) => [r.id, r.panini])), clauses = (s.clause || []).map((c) =>
    '<div class="pn-c"><b>' + pnEsc(c.subject || '(no subject)') + '</b> → <b>' + pnEsc(c.predicate) + '</b>' + (c.object ? ' → <b>' + pnEsc(c.object) + '</b>' : '') + (c.polarity === '-' ? ' <span class="chip c-w">denied</span>' : '') + '<div class="note">' + pnEsc(c.relation) + (c.marker ? ', after “' + pnEsc(c.marker) + '”' : '') + '</div></div>').join('');
  const words = (s.word || []).filter((w) => w.upos !== 'PUNCT').slice(0, 40).map((w) => { const r = roles.get(w.id); return '<span class="pn-w"><b>' + pnEsc(w.form) + '</b><small>' + pnEsc(r ? r + (PN_GLOSS[r] ? ' · ' + PN_GLOSS[r] : '') : w.deprel) + '</small></span>'; }).join('');
  const gaps = [...new Set([...(s.gaps || []).map((g) => g.gap), ...(pr.panini.gaps || []).map((g) => g.gap)])];
  return '<h4>Who did what to whom (Panini)</h4>' + (clauses || '<p class="note">No clause was found.</p>') + '<h4>Roles of the words</h4><div class="pn-ws">' + words + '</div>' + (gaps.length ? '<h4>What Panini says it cannot do here</h4>' + gaps.map((g) => '<p class="note">' + pnEsc(String(g).split('_').join(' ')) + '</p>').join('') : '');
}
/** one line for the top of the panel: where Panini's reading stands for this page */
function pnStatusHtml(pr) {
  const s = pr && pr.pn; if (!s) return '';
  if (s.state === 'off') return '<p class="note">Clauses, who did what to whom, need Panini’s reader on this computer. It is not set up: ' + pnEsc((s.missing || []).map((m) => m.name + ' (' + m.why + ')').join(', ') || s.why || 'no reader here') + '.</p>';
  if (s.state === 'asking') return '<p class="note" role="status">Reading with Panini…</p>';
  if (s.state === 'failed') return '<p class="note" role="status">Panini could not read this: ' + pnEsc(s.error) + '</p>';
  return '<p class="note">Read by Panini as English' + (s.from === 'reader' ? '' : ', kept on this computer') + '. Click a sentence for who did what to whom.</p>';
}

/* ---- the page's calls to the bridge ---- */
async function paniniState(f = (...a) => fetch(...a)) {
  try { const r = await f('./panini/state', { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) return { configured: false, why: r.status === 401 ? 'open /pair/bridge on this server once in this browser' : 'the server answered ' + r.status }; return await r.json(); }
  catch (e) { return { configured: false, why: 'this page is not served by a Foldbase server that has the bridge' }; }
}
async function paniniRead(text, language = PN_LANGUAGE, f = (...a) => fetch(...a)) {
  const r = await f('./panini/read', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, language }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'the server answered ' + r.status), { status: r.status });
  return j;
}
/** start Panini's reading of the page being read; the panel is drawn again when it arrives. `pr` is the page-read state (pageread.js). */
async function prPaniniStart(pr, text) {
  pr.pn = { state: 'asking' }; const st = await paniniState();
  if (!st.configured) { pr.pn = { state: 'off', missing: st.missing || [], why: st.why }; if (typeof prRepaint === 'function') prRepaint(); return; }
  if (typeof prRepaint === 'function') prRepaint();
  try { const r = await paniniRead(String(text)); pr.panini = r.layers; pr.pnMap = pnAlign(pr.read.sentences, r.layers.sentences); pr.pn = { state: 'done', from: r.from }; }
  catch (e) { pr.pn = { state: 'failed', error: String((e && e.message) || e) }; }
  if (typeof prRepaint === 'function') prRepaint();
}
