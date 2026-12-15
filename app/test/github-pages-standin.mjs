// A GitHub of this computer's own, for the website setup's tests: the pages a person meets (sign up, the key page, "new"), the part of the REST API that
// setup/github-site.mjs and site-hosts.mjs use, with git underneath held in memory, and the published sites. No network, no account, nothing real.
// It refuses what GitHub refuses as far as that is documented or was looked at: a key that covers only some places, an unconfirmed email, blobs in a place
// with no history. It is not GitHub: it shows the pieces fit and nothing about the real pages.
// (site-hosts-standin.mjs is one repository that already exists, for publishing. This one is a whole account, because setting up is what is tested here.)
//
//   const gh = await startGithubPages();
//   gh.person('ana');  const key = gh.key('ana');  gh.place('ana', 'website', { 'index.html': 'mine' });
//   await fetch2 = gh.fetch;   // a fetch that resolves api.github.com and *.github.io to it, and refuses everything else
import http from 'node:http';
import crypto from 'node:crypto';

const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex');
const alnum = (n) => [...crypto.randomBytes(n)].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'[b % 56]).join('');
const escHtml = (s) => String(s).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');

/** where a request for one of GitHub's addresses goes when GitHub is at `origin`, or null for anybody else's address. Also run inside the browser, so it uses nothing from outside itself. */
export function standInFor(origin, address) {
  const u = new URL(address);
  if (u.origin === 'https://api.github.com') return `${origin}/api${u.pathname}${u.search}`;
  if (u.origin === 'https://github.com') return `${origin}${u.pathname}${u.search}`;
  if (u.protocol === 'https:' && u.hostname.endsWith('.github.io')) return `${origin}/_pages/${u.hostname.slice(0, -'.github.io'.length)}${u.pathname}${u.search}`;
  return null;
}

