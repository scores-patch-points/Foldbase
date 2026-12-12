// scope-ui.js: what a new device keeps — whole space by default, chosen database sets on purpose.
// The page keeps no crypto here: ENGINE.share/mirrorLink enforce the scope, this file only asks and shows.
// Shown as names from this device's databases; stored as prefixes on the link.
'use strict';

function wsTableCount(id) { try { return (D.tb || []).filter(function (t) { return t.ws === id; }).length; } catch (e) { return 0; } }

/* the picker: whole space (checked), or chosen databases with their table counts. Remembers the last choice. */
function scopePickerHtml() {
  if (typeof ENGINE === 'undefined' || !ENGINE || ENGINE.mirror) return '';
  var ws = []; try { ws = D.ws || []; } catch (e) {}
  if (!ws.length) return '';
  var mode = (U.codeScope && U.codeScope.mode) || 'all', dbs = (U.codeScope && U.codeScope.dbs) || [];
  var boxes = ws.map(function (w) {
    var n = wsTableCount(w.id);
    return '<label class="mrow"><input type="checkbox" data-scopedb="' + esc(w.id) + '"' + (dbs.indexOf(w.id) >= 0 ? ' checked' : '') + '><span><b>' + esc(w.name || w.id) + '</b><div class="note">' + n + ' ' + (n === 1 ? 'table' : 'tables') + '</div></span></label>';
  }).join('');
  return '<div class="field" style="margin-top:10px"><span class="note">What the new device keeps</span>'
    + '<label class="mrow"><input type="radio" name="ocscope" value="all"' + (mode !== 'some' ? ' checked' : '') + '><span><b>Whole space</b><div class="note">Everything, now and later.</div></span></label>'
    + '<label class="mrow"><input type="radio" name="ocscope" value="some"' + (mode === 'some' ? ' checked' : '') + '><span><b>Chosen databases</b><div class="note">Only these. New tables and files arrive read-only; changing anything new needs a fresh code.</div></span></label>'
    + '<div id="ocscopelist">' + boxes + '</div></div>';
}

/* what the picker says right now: {mode, dbs} with dbs null for the whole space, or 'ABORT' when chosen-but-empty */
function readScopePicker() {
  var r = document.querySelector('input[name="ocscope"]:checked');
  if (!r || r.value !== 'some') return { mode: 'all', dbs: null };
  var dbs = [];
  Array.prototype.forEach.call(document.querySelectorAll('#ocscopelist input[data-scopedb]:checked'), function (b) { dbs.push(b.value); });
  if (!dbs.length) return 'ABORT';
  return { mode: 'some', dbs: dbs };
}

/* words for a scope: the whole space, or the database names. Titles elsewhere say what that means. */
function scopeLabel(sc) {
  if (!sc || !sc.dbs) return 'the whole space';
  var names = {};
  try { (D.ws || []).forEach(function (w) { names[w.id] = w.name || w.id; }); } catch (e) {}
  return sc.dbs.map(function (id) { return names[id] || id; }).join(', ');
}

/* what one linked device keeps, from the grants in force: null is the whole space. Broadest wins when several grants name it. */
function scopeForDevice(pubOrDevice) { var pub = typeof pubOrDevice === 'string' ? pubOrDevice : (pubOrDevice && pubOrDevice.pub); if (!pub) return null;
  var found = null;
  try {
    for (var c of ENGINE.standing()) {
      if (!c || c.subject !== pub || !Array.isArray(c.scope)) continue;
      if (c.scope.length === 1 && c.scope[0] === '*') return null;
      if (!found) found = c.scope;
    }
  } catch (e) {}
  return found;
}

/* names for address prefixes on a device row: databases by name, anything else counted, not listed */
function scopeNames(prefixes) {
  var names = {}, dbs = [], rest = 0;
  try { (D.ws || []).forEach(function (w) { names[w.id] = w.name || w.id; }); } catch (e) {}
  (prefixes || []).forEach(function (p) {
    var m = /^ws:([^:]+)$/.exec(p || '');
    if (m && names[m[1]]) dbs.push(names[m[1]]);
    else if (m) dbs.push(m[1]);
    else rest++;
  });
  var s = dbs.join(', ');
  if (rest) s += (s ? ' · ' : '') + rest + ' more area' + (rest === 1 ? '' : 's');
  return s || 'chosen databases';
}

/* make the link itself (kept here so the page needs no new logic for it): whole space unless databases were picked, mirror for a view-only device. Null when there is nothing to show (with the reason already said). */
async function makeSignInLink(mirror) {
  var sc = readScopePicker();
  if (sc === 'ABORT') { alert('Tick at least one database, or choose the whole space.'); return null; }
  U.codeKind = mirror ? 'mirror' : 'full'; U.codeScope = sc;
  if (!window.EODB_SHELL && !linkBase()) { alert(NO_LINK); return null; }
  var opts = { routes: DEFAULT_ROUTES };
  if (sc.dbs) opts.scope = { dbs: sc.dbs };
  try {
    return mirror ? await ENGINE.mirrorLink(opts) : await ENGINE.share(opts);
  } catch (e) { alert(e && e.message || e); return null; }
}

/* what a linked device row says about scope: nothing for the whole space, otherwise what it keeps */
function deviceScopeSuffix(d) {
  var s = null;
  try { s = scopeForDevice(d && d.pub); } catch (e) {}
  if (!s) return '';
  var names = scopeNames(s);
  return ' &middot; keeps ' + (names === 'chosen databases' ? 'chosen databases' : names);
}

/* one line under a code or device: what it keeps. Whole space says nothing (that is the default). */
function scopeLine() {
  var sc = null; try { sc = U.codeScope; } catch (e) {}
  if (!sc || !sc.dbs) return 'Keeps the whole space.';
  return 'Keeps: ' + scopeLabel(sc) + '. New tables and files arrive read-only; changing anything new needs a fresh code.';
}

