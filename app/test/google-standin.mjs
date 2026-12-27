// A stand-in for the parts of Google that Foldbase talks to, on this computer only: the consent page, the token and revoke calls, the three Gmail reads, Drive's four
// file calls on one app folder, and, for the unread view, a web sign-in that leaves a cookie, the unread feed behind it and the page a feed entry links to. It refuses what Google's
// documentation says Google refuses (another scope, a token for the other permission, a bad verifier, a used code, a missing or dead token). It is not Google:
// what passes here has not been shown against Google.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { decodeWords } from '../mime.mjs';
import { unescapeHtml } from '../mailstore.mjs';

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly', DRIVE = 'https://www.googleapis.com/auth/drive.appdata';
const ASKS = { [SCOPE]: 'view your email messages and settings', [DRIVE]: 'see, create and delete its own configuration data in your Google Drive',
  'https://mail.google.com/': 'read, write and delete all your email', 'https://www.googleapis.com/auth/drive.install': 'be offered as a way to open files', 'https://www.googleapis.com/auth/drive': 'see and change all your Drive files', 'https://www.googleapis.com/auth/calendar': 'see and change your calendars', 'https://www.googleapis.com/auth/contacts': 'see and change your contacts' };
const has = (granted, ...any) => String(granted || '').split(' ').some((s) => any.includes(s));
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url');
const xml = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** the unread feed as Gmail's inbox feed documentation shows it (Atom 0.3), newest first, at most twenty */
export function feedOf(mail, base, address) {
  const unread = mail.filter((m) => m.unread);
  const entry = (m) => {
    const from = decodeWords(m.from), at = from.lastIndexOf('<'), name = at < 0 ? from : from.slice(0, at).trim(), email = at < 0 ? '' : from.slice(at + 1, -1), when = new Date(m.at).toISOString();
    return `<entry><title>${xml(decodeWords((m.raw.split('\r\n').find((l) => l.startsWith('Subject: ')) || '').slice(9)))}</title><summary>${xml(unescapeHtml(m.snippet))}</summary><link rel="alternate" href="${base}/mail/u/0/?message_id=${m.id}" type="text/html"/><modified>${when}</modified><issued>${when}</issued><id>tag:gmail.google.com,2004:${m.id}</id><author><name>${xml(name)}</name><email>${xml(email)}</email></author></entry>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Gmail - Inbox for ${xml(address)}</title><fullcount>${unread.length}</fullcount>${unread.slice(0, 20).map(entry).join('')}</feed>`;
}
const eml = (headers, body) => [...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), '', body].join('\r\n');

