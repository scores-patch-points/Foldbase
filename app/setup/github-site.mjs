// setup/github-site.mjs: from nothing to a website on the person's own GitHub Pages. They sign up and approve once, on GitHub's pages; this does the rest:
// finds or makes the place, hands it to site-publish.mjs (which signs the pages and puts them there), switches the site on, and waits until it answers.
// No DOM and no engine: the screens are site-online-ui.js, and a stand-in GitHub on this computer holds these rules in test/github-site.test.mjs.
//
// WHY THE PERSON SIGNS UP. GitHub's terms (Terms of Service B.3, read 2026-12-15): "Accounts registered by "bots" or other automated methods are not
// permitted." So nothing here makes an account, and nothing here presses, types or reads anything on github.com.
// WHY THE APPROVAL IS A CODE THEY COPY BACK. GitHub's sign-in endpoints (github.com/login/device/code, github.com/login/oauth/access_token) send no
// CORS headers (looked at 2026-12-15), so a static page cannot finish either without a server in the middle, and there must be none. api.github.com
// answers a web page from any origin. So the approval is GitHub's own page for making a key, opened with the name, the time and the permissions filled
// in, and the person pastes the key back. No app is registered with GitHub, by the owner or by anybody.
//
// WHAT IT TAKES, in the person's account: a place it has just made, an empty place the person made for it, or one already holding this website. A
// website made by Foldbase that this device did not sign is taken only when the person says it is the same one. Anything else is looked at and left
// alone, whatever it is called. There is no call here that deletes a place.
// WHERE THE KEY GOES: api.github.com, in the Authorization header, and this device's own secrets: with the connection once there is one and, until then,
// with `making`, so that a tab closed halfway can finish. A key that was refused is not kept.
import { gate, textOf } from '../live-gate.mjs';
import { buildSite } from '../publish-site.mjs';
import { LIST, reader } from '../site-bundle.mjs';
import { domainOf, liveAt, places, publishSite } from '../site-publish.mjs';

const API = 'https://api.github.com', WEB = 'https://github.com';
export const BRANCH = 'gh-pages';   // where site-hosts.mjs puts a website

export const KEY_DAYS = 90;   // typed, not measured: how long one approval lasts before the person is asked again. GitHub allows 1 to 366.

/** GitHub's page for making a key, filled in. `administration` makes the place and switches the site on, `contents` puts the pages in, `pages` switches the site on.
    Which of the person's places the key covers cannot be filled in: GitHub has them choose that. */
export function keyPage(tag) {
  const q = new URLSearchParams({ name: `Foldbase website ${tag}`.slice(0, 40), description: 'Lets Foldbase put your website online and keep it up to date.', expires_in: String(KEY_DAYS), administration: 'write', contents: 'write', pages: 'write' });
  return `${WEB}/settings/personal-access-tokens/new?${q}`;
}
export const signupPage = `${WEB}/signup`;
export const keysPage = `${WEB}/settings/personal-access-tokens`;
export const newPlacePage = (name) => `${WEB}/new?${new URLSearchParams({ name, visibility: 'public' })}`;

const KEY = /^github_pat_[A-Za-z0-9_]{20,255}$/;   // regex-ok: the format of a GitHub key that is limited to chosen permissions
/** the key in what was pasted (there may be spaces or a line break around it), or null */
export function readKey(text) {
  return String(text || '').split(/\s+/).find((w) => KEY.test(w)) || null;   // regex-ok: whitespace around a pasted key
}

/* ---- what can go wrong, as a kind a screen can be chosen by ---- */
// key: GitHub does not know the key (mistyped, expired, deleted)     denied: it knows the key and will not let it do this
// busy: too many requests just now                                   down: GitHub answered with a fault of its own, or stopped answering part way
// offline: nothing answered                                          waiting: the place the person said they would make is not there yet
// taken: that place has other things in it                           which: there is a website of theirs made by Foldbase, and only they know if it is this one
// account: the key is for another account than the website is in     nowhere: no name was found that is free to use
// moved: it changed on GitHub while we were writing                  nothing: there are no pages to put online
// leak: a page holds the key itself                                  other: anything else, with what was said
export class Refused extends Error {
  constructor(kind, { status = 0, said = '', step = '', name = '' } = {}) {
    super(kind);
    Object.assign(this, { kind, status, said, step, name });
  }
}
function refusal(res, step) {
  const s = res.status, h = res.headers;
  const kind = s === 401 ? 'key'
    : s === 429 || (s === 403 && (h.get('retry-after') || h.get('x-ratelimit-remaining') === '0')) ? 'busy'
    : s === 403 ? 'denied'
    : s >= 500 ? 'down' : 'other';
  return new Refused(kind, { status: s, step, said: typeof res.data?.message === 'string' ? res.data.message.slice(0, 300) : '' });
}

