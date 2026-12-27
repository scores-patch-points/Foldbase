// connections.js: how the names a reading found connect, drawn by holodeck's orbit map (vendor/holodeck/holodeck-map.js, never edited: the one map the suite draws names with). The reader's names are the bodies, the sentences two names stand in
// together are the ties, and the cursor is where the reading is now: the name you pick in the panel (or the first name of the sentence you pick) is the one the map pulses on, and it follows you as you pick.
//
// WHAT IS A BODY. A name the reader admitted as a referent stands for every name it bound to it (the longest of them is its label), less the ones you said are "not the same" (mentions.js): that is how your entries reach the picture. A name the reader did
// not admit is a body of its own. A tie is the count of sentences two bodies stand in together; a name and a name inside it (RMS and RMS Titanic) are not tied by that, since one holds the other. The map folds the names that share no more than chance with
// another into one ring of their own (its own rule, from the ties alone); nothing here sets a threshold.
// TYPED GAP: the reader gives no kind for a name (person, organisation, place), so the map's angle by kind has one sector. The ties are sentences of one reading, not several sources.
// Where the map is not loaded (a page without the vendored files) the button is not shown and nothing else changes.
'use strict';

/** the map's input for the thing being read: { sig, nodes [{ n, c }], edges [{ a, b, c }], docs [{ id, title }], occ Map(name -> [{ doc, id, t }]), sel?, cursor? }. `apart` is mnApart()'s set, `picked` the panel's pick. */
function cnData(pr, apart = new Set(), picked = null) {
  const R = pr.read, label = new Map(), group = new Map();   // surface -> the body it belongs to; body -> its surfaces
  for (const [s, id] of R.admitted) { if (!group.has(id)) group.set(id, []); group.get(id).push(s); }
  const heads = new Map();   // referent id -> its label: the longest name still bound to it, then the first in order
  for (const [id, ss] of group) { const kept = ss.filter((s) => !apart.has(id + '|' + R.key(s))); const pool = kept.length ? kept : ss; heads.set(id, [...pool].sort((a, b) => b.length - a.length || a.localeCompare(b))[0]); }
  for (const s of R.surfaces.map((x) => x.surface)) { const id = R.admitted.get(s); label.set(s, id && !apart.has(id + '|' + R.key(s)) ? heads.get(id) : s); }
  const sents = new Map(), pairs = new Map();   // body -> Set of sentence numbers; 'a\u0001b' -> count
  R.sentences.forEach((x, i) => {
    const here = [...new Set(R.where[i].map((f) => label.get(f)).filter(Boolean))];
    for (const b of here) { if (!sents.has(b)) sents.set(b, new Set()); sents.get(b).add(i); }
    for (let p = 0; p < here.length; p++) for (let q = p + 1; q < here.length; q++) {
      const a = here[p], b = here[q]; if (a.includes(b) || b.includes(a)) continue;   // one holds the other: that is not a tie
      const k = a < b ? a + '\u0001' + b : b + '\u0001' + a; pairs.set(k, (pairs.get(k) || 0) + 1);
    }
  });
  const nodes = [...sents].map(([n, set]) => ({ n, c: set.size })), edges = [...pairs].map(([k, c]) => { const [a, b] = k.split('\u0001'); return { a, b, c }; });
  const occ = new Map(); for (const [n, set] of sents) occ.set(n, [...set].map((i) => ({ doc: pr.id, id: i + 1, t: R.sentences[i].text })));
  const pickedName = picked && picked.k === 'n' ? label.get(picked.v) || picked.v : null, inSentence = picked && picked.k === 's' ? [...new Set((R.where[picked.v] || []).map((f) => label.get(f)).filter(Boolean))][0] : null;
  const cursor = [pickedName, inSentence].find((n) => n && sents.has(n)) || null;
  return { sig: [pr.id, nodes.length, edges.length, [...apart].sort().join(',')].join('|'), nodes, edges, docs: [{ id: pr.id, title: pr.title }], occ, sel: cursor, cursor };
}

/* ---- the layer ---- */
let CN = null;   // { map, layer }
const cnHave = () => typeof window !== 'undefined' && !!window.HolodeckMap && typeof window.HolodeckMap.mountMap === 'function';
const cnEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const cnApart = () => (typeof mnApart === 'function' ? mnApart() : new Set());
/** the panel's button for the map; nothing where the map is not loaded or the reading has fewer than two names */
function cnButtonHtml(read) {
  if (!cnHave() || !read || read.surfaces.length < 2) return '';
  return '<p><button type="button" class="b" onclick="cnOpen()">' + (typeof ic === 'function' ? ic('eye') + ' ' : '') + 'Open the map of names</button></p>';
}
function cnOpen() {
  if (!cnHave() || typeof PR === 'undefined' || !PR) return false;
  if (CN) cnClose();
  const layer = document.createElement('div'); layer.id = 'cn-layer'; layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-label', 'Map of the names in ' + PR.title);
  layer.innerHTML = '<div class="cn-head"><b>' + cnEsc(PR.title) + '</b><small>how its names connect: a tie is sentences two names share</small><button type="button" class="b g" aria-label="Close the map" onclick="cnClose()">' + (typeof ic === 'function' ? ic('x') : 'x') + '</button></div><div class="cn-host"></div>';
  document.body.appendChild(layer); document.body.classList.add('cn-open');
  const map = window.HolodeckMap.mountMap(layer.querySelector('.cn-host'), { legend: true, wheelZoom: true, noun: 'name', sentence: (o) => o.t, onProfile: cnProfile });
  CN = { map, layer }; map.set(cnData(PR, cnApart(), cnPicked())); return true;
}
function cnClose() { if (!CN) return; try { CN.map.destroy(); } catch (e) { /* already gone */ } CN.layer.remove(); CN = null; if (typeof document !== 'undefined' && document.body) document.body.classList.remove('cn-open'); }
/** the map's "Open its profile": pick that name in the panel; over a page view (which has no panel beside it) the map is closed so the panel shows */
function cnProfile(name) { if (typeof prPick === 'function') prPick('n', name); if (typeof PR !== 'undefined' && PR && PR.page) cnClose(); }
/** after what is picked, or what is folded, changes: the map follows (the cursor moves) */
/** the name the card is about, as a pick of a name */
const cnPicked = () => { const n = typeof prPicked === 'function' ? prPicked() : null; return n ? { k: 'n', v: n } : PR.picked; };
function cnSync() { if (CN && typeof PR !== 'undefined' && PR) CN.map.set(cnData(PR, cnApart(), cnPicked())); }
if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && CN) { e.stopPropagation(); cnClose(); } }, true);
