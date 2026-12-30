// site-hosts.mjs: the places a person can put their website. GitHub and Codeberg are spoken to from the page itself, with a token of theirs for one repository;
// IPFS (no account) through the desktop app, which runs it (public-ipfs.mjs, handed in as `ipfs`). People without IPFS read it through a public gateway, which serves the page and so is trusted not to change it.
// `own` is a server of the person's (site-server.mjs, deploy/site): no token, it takes what the website's key has signed.
// There is nothing between the browser and the host: api.github.com and codeberg.org both answer a web page on any origin.
//   GitHub     its REST API documents CORS from any origin. Contents read/write on one repository is the whole permission; Pages is turned on once, by hand.
//   Codeberg   its Forgejo API has CORS on, with Authorization allowed, and a token can be limited to one repository. Codeberg Pages (git-pages) serves
//              the `pages` branch when a webhook tells it to, and answers other origins' reads with Access-Control-Allow-Origin: *.
// PUBLISHING.md says which of this is documented, which is read from source, and that none of it has run against the real services yet.
import { LIST } from './site-bundle.mjs';

export const HOSTS = {
  github: { name: 'GitHub', api: 'https://api.github.com', web: 'https://github.com', branch: 'gh-pages' },
  codeberg: { name: 'Codeberg', api: 'https://codeberg.org/api/v1', web: 'https://codeberg.org', branch: 'pages' },
  own: { name: 'Your server' },
  ipfs: { name: 'IPFS' },
};
/** the ones a domain can point at: a gateway holds no certificate for anybody's domain */
export const DOMAIN_KINDS = ['github', 'codeberg'];
export const KINDS = Object.keys(HOSTS);

export const links = {
  github: {
    repo: 'https://github.com/new?visibility=public',
    // GitHub fills its form in from these; the person still picks the one repository there
    token: 'https://github.com/settings/personal-access-tokens/new?name=My+website&description=Publishes+one+website&expires_in=366&contents=write',
    pages: ({ owner, repo }) => `https://github.com/${owner}/${repo}/settings/pages`,
    prove: 'https://github.com/settings/pages',
  },
  codeberg: {
    repo: 'https://codeberg.org/repo/create',
    token: 'https://codeberg.org/user/settings/applications',
    hooks: ({ owner, repo }) => `https://codeberg.org/${owner}/${repo}/settings/hooks`,
  },
};

const PART = /^[A-Za-z0-9._-]+$/;   // regex-ok: the characters of a repository or account name
/** what a person typed (owner/repo, or the repository's address) -> { owner, repo } or { error } */
export function parseRepo(kind, typed) {
  const web = `${HOSTS[kind].web}/`;
  let s = String(typed ?? '').trim();
  if (s.toLowerCase().startsWith(web)) s = s.slice(web.length);
  while (s.endsWith('/')) s = s.slice(0, -1);
  if (s.endsWith('.git')) s = s.slice(0, -4);
  const parts = s.split('/');
  if (parts.length !== 2 || !parts.every((p) => PART.test(p) && p !== '.' && p !== '..')) return { error: 'Type it like yourname/website.' };
  const [owner, repo] = parts, name = repo.toLowerCase();
  // a person's top-level site owns their whole address, every other site of theirs included: the website gets a folder of its own instead
  if ((kind === 'github' && name === `${owner.toLowerCase()}.github.io`) || (kind === 'codeberg' && name === 'pages')) return { error: 'That repository is your whole address. Make a new one for this website.' };
  return { owner, repo };
}
/** the address of a person's own server as typed -> { url, host } or { error }. https, except on this computer */
export function parseServer(typed) {
  const s = String(typed ?? '').trim(), bad = { error: 'Type its address, like garden.example.org.' }; if (!s) return bad;
  let u; try { u = new URL(s.includes('://') ? s : `https://${s}`); } catch { return bad; }
  const near = ['localhost', '127.0.0.1'].includes(u.hostname); if (u.protocol !== 'https:' && !(near && u.protocol === 'http:')) return { error: 'The address has to start with https.' };
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password || !(near || u.hostname.includes('.'))) return bad; return { url: u.href, host: u.hostname };
}
/** the line to paste on it. `front`: 'cloudflare', or the domain, for which Caddy is set up. `from`: where this app is published, whose installer it is */
export const serverLine = (pub, front, from) => `curl -fsSL ${from}/deploy/site/install.sh | sudo SITE_FROM=${from} bash -s -- ${pub} ${front}`;
async function ownCall(conf, path, init, go) {
  try { return await go(`${conf.url}${path}`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(WAIT), ...init }); } catch { throw new HostError('Your server did not answer.', 'down'); }
}
/** what a person pasted -> { token } or { error } */
export function checkToken(kind, typed) {
  const token = String(typed ?? '').trim();
  if (!token) return { error: 'Paste the token.' };
  if (kind === 'github' && !token.startsWith('github_pat_')) return { error: 'That kind of token can open all your repositories. Make a fine-grained one, for this repository only.' };
  return { token };
}

