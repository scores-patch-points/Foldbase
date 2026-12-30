// site-publish.mjs: one press. The website publish-site.mjs builds, signed once (site-bundle.mjs), put on every place the person connected (site-hosts.mjs).
// Only those places are spoken to: nothing here knows of a server of ours, and neither publishing nor reading the website needs one.
//
// `state` is what this device keeps for the space's website: the site's key, the tokens, which place the domain points at. It is one of the device's
// secrets (engine.mjs hostingSecret) and never an entry in the log. `save(state)` keeps it; functions that change it call that themselves.
import { buildSite, checkDomain, foldSite } from './publish-site.mjs';
import { gate, textOf } from './live-gate.mjs';
import { checkCopy, makeBundle, newSiteKey, reader } from './site-bundle.mjs';
import { DOMAIN_KINDS, HOSTS, KINDS, HostError, checkToken, dnsRecords, homeOf, links, look, onIpfs, parseRepo, parseServer, put, serverLine } from './site-hosts.mjs';

export { HOSTS, KINDS, checkCopy, dnsRecords, links, parseRepo, parseServer, serverLine };

export const blank = () => ({ v: 1, key: null, seq: 0, on: '', hosts: {}, last: null, hooks: [] });
export function readState(text) {
  try {
    const s = JSON.parse(text || 'null');
    if (s && s.v === 1 && s.hosts && typeof s.hosts === 'object') return { ...blank(), ...s };
  } catch { /* nothing kept that can be read */ }
  return blank();
}

export const connected = (state) => KINDS.filter((k) => state.hosts[k]);
/** the place the person's domain points at: the one they chose, while it is connected */
export const domainOn = (state) => { const can = connected(state).filter((k) => DOMAIN_KINDS.includes(k)); return can.includes(state.on) ? state.on : can[0] || ''; };
export const domainOf = (entries, who) => checkDomain(foldSite(entries, who).settings.domain).domain || '';

/**
 * Where the website is served: { each: [{ kind, address }], mirrors: [address] }. `address` is where that host answers for it, and `mirrors` is what
 * the signed list names as copies to ask. GitHub sends its own github.io address on to the domain once it has one, so it then has no second address;
 * Codeberg keeps answering at codeberg.page whatever the domain does.
 */
export function places(state, domain) {
  const on = domainOn(state), at = domain ? `https://${domain}/` : '', each = [], mirrors = at && on ? [at] : [];
  for (const kind of connected(state)) {
    const redirected = at && kind === 'github' && on === 'github', address = redirected ? at : homeOf(kind, state.hosts[kind]);
    each.push({ kind, address });
    if (!mirrors.includes(address)) mirrors.push(address);
  }
  return { each, mirrors };
}

