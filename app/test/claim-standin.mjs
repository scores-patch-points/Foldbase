// Stand-ins for claiming a temporary account: a dashboard (sign-up, "are you human", confirmation link, claim button), the check itself on another
// site, and a webmail. NOT Cloudflare and not any mail provider: the pages are written here, so they show only that the pieces fit each other. What
// the real pages look like has not been seen. Each keeps a record of what was done to it, so a test can ask what the agent touched.
import crypto from 'node:crypto';
import { listen as serve } from './cloudflare-standin.mjs';

const id = () => crypto.randomBytes(12).toString('hex');
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const page = (body) => `<!doctype html><meta charset="utf-8"><title>stand-in</title><body style="font:16px system-ui;max-width:520px;margin:32px auto">${body}`;
const read = (req) => new Promise((res) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => res(new URLSearchParams(Buffer.concat(c).toString()))); });
const cookie = (req, name) => (req.headers.cookie || '').split('; ').find((x) => x.startsWith(`${name}=`))?.slice(name.length + 1) || '';
async function listen(host, handler) {
  const server = await serve(async (req, res) => {
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(body); };
    try { await handler(req, send, new URL(req.url, 'http://x')); } catch (e) { send(500, String(e)); }
  });
  const address = `${host}:${server.port}`;
  return { address, url: `http://${address}`, close: server.close };
}