/** GitHub's API with the person's key on it */
export function client(key, fetcher = (...a) => fetch(...a)) {
  return async (method, path, body) => {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('not a path on GitHub');
    let r;
    try {
      r = await fetcher(API + path, {
        method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new Refused('offline'); }   // the browser's own words for this can hold the address
    let data = null;
    try { data = await r.json(); } catch { /* 204, or nothing readable */ }
    return { status: r.status, data, headers: r.headers };
  };
}

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;   // regex-ok: GitHub's user name format
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;            // regex-ok: GitHub's repository name format
const inPath = (owner, name) => {
  if (!LOGIN.test(owner) || !NAME.test(name) || name === '.' || name === '..') throw new Refused('other', { said: 'GitHub gave a name this cannot use.' });
  return `/repos/${owner}/${name}`;
};
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(String(s).split('\n').join('')), (c) => c.charCodeAt(0)));

/* ---- looking at the person's account ---- */
export async function whoAmI(api) {
  const res = await api('GET', '/user');
  if (res.status !== 200) throw refusal(res, 'account');
  const { login, id } = res.data || {};
  if (!LOGIN.test(String(login)) || !Number.isSafeInteger(id)) throw new Refused('other', { step: 'account', said: 'GitHub did not say who this is.' });
  return { login, id };
}

/**
 * What is at <login>/<name> right now:
 *   none      nothing (or nothing this key can see)
 *   empty     public, theirs, and never written to
 *   started   public, theirs, and holding only the one empty file a first upload from here begins with
 *   website   public, theirs, holding a website made by Foldbase. `list` is that website's signed list
 *   theirs    anything else
 */
export async function look(api, me, name) {
  const base = inPath(me.login, name);
  const res = await api('GET', base);
  if (res.status === 404) return { state: 'none' };
  if (res.status !== 200) throw refusal(res, 'place');
  const d = res.data, place = { owner: d.owner?.login, name: d.name, id: d.id };
  // a name can answer with a place that was renamed or handed to somebody else: that one is not at this name any more
  if (!same(place.owner, me.login) || !same(place.name, name) || d.private || d.fork || d.archived) return { state: 'theirs', place };
  const read = async (path) => {
    const r = await api('GET', base + path);
    if (r.status !== 200) throw refusal(r, 'place');
    return r.data;
  };
  const topOf = async (commit) => (await read(`/git/trees/${(await read(`/git/commits/${commit}`)).tree.sha}`)).tree || [];
  const ref = await api('GET', `${base}/git/ref/heads/${BRANCH}`);
  if (ref.status === 409) return { state: 'empty', place };
  if (ref.status === 404) {
    const all = await api('GET', `${base}/branches?per_page=2`);
    if (all.status === 409 || (all.status === 200 && Array.isArray(all.data) && !all.data.length)) return { state: 'empty', place };
    if (all.status !== 200) throw refusal(all, 'place');
    if (all.data.length === 1) {
      const top = await topOf((await read(`/git/ref/heads/${encodeURIComponent(all.data[0].name)}`)).object.sha);
      if (top.length === 1 && top[0].path === '.nojekyll') return { state: 'started', place };
    }
    return { state: 'theirs', place };
  }
  if (ref.status !== 200) throw refusal(ref, 'place');
  const listed = (await topOf(ref.data.object.sha)).find((e) => e.path === LIST && e.type === 'blob');
  if (!listed) return { state: 'theirs', place };
  return { state: 'website', place, list: unb64((await read(`/git/blobs/${listed.sha}`)).content) };
}

/** the names a website may be given. Never name.github.io: that is the person's whole address, every other website of theirs included. */
export const NAMES = ['website', ...Array.from({ length: 8 }, (_, i) => `website-${i + 2}`)];

/**
 * Where this website goes: { place } when there is somewhere to put it already, { free: name } when a place has to be made.
 *   state   what site-publish.mjs keeps: the connection if there is one, the site's key if it has one, and `making` after a run that stopped part way
 *   own     the name of a place the person is making themselves
 *   use     the name of a website of theirs that they said is this one
 *   fresh   they said it is not: make another
 */