/** check a repository and a token with the host, and keep them. Nothing is written there. */
export async function connect(state, kind, typed, { save, fetch } = {}) {
  const repo = parseRepo(kind, typed.repo);
  if (repo.error) throw new HostError(repo.error, 'typed');
  const token = checkToken(kind, typed.token);
  if (token.error) throw new HostError(token.error, 'typed');
  const seen = await look(kind, { ...repo, token: token.token }, { fetch });
  if (seen.strangers.length) throw new HostError(strangersWords(seen), 'strangers');
  state.hosts[kind] = { owner: seen.owner, repo: seen.repo, token: token.token };
  if (!state.on) state.on = kind;
  await save(state);
  return state;
}
/** the website's key, made now if there is none: a server of the person's own is set up with its public half before anything is published */
export async function siteKey(state, { save, subtle = globalThis.crypto.subtle }) { if (!state.key) { state.key = await newSiteKey(subtle); await save(state); } return state.key.pub; }
/** a server of the person's own: seen to answer, and kept. It must be one that takes this website, which the first publish shows */
export async function connectOwn(state, typed, { save, fetch } = {}) {
  const at = parseServer(typed); if (at.error) throw new HostError(at.error, 'typed');
  try { await look('own', at, { fetch }); } catch (e) { throw new HostError(`${e.message} Paste the line on it first. A new domain can take an hour.`, e.code); }
  state.hosts.own = { url: at.url }; await save(state); return state;
}
/** IPFS needs no account: a random secret of this site's own is made, and its name asked for. Nothing is published yet. */
export async function connectIpfs(state, { save, ipfs, random = (b) => globalThis.crypto.getRandomValues(b) } = {}) {
  const secret = newSecret(random), name = await onIpfs(ipfs, secret);
  state.hosts.ipfs = { secret, name }; await save(state); return state;
}
const newSecret = (random = (b) => globalThis.crypto.getRandomValues(b)) => [...random(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** a blank form's page on IPFS, under a name of its own that is kept with the website's (`state.forms`) -> its address */
export async function putForm(state, id, text, { save, ipfs }) {
  const had = (state.forms || {})[id], secret = had ? had.secret : newSecret(), name = await onIpfs(ipfs, secret, [{ path: 'index.html', text }]);
  state.forms = { ...state.forms, [id]: { secret, name } }; await save(state); return homeOf('ipfs', { name });
}
export const formAt = (state, id) => { const f = (state.forms || {})[id]; return f ? homeOf('ipfs', f) : ''; };
export async function endForm(state, id, { save, ipfs }) {
  const f = (state.forms || {})[id]; if (!f) return; await endIpfs(ipfs, f.secret); const { [id]: _, ...rest } = state.forms; state.forms = rest; await save(state);
}
async function endIpfs(ipfs, secret) { const r = ipfs ? await ipfs.siteEnd(secret) : { error: 'IPFS needs the desktop app.' }; if (r && r.error) throw new HostError(r.error, 'down'); }

export async function disconnect(state, kind, { save, ipfs }) {
  if (kind === 'ipfs' && state.hosts.ipfs) await endIpfs(ipfs, state.hosts.ipfs.secret);
  delete state.hosts[kind];
  if (kind === 'codeberg') state.hooks = [];
  await save(state);
  return state;
}
const strangersWords = (seen) => `${seen.owner}/${seen.repo} already has other files where the website would go (${seen.strangers.slice(0, 3).join(', ')}). Use a new, empty repository.`;

const TAKEN_DOWN = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'"><meta name="robots" content="noindex">
<title>Taken down</title></head>
<body><p>This website was taken down.</p></body></html>
`;

/** the files one host is given besides the bundle, and the addresses it must be told to serve at */
function forHost(kind, state, domain) {
  const mine = domain && domainOn(state) === kind;
  if (kind === 'github') return { extra: [{ path: '.nojekyll', text: '' }, ...(mine ? [{ path: 'CNAME', text: `${domain}\n` }] : [])], hooks: [] };
  if (kind === 'ipfs' || kind === 'own') return { extra: [], hooks: [] };
  return { extra: [], hooks: [homeOf(kind, state.hosts[kind]), ...(mine ? [`https://${domain}/`] : [])] };
}

/**
 * Publish the website as it stands (or, with `gone`, a signed "this website was taken down") to every connected place.
 * Resolves { ok, seq, results: { [kind]: { ok } | { ok: false, error, code } } }. One place failing does not stop the other: that is the point of two.
 * Personal details that the person has not allowed stop it (live-gate.mjs GateError); `judge` is the name reader, and without one that has to be allowed too.
 * A place holding a website signed by another key is left alone unless its kind is in `replace`.
 */
export async function publishSite(state, entries, { save, fetch, ipfs, who, now = Date.now(), gone = false, replace = [], judge = null, subtle = globalThis.crypto.subtle } = {}) {
  const kinds = connected(state), results = {}, seen = {};
  if (!kinds.length) throw new Error('Connect a place first.');
  let pages;
  if (gone) pages = [{ path: 'index.html', text: TAKEN_DOWN }];
  else {
    pages = buildSite(entries, who).files.filter((f) => f.path.endsWith('.html'));
    if (!pages.length) throw new Error('Nothing is public yet.');
    await gate(state, 'site', pages.map((p) => textOf(p.text)), judge);   // before any place is spoken to
  }
  if (!state.key) { state.key = await newSiteKey(subtle); await save(state); }   // kept before anything is signed with it
  const R = reader(subtle, state.key.pub);
  let seq = Math.max(Math.floor(now / 1000), state.seq + 1);
  await Promise.all(kinds.map(async (kind) => {
    try {
      const s = await look(kind, state.hosts[kind], { fetch });
      const list = s.list === null ? null : await R.read(s.list);
      if (!replace.includes(kind)) {
        if (s.strangers.length) throw new HostError(strangersWords(s), 'strangers');
        if (s.list !== null && !list) throw new HostError(`The website on ${HOSTS[kind].name} was published with another key, probably from another device.`, 'other-key');
      }
      if (list) seq = Math.max(seq, list.seq + 1);
      seen[kind] = s;
    } catch (e) { results[kind] = { ok: false, error: e.message, code: e.code || '' }; }
  }));
  const ready = kinds.filter((k) => seen[k]);
  if (!ready.length) return { ok: false, seq: 0, results };
  const domain = domainOf(entries, who);
  const { files } = await makeBundle(pages, { key: state.key, seq, mirrors: places(state, domain).mirrors, at: new Date(now).toISOString(), gone }, subtle);
  state.seq = seq;
  await save(state);   // a number that has been signed is never signed again for other pages
  const hooks = [];
  await Promise.all(ready.map(async (kind) => {
    const h = forHost(kind, state, domain);
    try {
      hooks.push(...(await put(kind, state.hosts[kind], seen[kind], [...files, ...h.extra], { hooks: h.hooks, fetch, ipfs })).hooks);
      results[kind] = { ok: true };
    } catch (e) { results[kind] = { ok: false, error: e.message, code: e.code || '' }; }
  }));
  const ok = ready.some((k) => results[k].ok);
  if (ok) { state.last = { seq, at: now, gone }; state.hooks = hooks; await save(state); }
  return { ok, seq, results };
}

/**
 * What is at `address` now, read the way a stranger's browser reads it and checked against the site's key:
 * 'live' | 'gone' (the signed take-down) | 'older' (ours, not yet the last publish) | 'altered' | 'other' (something else answers) | 'off' (nothing readable).
 */
export async function liveAt(address, state, { fetch: go = (...a) => globalThis.fetch(...a), now = Date.now() } = {}) {
  if (!state.key || !state.last) return 'off';
  const r = await checkCopy(address, state.key.pub, { fetch: (url, init) => go(`${url}?t=${now}`, init) });   // past the host's cache
  if (r.problem === 'no answer') return 'off';
  if (r.problem === 'not signed by this site') return 'other';
  if (r.seq < state.last.seq || r.problem === 'incomplete') return 'older';
  if (r.problem === 'altered') return 'altered';
  return r.gone ? 'gone' : 'live';
}
