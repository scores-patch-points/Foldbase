// How syncing stands, written to a file for diagnosis: flags, counts, server host names and scrubbed error lines.
// Nothing kept in a space is read (no names, rows, mail, files, keys or links), and nothing can be sent to the app through this: it only writes.
'use strict';
const fs = require('node:fs');

const probe = (retry) => `(async () => {
  const clean = (s) => !s ? null : String(s.message || s)
    .replace(/https?:\\/\\/([^\\/\\s"']+)[^\\s"']*/g, '<url $1>')
    .replace(/[\\w.+-]+@[\\w-]+\\.[\\w.-]+/g, '<email>')
    .replace(/(["'“‘\`]).*?(["'”’\`])/g, '<quoted>')
    .replace(/[A-Za-z0-9_+=-]{16,}/g, '<id>')
    .slice(0, 160);
  const out = { at: new Date().toISOString(), online: navigator.onLine };
  try {
    if (typeof ENGINE === 'undefined' || !ENGINE) return Object.assign(out, { state: 'not open yet (loading, or waiting for the password)' });
    out.unsaved = typeof UNSAVED === 'boolean' ? UNSAVED : null;
    out.vpnGate = typeof guard === 'function' ? !!guard('vpn') : null;
    const s = (ENGINE.report() || {}).share;
    out.share = s ? { role: s.role, routes: s.routes, routesUp: s.routesUp, pending: s.pending, byHand: !!s.byHand, alone: !!s.alone, removed: !!s.removed, lastPass: s.last || null, error: clean(s.error) } : null;
    out.routes = (ENGINE.routeList ? ENGINE.routeList() : []).map((x) => { const u = String(x.uri), i = u.indexOf(':'); let host = null; try { host = new URL(u.slice(i + 1)).host; } catch (e) {} return { kind: u.slice(0, i), host, ok: x.ok, error: clean(x.error) }; });
    if (${retry ? 'true' : 'false'} && s && ENGINE.networkBack) {
      try {
        const p = await Promise.race([ENGINE.networkBack(), new Promise((r) => setTimeout(() => r({ error: 'no answer in 30 seconds' }), 30000))]);
        out.retry = p ? { published: p.published, fetched: p.fetched, routes: p.routes, paused: !!p.paused, skipped: !!p.skipped, error: clean(p.error) } : null;
      } catch (e) { out.retry = { threw: clean(e), where: clean(String(e && e.stack || '').split('\\n').slice(1, 3).map((l) => l.trim().replace(/\\(?https?:\\/\\/[^\\/]+\\//, '(')).join(' | ')) }; }
    }
  } catch (e) { out.probeError = clean(e); }
  return out;
})()`;

/** every few seconds; once, when a space is open with changes waiting, ask it to try sending again (the same thing that happens when the network comes back) */
exports.watch = (getWindow, file) => {
  let retried = false, kept = null, busy = false;
  const tick = async () => {
    const win = getWindow();
    if (busy || !win || win.isDestroyed()) return;
    busy = true;
    try {
      const ask = !retried && !!(kept && kept.share && kept.share.pending);
      if (ask) retried = true;
      const now = await win.webContents.executeJavaScript(probe(ask), true);
      if (kept && kept.retry && !now.retry) now.retry = kept.retry;
      kept = now;
      fs.writeFileSync(file, JSON.stringify(now, null, 1) + '\n', { mode: 0o600 });
    } catch (e) { /* the page is between loads: the next tick reads it */ }
    busy = false;
  };
  setInterval(tick, 5000).unref?.();
};
