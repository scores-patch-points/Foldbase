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
/** has the page kept anything here yet (its storage folders) */
const hasPageData = (fs, path, dir) => ['IndexedDB', 'Local Storage'].some((d) => fs.existsSync(path.join(dir, d)));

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

module.exports = { keptPort, keepPort, hasPageData, pickPort, FILE };
