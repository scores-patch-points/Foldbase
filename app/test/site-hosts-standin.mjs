// site-hosts-standin.mjs: GitHub and Codeberg as far as publishing a website needs them, on this computer, for tests. Each is two real HTTP servers, its API
// and what it serves to the public, and either can be switched off. They answer other origins the way the real ones are said to (PUBLISHING.md, sources).
// internet() is a fetch that resolves the real addresses to them, and nothing else: a request anywhere else fails and is on record.
import http from 'node:http';
import { createHash } from 'node:crypto';

const sha = (x) => createHash('sha1').update(x).digest('hex');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };
const typeOf = (name) => TYPES[name.slice(name.lastIndexOf('.'))] || 'application/octet-stream';
const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
const bodyOf = async (req) => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : null; };
const reply = (res, status, json) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(json === undefined ? '' : JSON.stringify(json)); };
// what GitHub's documentation lists as allowed on a preflight. A header of our own that is not here would be refused by a browser.
const PREFLIGHT = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE', 'access-control-allow-headers': 'Authorization, Content-Type, If-Match, If-Modified-Since, If-None-Match, If-Unmodified-Since, X-Requested-With' };

function twoServers(api, pages) {
  const state = { down: false };
  const guard = (handler) => (req, res) => {
    if (state.down) return req.socket.destroy();
    if (req.method === 'OPTIONS') { res.writeHead(204, PREFLIGHT); return res.end(); }
    Promise.resolve(handler(req, res)).catch((e) => reply(res, 500, { message: String(e && e.stack || e) }));
  };
  const a = http.createServer(guard(api)), p = http.createServer(guard(pages));
  a.keepAliveTimeout = p.keepAliveTimeout = 1;
  return {
    async start() { this.api = await listen(a); this.pages = await listen(p); return this; },
    off() { state.down = true; a.closeAllConnections(); p.closeAllConnections(); },
    on() { state.down = false; },
    close() { a.closeAllConnections(); p.closeAllConnections(); a.close(); p.close(); },
  };
}
function serve(res, files, name) {
  const file = [name || 'index.html', `${name}.html`].find((f) => files && files.has(f));
  if (!file) { res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' }); return res.end('<p>There is no site here.</p>'); }
  res.writeHead(200, { 'content-type': typeOf(file), 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
  res.end(files.get(file));
}
/** a public request arrives as /<host name>/<path> */
function askedFor(req) {
  const u = new URL(req.url, 'http://x'), parts = u.pathname.split('/').slice(1);
  return { host: parts[0], path: decodeURIComponent(`/${parts.slice(1).join('/')}`) };
}

export function github({ owner = 'alice', repo = 'garden', token = 'github_pat_standin', files = { 'README.md': 'hello' }, isPrivate = false } = {}) {
  const objects = new Map(), refs = new Map();
  const keep = (kind, data) => { const id = sha(kind + JSON.stringify(data)); objects.set(id, data); return id; };
  const commitOf = (map, parents = []) => keep('commit', { tree: keep('tree', Object.entries(map).map(([path, text]) => ({ path, type: 'blob', mode: '100644', sha: keep('blob', Buffer.from(text).toString('base64')) }))), parents });
  if (files) refs.set('main', commitOf(files));
  const root = `/repos/${owner}/${repo}`, asked = [];
  const api = async (req, res) => {
    const u = new URL(req.url, 'http://x');
    asked.push(`${req.method} ${u.pathname}`);
    if (req.headers.authorization !== `Bearer ${token}`) return reply(res, 401, { message: 'Bad credentials' });
    if (!u.pathname.startsWith(root)) return reply(res, 404, { message: 'Not Found' });
    const path = u.pathname.slice(root.length), body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await bodyOf(req) : null;
    if (req.method === 'GET' && path === '') return reply(res, 200, { name: repo, private: isPrivate, owner: { login: owner }, default_branch: 'main' });
    if (req.method === 'GET' && path.startsWith('/git/ref/heads/')) {
      if (!refs.size) return reply(res, 409, { message: 'Git Repository is empty.' });
      const at = refs.get(path.slice(15));
      return at ? reply(res, 200, { object: { sha: at } }) : reply(res, 404, { message: 'Not Found' });
    }
    if (req.method === 'GET' && path.startsWith('/git/commits/')) { const c = objects.get(path.slice(13)); return c ? reply(res, 200, { tree: { sha: c.tree }, parents: c.parents }) : reply(res, 404); }
    if (req.method === 'GET' && path.startsWith('/git/trees/')) return reply(res, 200, { tree: objects.get(path.slice(11)) });
    if (req.method === 'GET' && path.startsWith('/git/blobs/')) return reply(res, 200, { content: objects.get(path.slice(11)), encoding: 'base64' });
    if (req.method === 'PUT' && path.startsWith('/contents/')) {
      if (refs.size) return reply(res, 422, { message: 'the stand-in only takes a first file' });
      refs.set('main', commitOf({ [path.slice(10)]: Buffer.from(body.content, 'base64').toString() }));
      return reply(res, 201, {});
    }
    if (req.method === 'POST' && path === '/git/blobs') return refs.size ? reply(res, 201, { sha: keep('blob', body.content) }) : reply(res, 409, { message: 'Git Repository is empty.' });
    if (req.method === 'POST' && path === '/git/trees') return body.base_tree ? reply(res, 422, { message: 'a website replaces the whole tree' }) : reply(res, 201, { sha: keep('tree', body.tree) });
    if (req.method === 'POST' && path === '/git/commits') return reply(res, 201, { sha: keep('commit', { tree: body.tree, parents: body.parents, author: body.author, committer: body.committer, message: body.message }) });
    if (req.method === 'POST' && path === '/git/refs') { refs.set(body.ref.slice(11), body.sha); return reply(res, 201, {}); }
    if (req.method === 'PATCH' && path.startsWith('/git/refs/heads/')) {
      if (!body.force) return reply(res, 422, { message: 'Update is not a fast forward' });
      refs.set(path.slice(16), body.sha); return reply(res, 200, {});
    }
    return reply(res, 404, { message: `the stand-in has no ${req.method} ${path}` });
  };
  const filesOn = (branch) => {
    const at = refs.get(branch);
    return at ? new Map(objects.get(objects.get(at).tree).map((e) => [e.path, Buffer.from(objects.get(e.sha), 'base64')])) : null;
  };
  const tampered = new Map();
  const published = () => { const f = filesOn('gh-pages'); if (f) for (const [k, v] of tampered) f.set(k, Buffer.from(v)); return f; };
  const pages = (req, res) => {
    const { host, path } = askedFor(req), f = published(), domain = f && f.get('CNAME') && f.get('CNAME').toString().trim();
    const folder = `/${repo}/`;
    if (domain && host === domain) return serve(res, f, path.slice(1));
    if (host === `${owner.toLowerCase()}.github.io` && path.startsWith(folder)) {
      if (domain) { res.writeHead(301, { location: `https://${domain}/${path.slice(folder.length)}`, 'access-control-allow-origin': '*' }); return res.end(); }
      return serve(res, f, path.slice(folder.length));
    }
    return serve(res, null, '');
  };
  return Object.assign(twoServers(api, pages), {
    owner, repo, token, asked, refs, objects, commitOf,
    files: published,
    tamper(name, text) { tampered.set(name, text); },
    head: () => objects.get(refs.get('gh-pages')),
  });
}

export function codeberg({ owner = 'alice', repo = 'garden', token = 'codeberg-standin-token', files = { 'README.md': 'hello' }, hooksAllowed = true, isPrivate = false } = {}) {
  const branches = new Map(), trees = new Map(), hooks = [], deployed = new Map(), history = [];
  const commit = (branch, map) => { const id = sha(`${branch}${history.length}${JSON.stringify([...map])}`); trees.set(id, new Map(map)); branches.set(branch, id); history.push(id); return id; };
  if (files) commit('main', new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)])));
  const root = `/api/v1/repos/${owner}/${repo}`, asked = [];
  const api = async (req, res) => {
    const u = new URL(req.url, 'http://x');
    asked.push(`${req.method} ${u.pathname}`);
    if (req.headers.authorization !== `token ${token}`) return reply(res, 401, { message: 'token is required' });
    if (!u.pathname.startsWith(root)) return reply(res, 404, { message: 'Not Found' });
    const path = u.pathname.slice(root.length), body = req.method === 'POST' ? await bodyOf(req) : null;
    if (req.method === 'GET' && path === '') return reply(res, 200, { name: repo, private: isPrivate, empty: !branches.size, owner: { login: owner }, default_branch: 'main' });
    if (req.method === 'GET' && path.startsWith('/branches/')) {
      const id = branches.get(path.slice(10));
      return id ? reply(res, 200, { commit: { id } }) : reply(res, 404, { message: 'branch does not exist' });
    }
    if (req.method === 'GET' && path.startsWith('/git/trees/')) return reply(res, 200, { truncated: false, tree: [...trees.get(path.slice(11))].map(([p, b]) => ({ path: p, type: 'blob', sha: sha(b) })) });
    if (req.method === 'GET' && path.startsWith('/contents/')) {
      const b = trees.get(branches.get(u.searchParams.get('ref'))).get(path.slice(10));
      return b ? reply(res, 200, { content: b.toString('base64'), encoding: 'base64' }) : reply(res, 404);
    }
    if (path === '/hooks') {
      if (!hooksAllowed) return reply(res, 403, { message: 'token does not have the scope' });
      if (req.method === 'GET') return reply(res, 200, hooks);
      hooks.push(body);
      return reply(res, 201, body);
    }
    if (req.method === 'POST' && path === '/contents') {
      const from = body.branch ? trees.get(branches.get(body.branch)) : new Map();
      if (!from || (!body.branch && branches.size)) return reply(res, 404, { message: 'branch does not exist' });
      const next = new Map(from);
      for (const op of body.files) {
        const has = next.get(op.path);
        if (op.operation === 'create' && has) return reply(res, 422, { message: `file already exists: ${op.path}` });
        if (op.operation !== 'create' && (!has || sha(has) !== op.sha)) return reply(res, 409, { message: `sha does not match: ${op.path}` });
        if (op.operation === 'delete') next.delete(op.path); else next.set(op.path, Buffer.from(op.content, 'base64'));
      }
      const to = body.new_branch || body.branch;
      commit(to, next);
      // Codeberg Pages: a push to the branch tells each webhook's address to serve what is on it
      for (const h of hooks) if (h.active !== false && h.branch_filter === to) deployed.set(h.config.url, new Map(next));
      return reply(res, 201, {});
    }
    return reply(res, 404, { message: `the stand-in has no ${req.method} ${path}` });
  };
  const pages = (req, res) => {
    const { host, path } = askedFor(req), at = `https://${host}${path}`;
    const found = [...deployed].filter(([url]) => at.startsWith(url)).sort((a, b) => b[0].length - a[0].length)[0];
    return found ? serve(res, found[1], at.slice(found[0].length)) : serve(res, null, '');
  };
  return Object.assign(twoServers(api, pages), {
    owner, repo, token, asked, hooks, deployed, branches,
    files: () => (branches.has('pages') ? trees.get(branches.get('pages')) : null),
    tamper(url, name, text) { deployed.get(url).set(name, Buffer.from(text)); },
    /** someone adds the webhook by hand, in Codeberg's own settings */
    addHook(url) { hooks.push({ type: 'git-pages', config: { url }, branch_filter: 'pages', active: true }); if (branches.has('pages')) deployed.set(url, new Map(trees.get(branches.get('pages')))); },
  });
}

