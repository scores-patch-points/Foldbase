// site.mjs: the mini-site — pages over the log, rendered as HTML with field-level disclosure.
// The site definition is itself an entry (kind "site", cell DEF·Pattern):
//   { title, pages: [{ path, title, view|kind|query, access }] }
//   access: "public" (anyone, reader "*"; the default, as before) | "login" (any named key-holder)
//           | "group:<name>" (a member of that group). Sealed bodies stay sealed for everyone without the key.
// Rendering runs each page's query and discloses every row to the reader, so one log
// yields a different site per reader. Bodies are objects; a scalar body is disclosed whole (no field redaction).
// Two different things, kept separate on purpose:
//   - `?as=` picks the standpoint SHOWN to whoever already holds a key: a view, not a lock.
//   - `access` picks who is ANSWERED: public pages need no key; gated pages need a named key
//     (API key eok_… acting as a writer, or a challenge signature) whose reader may see them.
// A key still opens everything that is not sealed: the wall is disclosure + the door, not encryption.
// Truly private data must be sealed (vault.mjs) or kept in a group scope the reader is not granted.
import { libs, openRead } from './store.mjs';
import { ask } from './db.mjs';
import { disclose, publicView } from './grant.mjs';

let E = null;
async function load() { if (!E) ({ E } = await libs()); }

export const SITE_CELL = 'DEF·Pattern';

/** who a page is for. Public when unset (as before). "login" = any named key-holder; "group:<name>" = a member. */
export const pageAccess = (page = {}) => {
  const a = page.access === undefined || page.access === null ? 'public' : String(page.access);
  if (a === 'public' || a === 'login') return a;
  if (a.startsWith('group:') && a.length > 'group:'.length) return a;
  throw new Error(`page access "${a}" needs to be "public", "login" or "group:<name>"`);
};

/** can this reader be shown this page? `authed` = the request held a named key (API key / challenge signature). */
export function canReadPage(page, reader, { authed = false, groups = null } = {}) {
  const a = pageAccess(page);
  if (a === 'public') return true;
  if (!authed || !reader || reader === '*') return false;
  if (a === 'login') return true;
  const name = a.slice('group:'.length);
  const members = groups instanceof Map ? groups.get(name) : Array.isArray(groups) ? groups : null;
  if (members) return members.includes(reader);
  return 'unknown';
}

const loginHtml = (page, reader) => `<article><h3>Login needed</h3><p>This page (${esc(page.path || page.title || '')}) is for ${esc(String(page.access))}. ` +
  `It is not public: open it with a key that acts as ${reader && reader !== '*' ? esc(reader) : 'your reader name'} ` +
  `(an API key for that reader, or a signed challenge), and it is disclosed to what that reader is granted — nothing else.</p></article>`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function defineSite(h, { title, pages = [] }) {
  await load();
  let cited = [];
  const prior = h.liveAt('site:main').filter((e) => e.by === h.by && e.kind === 'site');
  if (prior.length) cited = prior.map((e) => e.id);
  return h.weave({ cell: SITE_CELL, kind: 'site', addr: 'site:main', body: { title, pages }, of: cited });
}

export async function readSite(dir) {
  await load();
  const h = openRead(dir);
  try {
    const env = E.run(h, `SEG(sources; kinds: ["site"])`, { params: {} });
    const rows = env.rows.filter((r) => r._retracted === 0).sort((a, b) => (a._pos ?? 0) - (b._pos ?? 0));
    if (!rows.length) return { title: 'EODB site', pages: [] };
    const b = rows[rows.length - 1].body;
    return { title: b.title || 'EODB site', pages: b.pages || [] };
  } finally { E.close(h); }
}

async function pageRows(dir, page) {
  const q = page.query ? page.query
    : page.view ? page.view
    : page.kind ? `SEG(sources; kinds: [${JSON.stringify(page.kind)}])`
    : 'SEG(sources)';
  const { envelope } = await ask(dir, q, { mark: false });
  return envelope.rows;
}

/** group name -> members, live from the log (grant.mjs groups). */
async function groupsMap(dir) {
  const { liveKind } = await import('./grant.mjs');
  const rows = await liveKind(dir, 'group');
  const byName = new Map();
  for (const g of rows) byName.set(g.body.name, g.body.members || []);
  return byName;
}

// shared: true is for a stranger (no key) and for anything published: only what was shared with the reader, not even the other rows' names.
// A key holder's own view keeps listing every row with its fields redacted.
export async function renderPage(dir, page, { reader = '*', authed = false, shared = false } = {}) {
  const gate = canReadPage(page, reader, { authed, groups: await groupsMap(dir).catch(() => new Map()) });
  if (gate !== true) return { gated: pageAccess(page), cards: [] };
  const rows = await pageRows(dir, page);
  const publicly = reader === '*' ? await publicView(dir) : null;   // read once for the page, not once a row
  const cards = [];
  for (const r of rows) {
    const addr = r._addr;
    if (!addr) continue;
    const d = await disclose(dir, reader, addr, { publicly });
    if (shared && !Object.keys(d.disclosed || {}).length) continue;
    cards.push({ addr, disclosed: d.disclosed, redacted: shared ? [] : d.redacted, hidden: d.hidden, unreadSealed: d.unreadSealed });
  }
  return { gated: null, cards };
}

