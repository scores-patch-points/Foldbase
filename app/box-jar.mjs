// box-jar.mjs: an app's cookies, kept beside the app on the computer that runs it, so a person who signs in on one of their devices is signed in on all of them.
// Only the cookies a page's own script may see (not HttpOnly) leave this computer; the rest are put on each request here.
import fs from 'node:fs'; import path from 'node:path';

const under = (p, at) => at === '/' || p === at || p.startsWith(at.endsWith('/') ? at : at + '/');
/** file: where they are kept. */
export function makeJar(file, now = Date.now) {
  let all = new Map(); try { all = new Map(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* none yet */ }
  const gone = new Map();   // signed out on one device: a browser on another that still holds the old one is not believed
  const keep = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, JSON.stringify([...all]), { mode: 0o600 }); } catch { /* this run only */ } };
  const live = (p) => [...all.values()].filter((c) => (!c.until || c.until > now()) && under(p.split('?')[0], c.path)).sort((a, b) => b.path.length - a.path.length), text = (L) => L.map((c) => c.name + '=' + c.value).join('; ');
  function put(line, at, script) {
    const [first, ...rest] = String(line).split(';'), i = first.indexOf('='); if (i < 1) return; const name = first.slice(0, i).trim(), c = { name, value: first.slice(i + 1).trim(), path: at.split('?')[0].replace(/\/[^/]*$/, '') || '/', hidden: false, until: 0 };   // regex-ok: a path's folder
    let age = null; for (const r of rest) { const j = r.indexOf('='), k = (j < 0 ? r : r.slice(0, j)).trim().toLowerCase(), v = j < 0 ? '' : r.slice(j + 1).trim(); if (k === 'path' && v[0] === '/') c.path = v; else if (k === 'httponly') c.hidden = true; else if (k === 'max-age' && v && Number.isFinite(Number(v))) age = Number(v); else if (k === 'expires' && !c.until) c.until = Date.parse(v) || 0; }
    if (script) { const was = [...all.values()].filter((x) => x.name === name); if (was.some((x) => x.hidden) || gone.get(name) === c.value) return; if (was.length && !rest.some((r) => r.trim().toLowerCase().startsWith('path='))) c.path = was[0].path; }
    if (age !== null) c.until = age <= 0 ? 1 : now() + age * 1000; const key = c.path + ' ' + name, had = all.get(key); if (script && c.hidden) return;
    if (c.until && c.until <= now()) { if (!had) return; gone.set(name, had.value); all.delete(key); } else { if (had && had.value === c.value && had.hidden === c.hidden && !c.until && !had.until) return; gone.delete(name); all.set(key, c); } keep();
  }
  return { took: (line, at) => put(line, at, false), said: (line) => put(line, '/', true), for: (p) => text(live(p)), seen: (p) => text(live(p).filter((c) => !c.hidden)), old: (name, value) => gone.get(name) === value, hidden: (p) => live(p).filter((c) => c.hidden).map((c) => c.name) };
}