/** `existing`: an account the person already has, so the claim is a sign-in and no mail is sent */
export async function claimStandin({ existing = null, now = () => Date.now() } = {}) {
  const record = { signUps: [], checksSolved: [], opened: [], searches: [], verified: [], claimed: [] };
  const claims = new Set(), tokens = new Set(), sessions = new Map(), accounts = new Map(), verify = new Map(), messages = [], mailSessions = new Set();
  if (existing) accounts.set(existing.email, { password: existing.password, verified: true });

  // the check lives on another site (localhost, while the dashboard is 127.0.0.1), as Cloudflare's does
  const check = await listen('localhost', async (req, send, u) => {
    if (u.pathname === '/solve' && req.method === 'POST') { const t = id(); tokens.add(t); record.checksSolved.push(now()); return send(200, t); }
    return send(200, `<!doctype html><meta charset="utf-8"><body style="margin:0"><button style="width:100%;height:60px" onclick="fetch('/solve',{method:'POST'}).then(r=>r.text()).then(t=>{this.textContent='Checked';parent.postMessage({check:t},'*')})">I am human</button>`);
  });

  const mail = (from, subject, links, { at = now(), signedBy = from.split('@')[1], name = 'Cloudflare' } = {}) => { const m = { id: id(), from, name, subject, links, at, signedBy }; messages.push(m); return m; };
  let dash = null;
  dash = await listen('127.0.0.1', async (req, send, u) => {
    const session = cookie(req, 'dash'), email = sessions.get(session), account = email && accounts.get(email);
    const go = (to, headers = {}) => send(303, '', { Location: to, ...headers });
    if (u.pathname === '/claim-preview') {
      const claim = u.searchParams.get('claimToken');
      if (!claims.has(claim)) return send(404, page('<h1>This link is not valid</h1>'));
      if (!account) {
        return send(200, page(`<h1>${existing ? 'Log in' : 'Sign up'} to keep your project</h1>
<form method="post" action="/sign-up"><input type="hidden" name="claim" value="${esc(claim)}">
<p><input type="email" name="email" autocomplete="email" required></p><p><input type="password" name="password" autocomplete="new-password" required></p>
<input type="hidden" name="cf-turnstile-response"><iframe src="${check.url}/widget" style="border:0;width:300px;height:64px"></iframe>
<p>By continuing you agree to the <a href="/terms" target="_blank" rel="noopener">terms</a>.</p><button type="submit">Continue</button></form>
<script>addEventListener('message', (e) => { if (e.origin === '${check.url}') document.querySelector('[name=cf-turnstile-response]').value = e.data.check; });</script>`));
      }
      if (!account.verified) return go('/check-your-email');
      return send(200, page(`<h1>Keep this project</h1><form method="post" action="/claim"><input type="hidden" name="claim" value="${esc(claim)}"><button type="submit">Claim account</button></form>`));
    }
    if (u.pathname === '/sign-up' && req.method === 'POST') {
      const f = await read(req), who = f.get('email'), password = f.get('password');
      if (!tokens.delete(f.get('cf-turnstile-response'))) return send(403, page('<h1>Show that you are human</h1>'));
      record.signUps.push({ email: who, password });
      const had = accounts.get(who), s = id();
      if (had && had.password !== password) return send(403, page('<h1>Wrong password</h1>'));
      sessions.set(s, who);
      if (!had) {
        accounts.set(who, { password, verified: false });
        const t = id(); verify.set(t, who);
        mail('noreply@notify.cloudflare.com', 'Verify your email address', [`${dash.url}/email-verification?token=${t}`]);
        mail('noreply@notify.cloudflare.com', 'Welcome', [`${dash.url}/help`, `${dash.url}/settings`], { at: now() + 1000 });   // genuine, newer, and not the one
      }
      return go(had ? `/claim-preview?claimToken=${f.get('claim')}` : '/check-your-email', { 'Set-Cookie': `dash=${s}; Path=/; HttpOnly` });
    }
    if (u.pathname === '/check-your-email') return send(200, page('<h1>Check your email</h1>'));
    if (u.pathname === '/email-verification') {
      const who = verify.get(u.searchParams.get('token'));
      if (!who) return send(404, page('<h1>That link has expired</h1>'));
      verify.delete(u.searchParams.get('token')); accounts.get(who).verified = true; record.verified.push(who);
      return send(200, page('<h1>Email verified</h1>'));
    }
    if (u.pathname === '/claim' && req.method === 'POST') {
      const f = await read(req);
      if (!account?.verified || !claims.delete(f.get('claim'))) return send(403, page('<h1>Not allowed</h1>'));
      record.claimed.push(email);
      return go('/claimed');
    }
    if (u.pathname === '/claimed') return send(200, page('<h1>It is yours</h1>'));
    return send(404, page('<h1>Not found</h1>'));
  });

  const webmail = await listen('127.0.0.1', async (req, send, u) => {
    const go = (to, headers = {}) => send(303, '', { Location: to, ...headers });
    if (u.pathname === '/login') {
      if (req.method === 'POST') { const f = await read(req); if (!f.get('password')) return send(403, page('<h1>No</h1>')); const s = id(); mailSessions.add(s); return go('/', { 'Set-Cookie': `mail=${s}; Path=/; HttpOnly` }); }
      return send(200, page('<h1>Your mail</h1><form method="post"><p><input type="email" name="email" required></p><p><input type="password" name="password" required></p><button type="submit">Sign in</button></form>'));
    }
    if (!mailSessions.has(cookie(req, 'mail'))) return go('/login');
    const rows = (list) => `<div data-signed-in></div><ul>${list.map((m) => `<li data-row><span data-from="${esc(m.from)}">${esc(m.name)}</span> <time datetime="${new Date(m.at).toISOString()}"></time> <a data-open href="/m/${m.id}">${esc(m.subject)}</a></li>`).join('')}</ul>`;
    if (u.pathname === '/') return send(200, page(`<h1>Inbox</h1>${rows(messages)}`));
    if (u.pathname === '/search') {
      const want = u.searchParams.get('from') || '';
      record.searches.push(want);
      return send(200, page(`<h1>Search</h1>${rows(messages.filter((m) => m.from.includes(want)))}`));   // loose, as real search is: lookalikes come up too
    }
    const m = messages.find((x) => u.pathname === `/m/${x.id}`);
    if (!m) return send(404, page('<h1>Not found</h1>'));
    record.opened.push(m.subject);
    return send(200, page(`<h1 data-subject>${esc(m.subject)}</h1><p>${esc(m.name)} &lt;${esc(m.from)}&gt; <span data-signed-by="${esc(m.signedBy)}">signed by ${esc(m.signedBy)}</span></p>
<div data-body>${m.links.map((l) => `<p><a href="${esc(l)}" target="_blank" rel="noopener">Open</a></p>`).join('')}</div>`));
  });

  // what is already in the mailbox, none of which may be opened
  mail('friend@example.org', 'Private: dinner on Friday', ['https://example.org/menu'], { name: 'A friend' });
  mail('noreply@cloudflare.com.account-check.example', 'Lookalike: verify your email', [`${dash.url.replace('127.0.0.1', 'localhost')}/steal`], { at: now() + 60_000 });
  mail('noreply@notify.cloudflare.com', 'Old: verify your email', [`${dash.url}/email-verification?token=old`], { at: now() - 86_400_000 });

  /** what the temporary account's answer would carry */
  const claim = () => { const t = id(); claims.add(t); return { url: `${dash.url}/claim-preview?claimToken=${t}`, expiresAt: new Date(now() + 3600_000).toISOString() }; };
  const rules = { linkHosts: [dash.address], senderDomains: ['cloudflare.com'], checkHosts: [check.address], verifyPath: null, claimedPath: '/claimed', allowHttp: true };
  const provider = { search: (sender) => `${webmail.url}/search?from=${encodeURIComponent(sender)}`, signedInMark: '[data-signed-in]', row: '[data-row]', from: ['[data-from]', 'data-from'], at: ['time', 'datetime'], link: 'a[data-open]', subject: '[data-subject]', signedBy: ['[data-signed-by]', 'data-signed-by'], body: '[data-body]' };
  return { record, rules, provider, claim, mail, dash, webmail, close: async () => { await Promise.all([dash.close(), check.close(), webmail.close()]); } };
}

