// The page's data is kept per address, port included. So once this app has kept something, it opens on that same port, or says another program holds it; it never moves on silently.
'use strict';
const FILE = 'server-port.json';

/** the port this data folder was last opened on, or 0 */
function keptPort(fs, path, dir) {
  try { const n = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')).port; return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0; } catch { return 0; }
}
function keepPort(fs, path, dir, port) {
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ port })); } catch { /* not kept: the next launch starts from `wanted` again */ }
}
/** the port the page's data is under, read from its storage's own names, or 0. For data kept before the port was saved: the old code moved one port up
 *  when 8893 was taken, so such data may be under 8894 or later. IndexedDB names a folder per origin (http_127.0.0.1_<port>.indexeddb.leveldb); with
 *  more than one, the one written last. Local Storage keeps the origin inside its files, read only when IndexedDB names none. */
function portOfData(fs, path, dir) {
  const ours = (n) => { const p = Number(n); return Number.isInteger(p) && p > 0 && p < 65536 ? p : 0; };
  try {
    const idb = path.join(dir, 'IndexedDB'), found = [];
    for (const name of fs.existsSync(idb) ? fs.readdirSync(idb) : []) {
      const m = /^http_127\.0\.0\.1_(\d+)\.indexeddb\.(leveldb|blob)$/.exec(name); if (!m || !ours(m[1])) continue;   // regex-ok: a folder name Chromium makes
      found.push({ port: ours(m[1]), at: fs.statSync(path.join(idb, name)).mtimeMs });
    }
    if (found.length) return found.sort((a, b) => b.at - a.at)[0].port;
    const ls = path.join(dir, 'Local Storage', 'leveldb'), seen = new Map();
    for (const name of fs.existsSync(ls) ? fs.readdirSync(ls) : []) {
      if (!/\.(log|ldb)$/.test(name)) continue;   // regex-ok: leveldb file names
      const full = path.join(ls, name), at = fs.statSync(full).mtimeMs;
      for (const m of fs.readFileSync(full).toString('latin1').matchAll(/http:\/\/127\.0\.0\.1:(\d+)/g)) { const p = ours(m[1]); if (p && !(seen.get(p) >= at)) seen.set(p, at); }   // regex-ok: an origin inside a storage file
    }
    return [...seen].sort((a, b) => b[1] - a[1]).map(([p]) => p)[0] || 0;
  } catch { return 0; }
}
/** has the page kept anything here yet? Chromium makes an empty Local Storage as it starts, before any page: that is not data. Its log is plain bytes, so an origin in it shows;
 *  a compacted table (.ldb) may be compressed, so one is always taken for data, as is anything that cannot be read */
function hasPageData(fs, path, dir) {
  if (fs.existsSync(path.join(dir, 'IndexedDB'))) return true;
  const ls = path.join(dir, 'Local Storage'), db = path.join(ls, 'leveldb');
  if (!fs.existsSync(ls)) return false;
  try { return !fs.existsSync(db) || fs.readdirSync(db).some((name) => name.endsWith('.ldb') || (name.endsWith('.log') && fs.readFileSync(path.join(db, name)).includes('http://127.0.0.1:'))); } catch { return true; }
}

/**
 * The port to serve on, or 0 when the person chose to quit.
 * given: FOLDBASE_PORT, if set. kept: keptPort(). hasData: hasPageData(). listen(port) resolves true once listening, false if taken. ask(port) resolves true for "Try again".
 * Nothing kept yet: the first free port from given || fallback. Something kept: only that one port, asking while it is taken.
 */
async function pickPort({ given, kept, fallback, hasData, listen, ask, span = 10 }) {
  const home = given || kept || fallback;
  if (kept || hasData) { for (;;) { if (await listen(home)) return home; if (!await ask(home)) return 0; } }
  for (let port = home; port < home + span; port++) if (await listen(port)) return port;
  throw new Error(`no free port from ${home} to ${home + span - 1}`);
}

module.exports = { keptPort, keepPort, portOfData, hasPageData, pickPort, FILE };
