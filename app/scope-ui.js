// scope-ui.js: the sign-in link, and what an already-linked device keeps. A link to chosen databases is not offered: every link carries the key to the whole
// space, so a narrowed one limited only what its holder could write and what an honest app showed (engine.mjs refuseNarrow).
'use strict';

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

/* make the link: the whole space, or a view-only device. Null when there is nothing to show (with the reason already said). */
async function makeSignInLink(mirror, name) {
  U.codeKind = mirror ? 'mirror' : 'full';
  if (!window.EODB_SHELL && !linkBase()) { alert(NO_LINK); return null; }
  try {
    await codeReady(() => (ENGINE.report().share ? null : ENGINE.share({ routes: DEFAULT_ROUTES })));
    return await ENGINE.deviceLink({ routes: DEFAULT_ROUTES, name: name, mirror: !!mirror });
  } catch (e) { alert(e && e.message || e); return null; }
}

/* a device linked to chosen databases before that was withdrawn: it keeps only those, but it holds the key to all of it */
function deviceScopeSuffix(d) {
  var s = null;
  try { s = scopeForDevice(d && d.pub); } catch (e) {}
  if (!s) return '';
  return ' &middot; keeps ' + scopeNames(s) + ', can read everything';
}