/** where a host serves a repository's website when no domain is involved */
export const homeOf = (kind, { owner, repo, name, url }) => (kind === 'own' ? url : kind === 'ipfs' ? `https://${name}.ipns.dweb.link/` : `https://${owner.toLowerCase()}.${kind === 'github' ? 'github.io' : 'codeberg.page'}/${repo}/`);

/* ---- DNS: what to type at a registrar. From GitHub's and Codeberg's own documentation, read 2026-12-15 ---- */
const ADDRESSES = {
  github: {
    A: ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'],
    AAAA: ['2606:50c0:8000::153', '2606:50c0:8001::153', '2606:50c0:8002::153', '2606:50c0:8003::153'],
  },
  codeberg: { A: ['217.197.84.141'], AAAA: ['2a0a:4580:103f:c0de::2'] },
};
/**
 * The records that point `domain` at this host: { records: [{ type, name, value }], whole }.
 * A name of two parts is a whole domain (addresses); a longer one is usually a subdomain (CNAME), but example.co.uk is a whole domain too, so
 * for three parts `whole` holds the other answer.
 */
export function dnsRecords(kind, domain, conf) {
  const at = ADDRESSES[kind], name = (type) => (value) => ({ type, name: domain, value });
  const proof = kind === 'codeberg' ? [{ type: 'TXT', name: `_git-pages-repository.${domain}`, value: `https://codeberg.org/${conf.owner}/${conf.repo}.git` }] : [];
  const addresses = [...at.A.map(name('A')), ...at.AAAA.map(name('AAAA')), ...proof], parts = domain.split('.').length;
  if (parts < 3) return { records: addresses, whole: null };
  return { records: [name('CNAME')(kind === 'github' ? `${conf.owner.toLowerCase()}.github.io` : 'codeberg.page'), ...proof], whole: parts === 3 ? addresses : null };
}

/* ---- speaking to a host ---- */
export class HostError extends Error {
  constructor(message, code = '') { super(message); this.code = code; }
}
const WAIT = 30000;   // typed gap: how long one request to a host may take before it is given up
const MESSAGE = 'Publish website';
// the commit names no person: left out, a host would fill in the account's name and, on some settings, its email
const AUTHOR = { name: 'website', email: 'website@example.invalid' };
const HARMLESS = new Set(['.nojekyll', 'CNAME', 'README.md', 'LICENSE', '.gitignore', '.gitattributes']);
const te = new TextEncoder();
const b64 = (text) => btoa(Array.from(te.encode(text), (x) => String.fromCharCode(x)).join(''));
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(String(s).split('\n').join('')), (c) => c.charCodeAt(0)));