function cardHtml(c) {
  const body = c.disclosed && typeof c.disclosed === 'object'
    ? Object.entries(c.disclosed).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(typeof v === 'string' ? v : JSON.stringify(v))}</dd>`).join('')
    : `<dd>${esc(typeof c.disclosed === 'string' ? c.disclosed : JSON.stringify(c.disclosed))}</dd>`;
  const red = c.redacted.length ? `<span class="muted">(${c.redacted.length} field${c.redacted.length === 1 ? '' : 's'} redacted: ${esc(c.redacted.join(', '))})</span>` : '';
  return `<article><h3>${esc(c.addr)} ${red}</h3><dl>${body}</dl></article>`;
}

export async function renderSiteHtml(dir, { reader = '*', authed = false, shared = false } = {}) {
  const site = await readSite(dir);
  const pages = site.pages.length ? site.pages : [{ path: '/', title: 'Entries' }];
  const sections = [];
  for (const p of pages) {
    const { gated, cards } = await renderPage(dir, p, { reader, authed, shared });
    const badge = gated ? ` <span class="muted">· ${esc(gated)} · login needed</span>` : '';
    const body = gated ? loginHtml(p, reader) : (cards.length ? cards.map(cardHtml).join('') : '<p class="muted">(no rows)</p>');
    sections.push(`<section><h2>${esc(p.title || p.path)}${badge}</h2>${body}</section>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(site.title)}</title><style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;font:15px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:#0f172a;color:#e2e8f0}
header{padding:20px 24px;border-bottom:1px solid #1e293b}header h1{margin:0;font-size:20px}header h1 span{color:#fbbf24}.muted{color:#64748b}
main{padding:20px 24px;max-width:900px}section{margin-bottom:28px;border:1px solid #1e293b;border-radius:8px;overflow:hidden}
section>h2{margin:0;padding:10px 14px;font-size:13px;text-transform:uppercase;letter-spacing:.06em;background:#1e293b;color:#94a3b8}
section article{padding:12px 16px;border-bottom:1px solid #1e293b}section article:last-child{border-bottom:0}
article h3{margin:0 0 8px;font-size:15px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}
dt{color:#94a3b8}dd{margin:0;word-break:break-word}</style></head><body>
<header><h1>${esc(site.title)} <span>·</span> <span class="muted">as ${esc(reader)}${authed ? ' · logged in' : ''}</span></h1>
<div class="muted">the log is the database — this page is a disclosed view. public pages need no key; gated pages need a key that acts as the reader they are disclosed to. <code>?as=</code> only switches the standpoint shown to a key-holder: it is a view, not a lock.</div></header>
<main>${sections.join('')}</main></body></html>`;
}

/** one page by path, for GET /site/<path>. Returns { status, html } — 404 unknown, 401 gated. */
export async function renderSinglePageHtml(dir, pagePath, { reader = '*', authed = false, shared = false } = {}) {
  const site = await readSite(dir);
  const pages = site.pages.length ? site.pages : [{ path: '/', title: 'Entries' }];
  const p = pages.find((x) => (x.path || '/') === pagePath) || null;
  if (!p) return { status: 404, html: null };
  const { gated, cards } = await renderPage(dir, p, { reader, authed, shared });
  if (gated) return { status: 401, html: `<!doctype html><html><head><meta charset="utf-8"><title>Login needed</title></head><body>${loginHtml(p, reader)}</body></html>` };
  const body = cards.length ? cards.map(cardHtml).join('') : '<p class="muted">(no rows)</p>';
  return { status: 200, html: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(p.title || p.path)} · ${esc(site.title)}</title></head><body><main><section><h2>${esc(p.title || p.path)}</h2>${body}</section></main></body></html>` };
}

/**
 * Static export for hosting anywhere. A published copy cannot be taken back, so only a page whose access SAYS "public" is written full
 * (reader "*"); a page with no access set, and a log with no site defined, export nothing (the live server still treats unset as public).
 * Gated pages are written as a bare login shell — no rows, and not the group's name, leave the log.
 * Returns { pages: [{ path, file, access, status }] }.
 */
export async function exportSite(dir, outDir) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const site = await readSite(dir);
  const pages = site.pages.length ? site.pages : [{ path: '/', title: 'Entries' }];
  fs.mkdirSync(outDir, { recursive: true });
  const out = [];
  const fileOf = (p) => (p === '/' ? 'index.html' : String(p).replace(/^\/+/, '').replace(/[^a-z0-9/_-]+/gi, '_') + '.html');
  for (const p of pages) {
    const access = pageAccess(p);
    const file = fileOf(p.path || '/');
    const full = path.join(outDir, file);
    if (p.access === undefined || p.access === null) {
      fs.rmSync(full, { force: true });   // an earlier export may have written it
      out.push({ path: p.path, file, access: null, status: 'left-out: not marked public' });
      continue;
    }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (access === 'public') {
      const { cards } = await renderPage(dir, p, { reader: '*', authed: false, shared: true });
      const body = cards.length ? cards.map(cardHtml).join('') : '<p>(no rows)</p>';
      fs.writeFileSync(full, `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.title || p.path)}</title></head><body><main>${body}</main></body></html>`);
      out.push({ path: p.path, file, access, status: 'public' });
    } else {
      fs.writeFileSync(full, `<!doctype html><html><head><meta charset="utf-8"><title>Login needed</title></head><body><p>Login needed.</p></body></html>`);
      out.push({ path: p.path, file, access, status: 'login-shell' });
    }
  }
  return { title: site.title, pages: out };
}