/** fetch, with the real addresses resolved to the stand-ins. `dns` says which stand-in a person's own domain points at. */
export function internet({ github: gh, codeberg: cb }) {
  const asked = [], dns = new Map();
  const go = async (input, init = {}) => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    asked.push({ url: u.href, origin: u.origin, method: init.method || 'GET', headers: { ...(init.headers || {}) }, body: init.body });
    const rest = `${u.pathname}${u.search}`;
    let to = null;
    if (u.origin === 'https://api.github.com') to = gh.api + rest;
    else if (u.origin === 'https://codeberg.org' && u.pathname.startsWith('/api/v1/')) to = cb.api + rest;
    else if (u.protocol === 'https:' && u.hostname.endsWith('.github.io')) to = `${gh.pages}/${u.hostname}${rest}`;
    else if (u.protocol === 'https:' && u.hostname.endsWith('.codeberg.page')) to = `${cb.pages}/${u.hostname}${rest}`;
    else if (u.protocol === 'https:' && dns.has(u.hostname)) to = `${dns.get(u.hostname).pages}/${u.hostname}${rest}`;
    if (!to) throw new TypeError(`nothing answers at ${u.origin}`);
    return fetch(to, { ...init, redirect: 'manual' });
  };
  return { fetch: go, asked, dns };
}