export async function findPlace(api, me, state, { own = '', use = '', fresh = false } = {}) {
  const signedHere = async (l) => l.state === 'website' && !!state.key && !!await reader(globalThis.crypto.subtle, state.key.pub).read(l.list);
  if (use) {
    const l = await look(api, me, use);
    if (l.state !== 'website') throw new Refused('taken', { step: 'place', name: use });
    return { place: l.place, replace: true };
  }
  const had = state.hosts.github, known = had ? { name: had.repo } : state.making;
  if (known) {
    const l = await look(api, me, known.name);
    const unfinished = (l.state === 'empty' || l.state === 'started') && (had || l.place.id === known.id);
    if (await signedHere(l) || unfinished) return { place: l.place };
    if (had && l.state === 'website' && !fresh) throw new Refused('which', { step: 'place', name: l.place.name });
  }
  if (own) {
    const l = await look(api, me, own);
    if (l.state === 'empty' || await signedHere(l)) return { place: l.place };
    if (l.state === 'website' && !fresh) throw new Refused('which', { step: 'place', name: l.place.name });
    throw new Refused(l.state === 'none' ? 'waiting' : 'taken', { step: 'place', name: own });
  }
  // all the names are looked at before a new one is taken: this website may be under a later one
  let free = '', other = '';
  for (const name of NAMES) {
    const l = await look(api, me, name);
    if (await signedHere(l)) return { place: l.place };
    if (l.state === 'none') free ||= name;
    else if (l.state === 'website') other ||= l.place.name;
  }
  if (other && !fresh) throw new Refused('which', { step: 'place', name: other });
  if (!free) throw new Refused('nowhere', { step: 'place' });
  return { free };
}

/** make the place. 'taken' with status 422 when the name went while we were asking. */
export async function makePlace(api, me, name) {
  const res = await api('POST', '/user/repos', { name, description: 'My website', private: false, auto_init: false, has_issues: false, has_projects: false, has_wiki: false });
  if (res.status === 422) throw new Refused('taken', { status: 422, step: 'place', name });
  if (res.status === 404) throw new Refused('denied', { status: 404, step: 'place', name });
  if (res.status !== 201) throw Object.assign(refusal(res, 'place'), { name });
  const d = res.data, place = { owner: d.owner?.login, name: d.name, id: d.id };
  if (!same(place.owner, me.login) || !Number.isSafeInteger(place.id)) throw new Refused('other', { step: 'place', said: 'GitHub made it somewhere unexpected.' });
  return place;
}

/** does the person have a website at name.github.io already? Only ever said to them: it is not touched either way. */
async function hasSite(api, me) {
  return (await api('GET', inPath(me.login, `${me.login.toLowerCase()}.github.io`))).status === 200;
}

/* ---- switching it on ---- */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** make sure GitHub serves the place as a website, from where site-hosts.mjs put the pages */
export async function switchOn(api, place, { sleep = wait, tries = 4 } = {}) {
  const base = inPath(place.owner, place.name), source = { branch: BRANCH, path: '/' };
  let last = null;
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(2000 * i);   // typed, not measured: GitHub can take a moment to see pages that were only just put in
    const res = await api('GET', `${base}/pages`);
    if (res.status === 404) {
      const on = await api('POST', `${base}/pages`, { build_type: 'legacy', source });
      if (on.status === 201) return;
      if (on.status === 409) continue;   // it is being switched on already
      if (on.status === 422) { last = refusal(on, 'on'); continue; }
      throw refusal(on, 'on');
    }
    if (res.status !== 200) throw refusal(res, 'on');
    if (res.data.build_type === 'workflow' || res.data.source?.branch !== BRANCH || res.data.source?.path !== '/') {
      const set = await api('PUT', `${base}/pages`, { build_type: 'legacy', source });
      if (set.status !== 204 && set.status !== 200) throw refusal(set, 'on');
    }
    return;
  }
  throw last || new Refused('other', { step: 'on', said: 'GitHub did not switch the site on.' });
}

/* ---- the whole thing ---- */
// what site-publish.mjs says about the one place, as a kind of ours
const FROM_PUBLISH = { token: 'denied', missing: 'denied', down: 'down', moved: 'moved', strangers: 'taken', private: 'taken', 'other-key': 'taken' };

/**
 * From a key to a switched-on website. Safe to run again after anything went wrong.
 *   state, save   what site-publish.mjs keeps for this space's website on this device, and how it is kept
 *   entries       the space's log: what goes out is what publish-site.mjs builds from it
 *   who           whose word counts for what is public, where the space says (ENGINE.owner()); handed on to the builder as it is
 *   onStep        'account' | 'place' | 'pages' | 'on'
 *   own, use, fresh   as for findPlace
 * Resolves { login, address, hadSite }, with the connection kept in `state` as if the person had typed it in. Throws Refused.
 */
