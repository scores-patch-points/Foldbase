// routes.mjs: /code/* on serve.mjs, behind the bridge key; and /view/<ticket>/<project>/<path>, a project's file as a page.
// A turn runs here, not in the phone: a locked screen loses nothing, and the page asks for events after the last it saw.
import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { makeWork } from './work.mjs';
import { makeSession } from './agent.mjs';
import { apiEngine, cliEngine, MODEL } from './engine.mjs';

const WAIT = 20_000;      // how long an events request is held open
const HOUR = 3_600_000;   // how long a view ticket works
const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' };
// a viewed page is another origin to this app (sandbox) and may load only its own project's files: it can reach nothing else
const VIEW_CSP = "sandbox allow-scripts allow-forms; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'";
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** headings, lists, code and paragraphs: enough to read a document; everything is escaped first */
function page(md) {
  let out = '', code = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('```')) { out += code ? '</pre>' : '<pre>'; code = !code; continue; }
    if (code) { out += esc(line) + '\n'; continue; }
    const h = line.match(/^(#{1,4}) (.*)/);   // regex-ok: markdown heading marks
    out += h ? `<h${h[1].length}>${esc(h[2])}</h${h[1].length}>` : line.startsWith('- ') || line.startsWith('* ') ? `<li>${esc(line.slice(2))}</li>` : line.trim() ? `<p>${esc(line)}</p>` : '';
  }
  return out;
}
const wrap = (body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px/1.5 system-ui;margin:12px;background:#fff;color:#111}pre{white-space:pre-wrap;word-break:break-word;font-size:13px}img{max-width:100%}</style>${body}`;

async function anthropic() {
  let Anthropic;
  try { ({ default: Anthropic } = await import('@anthropic-ai/sdk')); }
  catch { throw new Error('Anthropic\'s library is not installed here: run "npm install @anthropic-ai/sdk" in the Foldbase folder'); }
  return new Anthropic();   // ANTHROPIC_API_KEY, or the `ant auth login` profile; the key never leaves this node
}

export function makeCodeRoutes({ work = makeWork(), client = null, engine = null } = {}) {
  const sessions = new Map(), viewKey = randomBytes(32);
  let made = engine || (client && apiEngine(client)) || (process.env.EODB_CODE_ENGINE === 'cli' ? cliEngine() : null);

  const signed = (project, until) => createHmac('sha256', viewKey).update(`${project}|${until}`).digest('base64url');
  const ticket = (project) => { const until = Date.now() + HOUR; return `${until}.${signed(project, until)}`; };
  const good = (t, project) => {
    const [until, mac] = String(t).split('.');
    const want = Buffer.from(signed(project, Number(until))), got = Buffer.from(mac || '');
    return Number(until) > Date.now() && got.length === want.length && timingSafeEqual(got, want);
  };

  async function open(project) {
    work.rootOf(project);
    let s = sessions.get(project);
    if (!s) {
      made ||= apiEngine(await anthropic());
      const events = [], wake = new Set();
      const session = makeSession({ work, project, engine: made, onEvent: (e) => { events.push(e); for (const f of wake) f(); } });
      s = sessions.get(project) || { session, events, wake };
      sessions.set(project, s);
    }
    return s;
  }

  /** a project's file, shown. No key: the ticket in the address is the right to read this project for an hour. */
  async function view(req, res, u) {
    const no = (code) => { res.writeHead(code, { 'content-type': 'text/plain' }); res.end('not here'); };
    if (req.method !== 'GET') return no(405);
    const [, , t, project, ...rest] = u.pathname.split('/').map(decodeURIComponent);
    if (!good(t, project)) return no(403);
    try {
      const rel = rest.join('/'), n = Number(u.searchParams.get('v') || 0);
      const bytes = n ? await work.bytesOf(project, rel, n) : work.read(project, rel);
      const ext = path.extname(rel).toLowerCase();
      let type = TYPES[ext], body = bytes;
      if (ext === '.md') { type = TYPES['.html']; body = wrap(page(bytes.toString('utf8'))); }
      else if (!type && bytes.includes(0)) type = 'application/octet-stream';   // binary goes as it is
      else if (!type) { type = TYPES['.html']; body = wrap(`<pre>${esc(bytes.toString('utf8'))}</pre>`); }
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': VIEW_CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'access-control-allow-origin': '*' });
      res.end(body);
    } catch { no(404); }
  }

  const readJson = async (req) => {
    let all = '';
    for await (const c of req) { all += c; if (all.length > 200_000) throw new Error('too large'); }
    const o = JSON.parse(all || '{}');
    if (!o || typeof o !== 'object') throw new Error('not an object');
    return o;
  };

  async function route(req, res, u, say) {
    const name = u.pathname.slice('/code/'.length), q = (k) => u.searchParams.get(k) || '';
    try {
      if (req.method === 'GET') {
        if (name === 'projects') return say(res, 200, { projects: work.list(), model: MODEL });
        if (name === 'files') return say(res, 200, { files: await work.files(q('project')), ticket: ticket(q('project')) });
        if (name === 'versions') return say(res, 200, { versions: work.versions(q('project'), q('path')).map(({ n, size, by, at }) => ({ n, size, by, at })) });
        if (name === 'sent') { const s = sessions.get(q('project')); return say(res, 200, { sent: s ? await s.session.readSent() : [] }); }
        if (name === 'diff') { const s = sessions.get(q('project')); if (!s) return say(res, 404, { error: 'not found' }); return say(res, 200, { lines: await s.session.diffOf(Number(q('turn')), q('path')) }); }
        if (name === 'events') {
          const s = sessions.get(q('project')), after = Number(q('after') || 0);
          if (!s) return say(res, 200, { events: [], next: 0, busy: false, session: '' });
          const from = q('session') === s.session.id ? after : 0;
          if (from >= s.events.length) await new Promise((r) => { const f = () => { clearTimeout(t); s.wake.delete(f); r(); }; const t = setTimeout(f, WAIT); s.wake.add(f); req.on('close', f); });
          return say(res, 200, { events: s.events.slice(from), next: s.events.length, busy: s.session.busy, session: s.session.id });
        }
      }
      if (req.method === 'POST') {
        const body = await readJson(req);
        if (name === 'projects') return say(res, 200, { project: await work.create(body) });
        if (name === 'ask') {
          const s = await open(body.project);
          if (s.session.busy) return say(res, 409, { error: 'still working' });
          if (typeof body.text !== 'string' || !body.text.trim()) return say(res, 400, { error: 'say something' });
          s.session.ask(body.text).catch((e) => console.error(`code: ${e.message}`));
          return say(res, 202, { session: s.session.id });
        }
        if (name === 'answer') return say(res, 200, { ok: !!sessions.get(body.project)?.session.answer(body.ask, body.yes, body.always) });
        if (name === 'stop') { sessions.get(body.project)?.session.stop(); return say(res, 200, { ok: true }); }
        if (name === 'undo') { const s = sessions.get(body.project); if (!s) return say(res, 404, { error: 'not found' }); await s.session.undo(Number(body.turn)); return say(res, 200, { ok: true }); }
        if (name === 'restore') {
          if (sessions.get(body.project)?.session.busy) return say(res, 409, { error: 'still working' });
          await work.restore(body.project, body.path, Number(body.n));
          return say(res, 200, { ok: true });
        }
      }
      return say(res, 404, { error: 'not found' });
    } catch (e) { return say(res, 400, { error: String(e.message || e) }); }
  }

  return { route, view, work, stop: () => { for (const s of sessions.values()) s.session.stop(); } };
}