/** call(method, path under the repository, body?, statuses that are an answer rather than a failure) -> { status, json } */
function caller(kind, conf, go) {
  const host = HOSTS[kind], root = `${host.api}/repos/${encodeURIComponent(conf.owner)}/${encodeURIComponent(conf.repo)}`, where = `${conf.owner}/${conf.repo}`;
  return async function call(method, path, body, answers = []) {
    let res, json = null;
    try {
      res = await go(root + path, {
        method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(WAIT),
        headers: { Accept: kind === 'github' ? 'application/vnd.github+json' : 'application/json', Authorization: `${kind === 'github' ? 'Bearer' : 'token'} ${conf.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw new HostError(`${host.name} did not answer.`, 'down'); }
    try { json = await res.json(); } catch { /* no body */ }
    if (res.ok || answers.includes(res.status)) return { status: res.status, json };
    if (res.status === 401) throw new HostError(`${host.name} did not accept the token. It may have expired.`, 'token');
    if (res.status === 403) throw new HostError(`The token is not allowed to change ${where} on ${host.name}.`, 'token');
    if (res.status === 404) throw new HostError(`${host.name} has no ${where} that this token can reach.`, 'missing');
    if (res.status >= 500) throw new HostError(`${host.name} is having trouble (${res.status}).`, 'down');
    const said = typeof json?.message === 'string' ? `: ${json.message.split(conf.token).join('…').slice(0, 200)}` : '';
    throw new HostError(`${host.name} would not take it (${res.status}${said}).`);
  };
}

async function repositoryOf(kind, conf, call) {
  const info = (await call('GET', '')).json;
  if (!info || typeof info.name !== 'string') throw new HostError(`${HOSTS[kind].name} answered with something that is not a repository.`);
  if (info.private) throw new HostError(`${conf.owner}/${conf.repo} is private. A website needs a public repository.`, 'private');
  return { info, owner: info.owner?.login || conf.owner, repo: info.name };
}
async function codebergFiles(call, commit) {
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const t = (await call('GET', `/git/trees/${encodeURIComponent(commit)}?recursive=true&per_page=1000&page=${page}`)).json, part = t?.tree || [];
    for (const e of part) if (e.type === 'blob') out.push({ path: e.path, sha: e.sha });
    if (!t?.truncated || !part.length) return out;
  }
  throw new HostError('That repository has too many files to be a website made here.');
}

/**
 * What is at the host now, changing nothing: { owner, repo, list, strangers, at, ... }.
 * `list` is the text of the signed list already on the publishing branch, or null. `strangers` are files there that a website made here would replace
 * and that were not made here. `at` is the branch's commit, or null when there is no branch yet; put() refuses if it has moved since.
 */
export async function look(kind, conf, { fetch: go = (...a) => globalThis.fetch(...a) } = {}) {
  if (kind === 'ipfs') return { list: null, strangers: [], at: null };   // only this device holds its key, so nothing of anybody else's can be there
  if (kind === 'own') {
    const r = await ownCall(conf, LIST, {}, go); if (r.status !== 404 && !r.ok) throw new HostError(`Your server is having trouble (${r.status}).`, 'down');
    return { list: r.ok ? await r.text() : null, strangers: [], at: null };
  }
  const call = caller(kind, conf, go), { info, owner, repo } = await repositoryOf(kind, conf, call), branch = HOSTS[kind].branch;
  if (kind === 'github') {
    const ref = await call('GET', `/git/ref/heads/${branch}`, undefined, [404, 409]);
    if (ref.status !== 200) return { owner, repo, list: null, strangers: [], at: null, empty: ref.status === 409 };
    const at = ref.json.object.sha;
    const commit = (await call('GET', `/git/commits/${at}`)).json, top = (await call('GET', `/git/trees/${commit.tree.sha}`)).json.tree || [];
    const listed = top.find((e) => e.path === LIST && e.type === 'blob');
    const list = listed ? unb64((await call('GET', `/git/blobs/${listed.sha}`)).json.content) : null;
    return { owner, repo, list, strangers: list === null ? top.map((e) => e.path).filter((p) => !HARMLESS.has(p)) : [], at, empty: false };
  }
  const found = await call('GET', `/branches/${branch}`, undefined, [404]);
  if (found.status === 404) return { owner, repo, list: null, strangers: [], at: null, files: [], from: info.empty ? null : info.default_branch };
  const at = found.json.commit.id, files = await codebergFiles(call, at);
  const list = files.some((f) => f.path === LIST) ? unb64((await call('GET', `/contents/${LIST}?ref=${branch}`)).json.content) : null;
  return { owner, repo, list, strangers: list === null ? files.map((f) => f.path).filter((p) => !HARMLESS.has(p)) : [], at, files, from: null };
}

const MOVED = 'It changed there while this was publishing. Press Publish again.';
async function putGithub(call, seen, files) {
  const branch = HOSTS.github.branch;
  // a repository with no commit at all takes no blobs: it is given its first one
  if (seen.empty) await call('PUT', '/contents/.nojekyll', { message: MESSAGE, content: '', author: AUTHOR, committer: AUTHOR });
  const tree = [];
  for (const f of files) tree.push({ path: f.path, mode: '100644', type: 'blob', sha: (await call('POST', '/git/blobs', { content: b64(f.text), encoding: 'base64' })).json.sha });
  const made = (await call('POST', '/git/trees', { tree })).json.sha;
  // no parent: the branch holds the website as it is now, and a page made private is not one click back in its history
  const commit = (await call('POST', '/git/commits', { message: MESSAGE, tree: made, parents: [], author: AUTHOR, committer: AUTHOR })).json.sha;
  const ref = await call('GET', `/git/ref/heads/${branch}`, undefined, [404]);
  if (ref.status === 404) { await call('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: commit }); return; }
  if (ref.json.object.sha !== seen.at && !seen.empty) throw new HostError(MOVED, 'moved');
  await call('PATCH', `/git/refs/heads/${branch}`, { sha: commit, force: true });
}

/** the webhooks that make Codeberg Pages serve the branch at each address. Resolves the addresses the token was not allowed to add one for. */
async function codebergHooks(call, urls) {
  const have = await call('GET', '/hooks', undefined, [403, 404]);
  if (have.status !== 200) return urls.slice();
  const left = [];
  for (const url of urls) {
    if ((have.json || []).some((h) => h.active !== false && h.config?.url === url)) continue;
    const made = await call('POST', '/hooks', { type: 'forgejo', config: { url, content_type: 'json' }, events: ['push'], branch_filter: HOSTS.codeberg.branch, active: true }, [403, 404, 422]);
    if (made.status >= 300) left.push(url);
  }
  return left;
}
async function putCodeberg(call, seen, files) {
  const branch = HOSTS.codeberg.branch, now = await call('GET', `/branches/${branch}`, undefined, [404]);
  if ((now.status === 404 ? null : now.json.commit.id) !== seen.at) throw new HostError(MOVED, 'moved');
  // with no branch yet it is cut from the default one, whose files leave it in the same commit
  let have = seen.files;
  if (!seen.at && seen.from) have = await codebergFiles(call, (await call('GET', `/branches/${encodeURIComponent(seen.from)}`)).json.commit.id);
  const next = new Set(files.map((f) => f.path));
  const ops = files.map((f) => {
    const old = have.find((h) => h.path === f.path);
    return { operation: old ? 'update' : 'create', path: f.path, content: b64(f.text), ...(old ? { sha: old.sha } : {}) };
  });
  for (const h of have) if (!next.has(h.path)) ops.push({ operation: 'delete', path: h.path, sha: h.sha });
  const to = seen.at ? { branch } : { ...(seen.from ? { branch: seen.from } : {}), new_branch: branch };
  await call('POST', '/contents', { message: MESSAGE, author: AUTHOR, committer: AUTHOR, files: ops, ...to });
}

/** through the desktop app: `files` put, or with none only the lasting name -> name */
export async function onIpfs(ipfs, secret, files) {
  if (!ipfs) throw new HostError('IPFS needs the desktop app.', 'down');
  const r = await ipfs.site(secret, files); if (!r || r.error) throw new HostError((r && r.error) || 'IPFS did not answer.', 'down');
  return r.name;
}

/**
 * Put `files` ([{ path, text }]) on the host as the whole website: what is not among them is not served afterwards.
 * `seen` is what look() said. `hooks` (Codeberg) are the addresses it should serve at. Resolves { hooks: [addresses still needing a webhook added by hand] }.
 */
export async function put(kind, conf, seen, files, { hooks = [], ipfs = null, fetch: go = (...a) => globalThis.fetch(...a) } = {}) {
  if (kind === 'ipfs') { await onIpfs(ipfs, conf.secret, files); return { hooks: [] }; }
  if (kind === 'own') {
    const r = await ownCall(conf, 'signed-site', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files }) }, go); if (r.status === 201) return { hooks: [] };
    if (r.status === 403) throw new HostError('That server was set up for another website. Paste the line on it again.', 'other-site'); if (r.status === 409) throw new HostError(MOVED, 'moved');
    throw new HostError(r.status === 413 ? 'The website is too large for your server.' : `Your server would not take it (${r.status}).`, r.status >= 500 || r.status === 429 ? 'down' : '');
  }
  const call = caller(kind, conf, go);
  if (kind === 'github') { await putGithub(call, seen, files); return { hooks: [] }; }
  // before the commit: it is the push that tells Codeberg Pages to read the branch
  const left = await codebergHooks(call, hooks);
  await putCodeberg(call, seen, files);
  return { hooks: left };
}