export const SAMPLE = [
  { id: 'a1', unread: true, at: Date.UTC(2026, 11, 14, 15, 30), from: 'Ada Lovelace <ada@example.org>', subject: 'Engine notes', snippet: 'Here&#39;s what the engine can weave',
    raw: eml({ From: 'Ada Lovelace <ada@example.org>', To: 'me@example.org', Cc: 'Charles <charles@example.org>', Subject: 'Engine notes', Date: 'Mon, 14 Dec 2026 15:30:00 +0000', 'Content-Type': 'text/plain; charset=utf-8' }, 'Here\'s what the engine can weave.\r\nAda') },
  { id: 'b2', unread: false, at: Date.UTC(2026, 11, 13, 9, 0), from: '=?utf-8?B?UmVuw6k=?= <rene@example.org>', subject: '=?utf-8?B?Q2Fmw6kgdG9tb3Jyb3c/?=', snippet: 'At ten',
    raw: eml({ From: '=?utf-8?B?UmVuw6k=?= <rene@example.org>', To: 'me@example.org', Subject: '=?utf-8?B?Q2Fmw6kgdG9tb3Jyb3c/?=', Date: 'Sun, 13 Dec 2026 09:00:00 +0000', 'Content-Type': 'multipart/mixed; boundary="x"' },
      ['--x', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<p>At ten, the caf=C3=A9 by the river.</p><script>steal()</script>', '--x', 'Content-Type: application/pdf; name="menu.pdf"', 'Content-Disposition: attachment; filename="menu.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERi0x', '--x--', ''].join('\r\n')) },
  { id: 'c3', unread: true, at: Date.UTC(2026, 11, 12, 8, 0), from: '"<b>Mallory</b>" <m@example.org>', subject: '<img src=x onerror="window.__pwned=1">', snippet: '&lt;script&gt;window.__pwned=2&lt;/script&gt;',
    raw: eml({ From: '"<b>Mallory</b>" <m@example.org>', To: 'me@example.org', Subject: '<img src=x onerror="window.__pwned=1">', Date: 'Sat, 12 Dec 2026 08:00:00 +0000', 'Content-Type': 'text/plain' }, '<script>window.__pwned=3</script>') },
];

export async function startStandin({ mail = SAMPLE, people = [], address = 'me@example.org', secret = '', expiresIn = 3600, pageSize = 25, port = 0, untick = [] } = {}) {
  const state = { codes: new Map(), access: new Set(), refresh: new Set(), scopeOf: new Map(), files: [], made: 0, seen: [], mail: [...mail], people: [...people], secret, expiresIn };
  const bearer = (req) => { const t = (req.headers.authorization || '').replace('Bearer ', ''); return state.access.has(t) ? state.scopeOf.get(t) : null; };
  const token = (kind) => `${kind}-${randomBytes(9).toString('hex')}`;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1'), q = u.searchParams;
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS' };
    const send = (status, body, headers = {}) => { res.writeHead(status, { ...cors, 'content-type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json', ...headers }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks), text = raw.toString('utf8');
    const form = new URLSearchParams(u.pathname.startsWith('/upload/') ? '' : text);
    state.seen.push({ method: req.method, path: u.pathname, query: Object.fromEntries(q), form: Object.fromEntries(form), auth: req.headers.authorization || '', cookie: req.headers.cookie || '', ua: req.headers['user-agent'] || '' });
    if (req.method === 'OPTIONS') return send(204, '');
    // not Google's: what a test in another process asks about, in counts
    if (u.pathname === '/__look') return send(200, { files: state.files.length, grants: state.seen.filter((s) => s.path === '/token').map((s) => s.form.grant_type), asked: state.seen.filter((s) => s.path === '/o/oauth2/v2/auth').map((s) => s.query.scope) });

    if (u.pathname === '/o/oauth2/v2/auth' || u.pathname === '/consent') {
      const back = q.get('redirect_uri') || '', type = q.get('response_type');
      const loopback = back.startsWith('http://127.0.0.1:') || back.startsWith('http://localhost:') || back === 'https://foldbase.org/google-callback.html';   // the last is the Android app's way back
      const scope = q.get('scope');
      if (!String(scope || '').split(' ').every((s) => Object.hasOwn(ASKS, s)) || !q.get('state') || !loopback || !['token', 'code'].includes(type)) return send(400, '<p>Error 400: invalid_request</p>');
      if (type === 'code' && (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge'))) return send(400, '<p>Error 400: PKCE is required here</p>');
      if (u.pathname === '/o/oauth2/v2/auth') {
        const link = (choice, label) => `<p><a id="${choice}" href="/consent?${new URLSearchParams({ ...Object.fromEntries(q), choice })}" style="font:600 18px system-ui">${label}</a></p>`;
        return send(200, `<!doctype html><title>Stand-in consent</title><h1 style="font:600 20px system-ui">Stand-in for Google (this computer only)</h1><p style="font:16px system-ui">Your app asks to: ${scope.split(' ').map((s) => ASKS[s]).join('; ')}.</p>${link('allow', 'Allow')}${link('deny', 'Deny')}`);
      }
      const out = new URLSearchParams({ state: q.get('state') });
      if (q.get('choice') !== 'allow') out.set('error', 'access_denied');
      else if (type === 'token') { const t = token('access'); state.access.add(t); state.scopeOf.set(t, scope); for (const [k, v] of [['access_token', t], ['token_type', 'Bearer'], ['expires_in', String(state.expiresIn)], ['scope', scope]]) out.set(k, v); }
      else { const code = token('code'), granted = scope.split(' ').filter((s) => !untick.includes(s)).join(' '); state.codes.set(code, { challenge: q.get('code_challenge'), redirect: back, client: q.get('client_id'), scope: granted, offline: q.get('access_type') === 'offline' }); out.set('code', code); out.set('scope', granted); }
      return send(302, '', { location: `${back}${type === 'token' ? '#' : '?'}${out}` });
    }
    // the web sign-in: a cookie with the attributes a real one can carry, then the feed and the message pages it opens
    const webIn = (req.headers.cookie || '').includes('SID=stand-in-web');
    if (u.pathname === '/signin') return send(200, '<title>Stand-in</title><p>Signed in to the stand-in. Go back to Mail.</p>', { 'set-cookie': 'SID=stand-in-web; Path=/; HttpOnly; SameSite=Lax; Max-Age=600' });
    if (u.pathname === '/mail/u/0/feed/atom') return webIn ? send(200, feedOf(state.mail, `http://127.0.0.1:${server.address().port}`, address), { 'content-type': 'application/atom+xml; charset=utf-8' }) : send(401, '<p>Unauthorized</p>', { 'www-authenticate': 'Basic realm="New mail feed"' });
    if (u.pathname === '/mail/u/0/') return send(200, webIn ? `<title>Stand-in</title><p>Stand-in message ${xml(q.get('message_id') || '')}</p>` : '<p>Sign in</p>');

    // stand-ins for the pages the setup procedure opens: they do nothing but exist, and the last one hands out a client file the way the console does
    if (['/twostep', '/shell', '/welcome', '/auth/overview', '/auth/branding', '/auth/audience'].includes(u.pathname)) return send(200, `<title>Stand-in</title><p>Stand-in page ${xml(u.pathname)}</p>`);
    if (u.pathname === '/auth/clients/create') return send(200, `<title>Stand-in</title><p>Stand-in client page</p><a id="download" href="/client.json?project=${xml(q.get('project') || '')}" download>Download JSON</a>`);
    if (u.pathname === '/client.json') return send(200, { web: { client_id: '4321-made.apps.googleusercontent.com', client_secret: 'stand-in-client-secret', redirect_uris: ['http://localhost:8893/google-callback.html', 'https://foldbase.org/google-callback.html'], ...(q.get('project') ? { project_id: q.get('project') } : {}) } }, { 'content-disposition': 'attachment; filename="client_secret_4321-made.apps.googleusercontent.com.json"' });

    if (u.pathname === '/token' && req.method === 'POST') {
      if (state.secret && form.get('client_secret') !== state.secret) return send(400, { error: 'invalid_request', error_description: 'client_secret is missing.' });
      const bad = () => send(400, { error: 'invalid_grant', error_description: 'Bad Request' });
      const give = (scope, extra) => { const t = token('access'); state.access.add(t); state.scopeOf.set(t, scope); return send(200, { access_token: t, expires_in: state.expiresIn, token_type: 'Bearer', scope, ...extra }); };
      if (form.get('grant_type') === 'authorization_code') {
        const c = state.codes.get(form.get('code')); state.codes.delete(form.get('code'));
        if (!c || c.redirect !== form.get('redirect_uri') || c.client !== form.get('client_id') || createHash('sha256').update(form.get('code_verifier') || '').digest('base64url') !== c.challenge) return bad();
        if (!c.offline) return give(c.scope, {});   // a web client gets a long-lived token only when it asks for one
        const r = token('refresh'); state.refresh.add(r); state.scopeOf.set(r, c.scope); return give(c.scope, { refresh_token: r });
      }
      return form.get('grant_type') === 'refresh_token' && state.refresh.has(form.get('refresh_token')) ? give(state.scopeOf.get(form.get('refresh_token')), {}) : bad();
    }
    if (u.pathname === '/revoke' && req.method === 'POST') { const t = form.get('token'); state.access.delete(t); state.refresh.delete(t); return send(200, {}); }

    // Drive's files.list, files.get (alt=media), files.create (multipart) and files.delete, on the app folder
    if (u.pathname.startsWith('/drive/v3/files') || u.pathname === '/upload/drive/v3/files') {
      if (!bearer(req)) return send(401, { error: { code: 401, message: 'Invalid Credentials' } });
      if (!has(bearer(req), DRIVE)) return send(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
      if (req.method === 'GET' && u.pathname === '/drive/v3/files') {
        if (q.get('spaces') !== 'appDataFolder') return send(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
        return send(200, { files: state.files.filter((f) => !f.outside).map(({ id, name, createdTime }) => ({ id, name, createdTime })) });
      }
      if (req.method === 'POST' && u.pathname === '/upload/drive/v3/files') {
        const edge = Buffer.from(`--${String(req.headers['content-type']).split('boundary=')[1]}`), a = raw.indexOf('\r\n\r\n') + 4, next = raw.indexOf(edge, a);
        const meta = JSON.parse(raw.subarray(a, next - 2).toString()), b = raw.indexOf('\r\n\r\n', next) + 4;
        if (JSON.stringify(meta.parents) !== '["appDataFolder"]') return send(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
        const f = { id: `f${++state.made}`, name: meta.name, body: Buffer.from(raw.subarray(b, raw.lastIndexOf(edge) - 2)), createdTime: new Date(Date.UTC(2026, 11, 15) + state.made * 1000).toISOString() };
        state.files.push(f); return send(200, { id: f.id });
      }
      const i = state.files.findIndex((f) => `/drive/v3/files/${f.id}` === u.pathname);
      if (i < 0) return send(404, { error: { code: 404, message: 'File not found.' } });
      // a file a test marks `outside` is one of the person's own: only the whole-Drive permission reaches it
      if (state.files[i].outside && !has(bearer(req), 'https://www.googleapis.com/auth/drive')) return send(404, { error: { code: 404, message: 'File not found.' } });
      if (req.method === 'GET' && q.get('fields') === 'spaces') return send(200, { spaces: [state.files[i].outside ? 'drive' : 'appDataFolder'] });
      if (req.method === 'GET' && q.get('alt') === 'media') return send(200, state.files[i].body, { 'content-type': 'application/octet-stream' });
      if (req.method === 'DELETE') { state.files.splice(i, 1); return send(204, ''); }
      return send(404, { error: { code: 404, message: 'File not found.' } });
    }

    if (u.pathname === '/v1/people/me/connections') {
      if (!bearer(req)) return send(401, { error: { code: 401, message: 'Invalid Credentials' } });
      if (req.method !== 'GET' || !has(bearer(req), 'https://www.googleapis.com/auth/contacts')) return send(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
      const from = Number(q.get('pageToken') || 0), page = state.people.slice(from, from + pageSize);
      return send(200, { connections: page, ...(from + pageSize < state.people.length ? { nextPageToken: String(from + pageSize) } : {}) });
    }

    if (u.pathname.startsWith('/gmail/v1/users/me/')) {
      if (!bearer(req)) return send(401, { error: { code: 401, message: 'Invalid Credentials' } });
      if (req.method !== 'GET' || !has(bearer(req), SCOPE, 'https://mail.google.com/')) return send(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
      const [kind, id] = u.pathname.slice('/gmail/v1/users/me/'.length).split('/');
      if (kind === 'profile') return send(200, { emailAddress: address });
      if (kind === 'messages' && !id) {
        const from = Number(q.get('pageToken') || 0), n = Math.min(Number(q.get('maxResults') || 100), pageSize), page = state.mail.slice(from, from + n);
        return send(200, { messages: page.map((m) => ({ id: m.id, threadId: m.id })), ...(from + n < state.mail.length ? { nextPageToken: String(from + n) } : {}) });
      }
      const m = state.mail.find((x) => x.id === id); if (!m) return send(404, { error: { code: 404, message: 'Requested entity was not found.' } });
      const base = { id: m.id, threadId: m.id, labelIds: ['INBOX', ...(m.unread ? ['UNREAD'] : [])], snippet: m.snippet, internalDate: String(m.at) };
      if (q.get('format') === 'raw') return send(200, { ...base, raw: b64url(m.raw) });
      return send(200, { ...base, payload: { headers: [{ name: 'From', value: m.from }, { name: 'Subject', value: m.subject }] } });
    }
    return send(404, { error: 'not found' });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/** what the person does at the consent page: follow it and press Allow (or Deny) -> the address the browser is sent back to */
export async function consent(authUrl, choice = 'allow') {
  const page = await fetch(authUrl);
  if (!page.ok) throw new Error(`the stand-in refused the sign-in: ${await page.text()}`);
  const u = new URL(authUrl); u.pathname = '/consent'; u.searchParams.set('choice', choice);
  return (await fetch(u, { redirect: 'manual' })).headers.get('location');
}
