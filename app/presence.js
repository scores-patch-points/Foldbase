// presence.js: who else has this document open, seen live.
//
// WHAT IT IS. While a device has a document open it tells the devices it is connected to directly (browser to browser, direct.mjs) "I am in this document", every few seconds and once more
// when it leaves. A device that hears this keeps who is in which document for a short while and shows their initials at the top of the document.
//
// WHAT IT IS NOT. Nothing is written: not in the log, not in a file, not on a relay, not kept after the page closes. A device that is not connected directly to this one hears nothing, and says
// nothing about it: an empty strip means "nobody I can hear", not "nobody is there", and Settings says so. A device that turns it off here sends nothing; what it hears is its own business.
// (A space set to Hidden should send nothing either; the app has no Hidden setting to read yet, so that is a typed gap, not a check.)
//
// The core is plain functions of what they are given and tested without a page; the glue below it (the timer, the strip, the setting) reads the page's own names (ENGINE, U) when called.
'use strict';

const PRES_BEAT = 8000;     // typed gap: a hand-set interval, how often a device says it is still here
const PRES_MISSED = 3;      // typed gap: a hand-set count, how many beats may be missed before a device is taken to have left
const PRES_MAX = 128;       // typed gap: a hand-set cap on devices and windows remembered, so a noisy peer cannot grow it
const PRES_ID = /^[\w-]{1,64}$/;   // regex-ok: the shape of a document id

/** the picture of who is where. `clock` is where time comes from, so a test can move it. */
function makePresence(clock = () => Date.now()) {
  const seen = new Map();   // `${peer}.${tab}` -> { peer, doc, name, at, beat }
  let mineDoc = null;
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);   // regex-ok: control characters in a label
  const alive = (x, now) => now <= x.at + PRES_MISSED * x.beat;
  const api = {
    /** a live note arrived ({ peer, tab, note }, as the engine gives it): true if what is shown could have changed. `peer` is the device the connection is with; the note's own words are only its label. */
    heard({ peer, tab, note }) {
      if (typeof peer !== 'string' || !peer || !note || note.k !== 'doc' || typeof note.doc !== 'string' || !PRES_ID.test(note.doc)) return false;
      const key = `${peer}.${String(tab || '').slice(0, 32)}`, now = clock();
      if (note.s === 'out') return seen.delete(key);
      if (note.s !== 'in') return false;
      const beat = Number.isFinite(note.beat) ? Math.min(60000, Math.max(2000, note.beat)) : PRES_BEAT;   // the sender says how often it will speak; no more than a minute is waited for
      const was = seen.get(key), x = { peer, doc: note.doc, name: clean(note.name), at: now, beat };
      seen.set(key, x);
      if (seen.size > PRES_MAX) { for (const [k, v] of [...seen].sort((a, b) => a[1].at - b[1].at)) { if (seen.size <= PRES_MAX) break; seen.delete(k); } }
      return !was || was.doc !== x.doc || was.name !== x.name;
    },
    /** forget whoever has gone quiet: true if anyone was dropped */
    sweep() { const now = clock(); let n = 0; for (const [k, x] of seen) if (!alive(x, now)) { seen.delete(k); n++; } return n > 0; },
    /** the devices in this document now, once each however many windows they have it open in: [{ peer, name }], by name */
    here(doc) {
      const now = clock(), out = new Map();
      for (const x of seen.values()) if (x.doc === doc && alive(x, now) && !out.has(x.peer)) out.set(x.peer, { peer: x.peer, name: x.name });
      return [...out.values()].sort((a, b) => (a.name || a.peer).localeCompare(b.name || b.peer));
    },
    clear() { seen.clear(); mineDoc = null; },
    /** this device's side: say where it is. `send(note)` puts one note on every link. Leaving, hiding the page or turning it off says "out" for the document it was in; being somewhere says "in" (and is the beat). */
    tick({ doc, visible = true, on = true, name = '', send }) {
      const want = on && visible && typeof doc === 'string' && PRES_ID.test(doc) ? doc : null;
      if (mineDoc && mineDoc !== want) send({ k: 'doc', doc: mineDoc, s: 'out' });
      if (want) send({ k: 'doc', doc: want, s: 'in', beat: PRES_BEAT, name: clean(name) });
      mineDoc = want;
    },
    mine: () => mineDoc,
    get size() { return seen.size; },
  };
  return api;
}

/* ---- the glue: the page's own timer, strip and setting ---- */
const PRES = makePresence();
let PRES_BOUND = null, PRES_STOP = null, PRES_TIMER = null;
const presenceOn = () => { try { return localStorage.getItem('eodb-presence') !== 'off'; } catch (e) { return true; } };
function setPresence(on) { try { localStorage.setItem('eodb-presence', on ? 'on' : 'off'); } catch (e) { /* off for this page only: nothing to keep */ } presenceTick(); render(); }
const presenceDoc = () => (typeof U.sel === 'string' && U.sel.startsWith('doc:') ? U.sel.slice(4) : null);
function presenceMyName() { try { const p = ENGINE.profile(); return String(p.username || '').trim(); } catch (e) { return ''; } }
/** what to call a device: the name the space knows it by, else what it called itself, else its short id */
function presenceName(x) {
  try { const p = ENGINE.people().find((q) => q.id === x.peer); if (p && p.username) return p.username; } catch (e) { /* not known */ }
  try { const n = ENGINE.deviceNames()[x.peer]; if (n) return n; } catch (e) { /* not named */ }
  return x.name || x.peer;
}
/** bind to the engine now in use (it changes when the person switches or saves a space), say where this device is, and keep the beat */
function presenceTick() {
  if (typeof ENGINE === 'undefined' || !ENGINE || !ENGINE.live) return;
  if (PRES_BOUND !== ENGINE) {
    if (PRES_STOP) PRES_STOP(); PRES.clear(); PRES_BOUND = ENGINE;
    PRES_STOP = ENGINE.live.on((m) => { if (PRES.heard(m)) paintPresence(); });
  }
  PRES.tick({ doc: presenceDoc(), visible: !document.hidden, on: presenceOn(), name: presenceMyName(), send: (n) => { try { ENGINE.live.send(n); } catch (e) { /* a note that cannot go is not retried */ } } });
  if (PRES.sweep()) paintPresence();
  if (!PRES_TIMER) { PRES_TIMER = setInterval(presenceTick, PRES_BEAT); document.addEventListener('visibilitychange', presenceTick); addEventListener('pagehide', () => { PRES.tick({ doc: null, send: (n) => { try { ENGINE.live.send(n); } catch (e) { /* leaving */ } } }); }); }
}
/** initials of everyone connected who is in this document; empty (and nothing shown) when no one is */
function presenceHtml(doc) {
  const L = PRES.here(doc); if (!L.length) return '';
  const names = L.map((x) => presenceName(x)), title = names.join(', ') + (L.length === 1 ? ' is' : ' are') + ' in this document now';
  return '<span class="presl" role="img" aria-label="' + esc(title) + '" title="' + esc(title) + '">' + L.slice(0, 4).map((x, i) => '<i class="presi" aria-hidden="true">' + (names[i] === x.peer ? ic('user') : esc(String(names[i]).trim().charAt(0).toUpperCase() || '?')) + '</i>').join('') + (L.length > 4 ? '<i class="presi more" aria-hidden="true">+' + (L.length - 4) + '</i>' : '') + '</span>';
}
/** repaint only the strip, so someone arriving does not redraw (and disturb) a document being written */
function paintPresence() { const el = document.getElementById('pres'); if (!el) return; const d = presenceDoc(); el.innerHTML = d ? presenceHtml(d) : ''; }