export async function putOnline({ key, state, save, entries, who, own = '', use = '', fresh = false, judge = null, onStep = () => {}, fetcher = (...a) => fetch(...a), sleep = wait }) {
  const built = buildSite(entries, who).files;
  if (!built.length) throw new Refused('nothing');
  if (built.some((f) => f.text.includes(key))) throw new Refused('leak');
  await gate(state, 'site', built.filter((f) => f.path.endsWith('.html')).map((f) => textOf(f.text)), judge);   // before a repository is made
  const api = client(key, fetcher);
  onStep('account');
  let me;
  try { me = await whoAmI(api); }
  catch (e) {
    if (e.kind === 'key' && state.making?.token === key) { delete state.making.token; await save(state); }   // kept to finish with, and GitHub no longer knows it
    throw e;
  }
  const had = state.hosts.github || null;
  if (had && !same(had.owner, me.login)) throw new Refused('account', { step: 'account', name: had.owner });
  const hadSite = !had && await hasSite(api, me);
  for (let again = 0; ; again++) {
    onStep('place');
    const spot = await findPlace(api, me, state, { own, use, fresh });
    let place = spot.place;
    if (!place) {
      try { place = await makePlace(api, me, spot.free); }
      catch (e) {
        if (e.kind === 'taken' && again < 2) continue;   // the name went while we were asking: look again
        throw e;
      }
    }
    // Until it is switched on this is not a connection. A closed tab runs nothing that could tidy up, so what is kept meanwhile must already be right:
    // where it was going and the key to finish with, and no connection. site-publish.mjs saves as it works, and its saves are held to the same.
    const already = !!had && same(had.repo, place.name);
    const meanwhile = (s) => {
      if (already) return save(s);
      const { github, ...hosts } = s.hosts;
      return save({ ...s, hosts });
    };
    state.making = { name: place.name, id: place.id, ...(already ? {} : { token: key }) };
    state.hosts.github = { owner: place.owner, repo: place.name, token: key, auto: true };
    if (!state.on) state.on = 'github';
    await meanwhile(state);   // before anything is written there
    try {
      onStep('pages');
      const done = await publishSite(state, entries, { save: meanwhile, who, judge, fetch: fetcher, replace: spot.replace ? ['github'] : [] });
      const r = done.results.github;
      if (!r?.ok) throw new Refused(FROM_PUBLISH[r?.code] || 'other', { step: 'pages', name: place.name, said: r?.error || '' });
      onStep('on');
      await switchOn(api, place, { sleep });
    } catch (e) {
      // "Put it online" stays the thing to press. `making` remembers the place for the next try, without the key that has just failed.
      if (had) state.hosts.github = { ...had, token: key }; else delete state.hosts.github;
      delete state.making.token;
      await save(state);
      throw e;
    }
    delete state.making;
    await save(state);
    return { login: me.login, address: places(state, domainOf(entries, who)).each.find((p) => p.kind === 'github').address, hadSite };
  }
}

/* ---- is it really up ---- */
const EVERY = 5000, FOR = 10 * 60_000;   // typed, not measured: how often the address is tried, and for how long before the person is told it is slow
/**
 * Wait until the address answers with the pages just signed, read as any visitor would and checked against the site's key.
 * { live: true }, or { live: false, why: 'slow' | 'failed' | 'stopped' }. 'failed' is GitHub saying its own build of the site went wrong, twice in a
 * row: one reading can be the build before this one.
 */
export async function waitLive({ state, address, fetcher = (...a) => fetch(...a), sleep = wait, now = () => Date.now(), everyMs = EVERY, forMs = FOR, stopped = () => false }) {
  const conf = state.hosts.github, api = client(conf.token, fetcher), until = now() + forMs;
  let bad = 0;
  for (let i = 0; ; i++) {
    if (stopped()) return { live: false, why: 'stopped' };
    if (await liveAt(address, state, { fetch: fetcher, now: now() }) === 'live') return { live: true };
    if (i % 3 === 2) {
      const res = await api('GET', `${inPath(conf.owner, conf.repo)}/pages/builds/latest`).catch(() => null);
      bad = res?.status === 200 && res.data?.status === 'errored' ? bad + 1 : 0;
      if (bad >= 2) return { live: false, why: 'failed' };
    }
    if (now() >= until) return { live: false, why: 'slow' };
    await sleep(everyMs);
  }
}