export async function startGithubPages() {
  const people = new Map();   // login (lower) -> { login, id, email, verified, code }
  const places = new Map();   // owner/name (lower) -> place
  const keys = new Map();     // key -> { login, covers: 'all' | 'some' | 'public', only: Set of ids, may: { administration, contents, pages } }
  let nextId = 1000;
  const state = {
    auto: false,          // pages put into a switched-on site are served at once
    failBuild: false,     // GitHub's own build of the site goes wrong
    mayCreate: true,      // false: the key's permissions do not reach "make a new place" (GitHub's docs list that under a permission of its own)
    needsVerified: true,  // an unconfirmed email may not make places or keys
    rateLimited: false,
    requests: [],         // every API call: { method, path, auth, body }
    before: null,         // async (method, path, body) run before each API call is answered: a test's way of changing the world mid-run
    taken: new Set(['octocat']),
  };
  const slug = (owner, name) => `${owner}/${name}`.toLowerCase();
  const person = (login, { verified = true, email = `${login}@example.test` } = {}) => {
    const p = { login, id: nextId++, email, verified, code: '' };
    people.set(login.toLowerCase(), p);
    return p;
  };
  const key = (login, { covers = 'all', only = [], may = { administration: true, contents: true, pages: true } } = {}) => {
    const k = `github_pat_${alnum(22)}_${alnum(59)}`;
    keys.set(k, { login, covers, only: new Set(only.map((name) => places.get(slug(login, name))?.id)), may });
    return k;
  };

  /* ---- git, as much as is needed: blobs hold text as base64, a tree is a flat list, a branch is a name for a commit ---- */
  const make = (owner, name, { private: hidden = false } = {}) => {
    const r = { id: nextId++, owner: people.get(owner.toLowerCase()).login, name, private: hidden, default_branch: 'main', refs: new Map(), objects: new Map(), pages: null };
    places.set(slug(owner, name), r);
    return r;
  };
  const keep = (r, kind, data) => { const id = sha1(kind + JSON.stringify(data)); r.objects.set(id, data); return id; };
  const blobOf = (r, text) => keep(r, 'blob', Buffer.from(text).toString('base64'));
  const treeOf = (r, files) => keep(r, 'tree', Object.entries(files).map(([path, text]) => ({ path, type: 'blob', mode: '100644', sha: blobOf(r, text) })));
  const filesAt = (r, sha) => (sha ? Object.fromEntries(r.objects.get(r.objects.get(sha).tree).map((e) => [e.path, Buffer.from(r.objects.get(e.sha), 'base64').toString('utf8')])) : null);
  const moved = (r, branch) => {
    if (!r.pages || r.pages.source.branch !== branch) return;
    r.pages.status = 'building';
    if (state.auto) build();
  };
  /** GitHub builds what is waiting */
  function build() {
    for (const r of places.values()) if (r.pages && r.pages.status !== 'built') {
      if (state.failBuild) { r.pages.status = 'errored'; continue; }
      r.pages.status = 'built'; r.pages.served = filesAt(r, r.refs.get(r.pages.source.branch));
    }
  }
  /** put files on a branch as somebody working on GitHub directly would */
  const write = (owner, name, files, branch = 'main') => {
    const r = places.get(slug(owner, name)), head = r.refs.get(branch);
    r.refs.set(branch, keep(r, 'commit', { tree: treeOf(r, { ...(filesAt(r, head) || {}), ...files }), parents: head ? [head] : [], message: 'by hand', n: nextId++ }));
    moved(r, branch);
    return r;
  };
  /** a place that is there already. `online`: GitHub is already serving it as a website */
  const place = (owner, name, files = null, { online = false, branch = 'main', ...opts } = {}) => {
    const r = make(owner, name, opts);
    if (files) write(owner, name, files, branch);
    if (online) r.pages = { source: { branch, path: '/' }, build_type: 'legacy', status: 'built', served: filesAt(r, r.refs.get(branch)) };
    return r;
  };

  let origin = '';
  const about = (r) => ({ id: r.id, name: r.name, full_name: `${r.owner}/${r.name}`, owner: { login: r.owner }, private: r.private, fork: false, archived: false, default_branch: r.default_branch });
  const pagesAbout = (r) => ({ html_url: `https://${r.owner.toLowerCase()}.github.io/${r.name.toLowerCase() === `${r.owner.toLowerCase()}.github.io` ? '' : `${r.name}/`}`, status: r.pages.status === 'new' ? null : r.pages.status, cname: null, build_type: r.pages.build_type, source: r.pages.source, https_enforced: true });
  const covers = (k, r) => k.login.toLowerCase() === r.owner.toLowerCase() && (k.covers === 'all' || (k.covers === 'some' && k.only.has(r.id)));
  const mayWrite = (k, r, what) => covers(k, r) && what.every((w) => k.may[w]);

  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Retry-After, X-RateLimit-Remaining', 'content-type': 'application/json', ...headers });
    res.end(body === null ? '' : JSON.stringify(body));
  };
  const no = (res, status, message, headers) => json(res, status, { message }, headers);
  const denied = (res) => no(res, 403, 'Resource not accessible by personal access token');

  async function api(req, res, path, query, body) {
    const auth = String(req.headers.authorization || ''), method = req.method;
    state.requests.push({ method, path, auth, body });
    if (state.before) await state.before(method, path, body);
    if (state.rateLimited) return no(res, 403, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0' });
    const k = keys.get(auth.startsWith('Bearer ') ? auth.slice(7) : '');
    if (!k) return no(res, 401, 'Bad credentials');
    const me = people.get(k.login.toLowerCase());
    if (method === 'GET' && path === '/user') return json(res, 200, { login: me.login, id: me.id });
    if (method === 'POST' && path === '/user/repos') {
      if (state.needsVerified && !me.verified) return no(res, 403, 'At least one email address must be verified to do that.');
      if (!state.mayCreate || k.covers !== 'all' || !k.may.administration) return denied(res);
      if (places.has(slug(me.login, body.name))) return no(res, 422, 'Repository creation failed.');
      return json(res, 201, about(make(me.login, body.name, { private: !!body.private })));
    }
    const parts = path.split('/');
    if (parts[1] !== 'repos') return no(res, 404, 'Not Found');
    const r = places.get(slug(decodeURIComponent(parts[2] || ''), decodeURIComponent(parts[3] || '')));
    if (!r || (r.private && !covers(k, r))) return no(res, 404, 'Not Found');
    const at = parts.slice(4).join('/');
    if (method === 'GET' && !at) return json(res, 200, about(r));
    if (method === 'GET' && at === 'branches') return json(res, 200, [...r.refs.keys()].slice(0, Number(query.get('per_page')) || 30).map((name) => ({ name })));
    if (method === 'GET' && at.startsWith('git/ref/heads/')) {
      if (!r.refs.size) return no(res, 409, 'Git Repository is empty.');
      const sha = r.refs.get(decodeURIComponent(at.slice(14)));
      return sha ? json(res, 200, { object: { sha } }) : no(res, 404, 'Not Found');
    }
    if (method === 'GET' && at.startsWith('git/commits/')) {
      const c = r.objects.get(at.slice(12));
      return c ? json(res, 200, { sha: at.slice(12), tree: { sha: c.tree }, parents: c.parents }) : no(res, 404, 'Not Found');
    }
    if (method === 'GET' && at.startsWith('git/trees/')) {
      const t = r.objects.get(at.slice(10));
      return t ? json(res, 200, { sha: at.slice(10), tree: t }) : no(res, 404, 'Not Found');
    }
    if (method === 'GET' && at.startsWith('git/blobs/')) {
      const b = r.objects.get(at.slice(10));
      return b != null ? json(res, 200, { content: b, encoding: 'base64' }) : no(res, 404, 'Not Found');
    }
    const writes = () => (mayWrite(k, r, ['contents']) ? (state.needsVerified && !me.verified ? 'At least one email address must be verified to do that.' : '') : 'Resource not accessible by personal access token');
    if (method === 'PUT' && at.startsWith('contents/')) {
      if (writes()) return no(res, 403, writes());
      if (r.refs.size) return no(res, 422, 'the stand-in only takes a first file this way');
      r.refs.set(r.default_branch, keep(r, 'commit', { tree: treeOf(r, { [at.slice(9)]: Buffer.from(body.content, 'base64').toString('utf8') }), parents: [], message: body.message, author: body.author || { name: me.login, email: me.email }, committer: body.committer || { name: me.login, email: me.email } }));
      return json(res, 201, {});
    }
    if (method === 'POST' && at === 'git/blobs') {
      if (writes()) return no(res, 403, writes());
      if (!r.refs.size) return no(res, 409, 'Git Repository is empty.');
      return json(res, 201, { sha: keep(r, 'blob', body.content) });
    }
    if (method === 'POST' && at === 'git/trees') {
      if (writes()) return no(res, 403, writes());
      if (body.tree.some((e) => !r.objects.has(e.sha))) return no(res, 422, 'GitRPC::BadObjectState');
      return json(res, 201, { sha: keep(r, 'tree', body.tree) });
    }
    if (method === 'POST' && at === 'git/commits') {
      if (writes()) return no(res, 403, writes());
      return json(res, 201, { sha: keep(r, 'commit', { tree: body.tree, parents: body.parents, message: body.message, author: body.author || { name: me.login, email: me.email }, committer: body.committer || { name: me.login, email: me.email } }) });
    }
    if (method === 'POST' && at === 'git/refs') {
      if (writes()) return no(res, 403, writes());
      const b = body.ref.slice('refs/heads/'.length);
      if (r.refs.has(b)) return no(res, 422, 'Reference already exists');
      r.refs.set(b, body.sha);
      moved(r, b);
      return json(res, 201, {});
    }
    if (method === 'PATCH' && at.startsWith('git/refs/heads/')) {
      if (writes()) return no(res, 403, writes());
      const b = at.slice(15), head = r.refs.get(b), c = r.objects.get(body.sha);
      if (!head || !c) return no(res, 422, 'Reference does not exist');
      if (!body.force && !c.parents.includes(head)) return no(res, 422, 'Update is not a fast forward');
      r.refs.set(b, body.sha);
      moved(r, b);
      return json(res, 200, {});
    }
    if (at === 'pages') {
      if (method === 'GET') return r.pages ? json(res, 200, pagesAbout(r)) : no(res, 404, 'Not Found');
      if (!mayWrite(k, r, ['pages', 'administration'])) return denied(res);
      if (method === 'POST') {
        if (r.pages) return no(res, 409, 'GitHub Pages is already enabled.');
        if (!r.refs.has(body.source?.branch)) return no(res, 422, 'The branch must exist before GitHub Pages can be built.');
        r.pages = { source: body.source, build_type: body.build_type, status: 'new', served: null };
        if (state.auto) build();
        return json(res, 201, pagesAbout(r));
      }
      if (method === 'PUT') {
        if (!r.pages) return no(res, 404, 'Not Found');
        if (body.source) { r.pages.source = body.source; r.pages.build_type = body.build_type; moved(r, body.source.branch); }
        return json(res, 204, null);
      }
    }
    if (method === 'GET' && at === 'pages/builds/latest') return r.pages ? json(res, 200, { status: r.pages.status === 'new' ? 'queued' : r.pages.status }) : no(res, 404, 'Not Found');
    return no(res, 404, `the stand-in has no ${method} ${path}`);
  }

  /* ---- the websites themselves, as a visitor gets them. A request arrives as /_pages/<owner>/<path> ---- */
  function visit(res, path) {
    const parts = path.split('/').slice(2).map(decodeURIComponent), owner = parts.shift() || '';
    let r = parts.length > 1 ? places.get(slug(owner, parts[0])) : null, file;
    if (r?.pages?.served && r.name.toLowerCase() !== `${owner}.github.io`) file = parts.slice(1).join('/') || 'index.html';
    else { r = places.get(slug(owner, `${owner}.github.io`)); file = parts.join('/') || 'index.html'; }
    const text = r?.pages?.served?.[file];
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    if (text == null) { res.writeHead(404, { ...headers, 'content-type': 'text/html; charset=utf-8' }); return res.end('<!doctype html><title>Site not found</title><h1>404</h1>'); }
    res.writeHead(200, { ...headers, 'content-type': file.endsWith('.json') ? 'application/json' : file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
    res.end(text);
  }

  /* ---- the pages a person meets. Who is signed in is a cookie. ---- */
  const html = (res, title, body, headers = {}) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers });
    res.end(`<!doctype html><meta charset="utf-8"><title>${escHtml(title)} · stand-in GitHub</title><style>body{font:16px/1.5 system-ui;max-width:34rem;margin:3rem auto;padding:0 1rem}label{display:block;margin:.6rem 0}input[type=text],input[type=email],input[type=password]{display:block;width:100%;padding:.5rem;box-sizing:border-box}button{padding:.5rem 1rem;background:#1f883d;color:#fff;border:0;border-radius:6px;margin-top:1rem}.no{color:#b42318}code{word-break:break-all}</style><h1>${escHtml(title)}</h1>${body}`);
  };
  const cookieFor = (p) => ({ 'set-cookie': `standin_person=${encodeURIComponent(p.login)}; Path=/; HttpOnly` });
  const signedIn = (req) => {
    for (const c of String(req.headers.cookie || '').split(';')) { const [n, v] = c.trim().split('='); if (n === 'standin_person') return people.get(decodeURIComponent(v).toLowerCase()) || null; }
    return null;
  };
  function web(req, res, u, form) {
    const me = signedIn(req), path = u.pathname;
    if (path === '/signup') {
      const ask = (say = '') => html(res, 'Sign up', `${say ? `<p class="no" id="say">${escHtml(say)}</p>` : ''}<form method="post"><label>Email<input type="email" name="email" required value="${escHtml(form?.get('email') || '')}"></label><label>Password<input type="password" name="password" required></label><label>Username<input type="text" name="username" required></label><label><input type="checkbox" name="human" required> I am not a robot</label><button>Create account</button></form>`);
      if (req.method !== 'POST') return ask();
      const login = String(form.get('username') || '');
      if (state.taken.has(login.toLowerCase()) || people.has(login.toLowerCase())) return ask(`Username ${login} is not available.`);
      if (!form.get('human')) return ask('Please complete the check.');
      const p = person(login, { verified: false, email: String(form.get('email')) });
      p.code = String(crypto.randomInt(100000, 999999));
      return html(res, 'Confirm your email', `<p>We sent a code to ${escHtml(p.email)}.</p><form method="post" action="/verify"><input type="hidden" name="login" value="${escHtml(login)}"><label>Code<input type="text" name="code" required></label><button>Confirm</button></form>`, cookieFor(p));
    }
    if (path === '/verify' && req.method === 'POST') {
      const p = people.get(String(form.get('login')).toLowerCase());
      if (!p || p.code !== String(form.get('code')).trim()) return html(res, 'Confirm your email', '<p class="no">That code is not right.</p>');
      p.verified = true;
      return html(res, 'Welcome', `<p id="welcome">Signed in as ${escHtml(p.login)}.</p>`, cookieFor(p));
    }
    if (path === '/settings/personal-access-tokens/new') {
      if (!me) return html(res, 'Sign in', '<p>Sign in first.</p>');
      if (state.needsVerified && !me.verified) return html(res, 'Verify your email', '<p id="unverified">Verify your email address first.</p>');
      const q = req.method === 'POST' ? form : u.searchParams, chosen = String(form?.get('covers') || 'public');
      if (req.method !== 'POST') {
        const only = [...places.values()].filter((r) => r.owner === me.login).map((r) => `<label><input type="checkbox" name="only" value="${escHtml(r.name)}"> ${escHtml(r.name)}</label>`).join('');
        return html(res, 'New fine-grained personal access token', `<form method="post"><label>Token name<input type="text" name="name" value="${escHtml(q.get('name') || '')}"></label><p id="description">${escHtml(q.get('description') || '')}</p><p>Expires in <b id="days">${escHtml(q.get('expires_in') || '30')}</b> days</p><h3>Repository access</h3><label><input type="radio" name="covers" value="public" checked> Public repositories</label><label><input type="radio" name="covers" value="all"> All repositories</label><label><input type="radio" name="covers" value="some"> Only select repositories</label>${only}<h3>Permissions</h3>${['administration', 'contents', 'pages'].map((p) => `<label><input type="checkbox" name="${p}" value="write"${q.get(p) === 'write' ? ' checked' : ''}> ${p}: read and write</label>`).join('')}<button id="generate">Generate token</button></form>`);
      }
      if (!form.get('confirmed')) {
        const hidden = [...form.entries()].map(([n, v]) => `<input type="hidden" name="${escHtml(n)}" value="${escHtml(v)}">`).join('');
        return html(res, 'Generate this token?', `<form method="post">${hidden}<input type="hidden" name="confirmed" value="1"><button id="confirm">Generate token</button></form>`);
      }
      const made = key(me.login, { covers: chosen === 'all' || chosen === 'some' ? chosen : 'public', only: form.getAll('only'), may: { administration: form.get('administration') === 'write', contents: form.get('contents') === 'write', pages: form.get('pages') === 'write' } });
      return html(res, 'Your new token', `<p>Copy it now. You won’t be able to see it again.</p><code id="key">${made}</code><br><button type="button" id="copy">Copy</button>`);
    }
    if (path === '/settings/personal-access-tokens') return html(res, 'Fine-grained tokens', '<p>Your tokens.</p>');
    if (path === '/new') {
      if (!me) return html(res, 'Sign in', '<p>Sign in first.</p>');
      if (req.method !== 'POST') return html(res, 'Create a new repository', `<form method="post"><label>Repository name<input type="text" name="name" value="${escHtml(u.searchParams.get('name') || '')}"></label><button id="create">Create repository</button></form>`);
      if (!places.has(slug(me.login, form.get('name')))) make(me.login, String(form.get('name')));
      return html(res, 'Quick setup', '<p id="made">Created.</p>');
    }
    res.writeHead(404); res.end('not found');
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-private-network': 'true' }); return res.end(); }
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      try {
        if (u.pathname.startsWith('/api/')) return await api(req, res, u.pathname.slice(4), u.searchParams, raw ? JSON.parse(raw) : null);
        if (u.pathname.startsWith('/_pages/')) return visit(res, u.pathname);
        return web(req, res, u, req.method === 'POST' ? new URLSearchParams(raw) : null);
      } catch (e) { json(res, 500, { message: String(e && e.stack || e) }); }
    });
  });
  server.keepAliveTimeout = 1;
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${server.address().port}`;

  return {
    url: origin, state, person, key, place, write, build,
    /** fetch, on an internet where GitHub is here and nobody else is */
    fetch: (url, init) => {
      const to = standInFor(origin, String(url));
      if (!to) return Promise.reject(new TypeError(`nothing else is reachable from a test: ${url}`));
      return fetch(to, init);
    },
    /** what a branch holds now, as { path: text }; null when there is no such branch */
    files: (owner, name, branch = 'gh-pages') => { const r = places.get(slug(owner, name)); return r ? filesAt(r, r.refs.get(branch)) : null; },
    /** everything a place has ever been given, as text, for looking for what should not be there */
    everything: (owner, name) => { const r = places.get(slug(owner, name)); return r ? [...r.objects.values()].map((o) => (typeof o === 'string' ? Buffer.from(o, 'base64').toString('utf8') : JSON.stringify(o))).join('\n') : ''; },
    info: (owner, name) => places.get(slug(owner, name)) || null,
    names: (owner) => [...places.values()].filter((r) => r.owner.toLowerCase() === owner.toLowerCase()).map((r) => r.name).sort(),
    revoke: (k) => keys.delete(k),
    verify: (login) => { people.get(login.toLowerCase()).verified = true; },
    codeFor: (login) => people.get(login.toLowerCase())?.code,
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }),
  };
}
