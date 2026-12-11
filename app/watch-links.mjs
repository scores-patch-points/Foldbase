// watch-links.mjs: a link that shows ONE video on any device. The link is a capability: an unguessable token that names one kept copy (prepare-held.mjs) and nothing else.
// Whoever holds the link can watch that video until it expires or the owner takes it back; nobody can reach anything else with it, and there is no list of links a visitor can see.
//   <home>/watch/links.json   { links: { <token>: { sha256, title, created, expires, views, lastSeen?, revoked? } } }   private (0600), written whole and renamed into place
// A link is taken back by adding `revoked` to it, never by erasing it: the record of what was shared, and when it stopped, stays. A file that cannot be read means NO link opens (it fails closed) and the damaged
// file is moved aside, not overwritten, when the next link is made. Kept on this device only; nothing here is a row in the log.
import fs from 'node:fs'; import path from 'node:path'; import { randomBytes } from 'node:crypto';
import { homeDir } from './prepare.mjs'; import { heldPath } from './prepare-held.mjs';

export const WATCH = Object.freeze({ days: 7 });      // typed gap: how long a link opens unless the owner takes it back sooner. The owner's policy (the same 7 days a kept copy stays), not derived from anything
const DAY = 86400000, TOKEN = /^[A-Za-z0-9_-]{22}$/;   // regex-ok: a token is 16 random bytes in base64url, not language
export class WatchError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const linksFile = (env = process.env) => path.join(homeDir(env), 'watch', 'links.json');
const iso = (t) => new Date(t).toISOString();

function load(env) {
  let text; try { text = fs.readFileSync(linksFile(env), 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { links: {} } : { links: {}, damaged: `cannot be read (${e.code || e.message})` }; }
  try { const j = JSON.parse(text); if (!j || typeof j !== 'object' || !j.links || typeof j.links !== 'object' || Array.isArray(j.links)) throw new Error('not a list of links'); return { links: j.links }; } catch (e) { return { links: {}, damaged: `is not readable (${e.message})` }; }
}
function save(env, state) {
  const file = linksFile(env); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ links: state.links }), { mode: 0o600 }); fs.renameSync(tmp, file);
}
const writable = (env) => { const s = load(env); if (s.damaged) { try { fs.renameSync(linksFile(env), `${linksFile(env)}.damaged-${Date.now()}`); } catch { /* gone */ } return { links: {} }; } return s; };
const stateOf = (r, now) => (r.revoked ? 'revoked' : Date.parse(r.expires) <= now ? 'expired' : 'live');

/** make a link to a video this computer holds a copy of (the copy is what is shown); throws WatchError('not-held') when it holds none */
export function createLink(env, { sha256, title = '', days = WATCH.days, now = Date.now() } = {}) {
  if (!/^[0-9a-f]{64}$/i.test(String(sha256))) throw new WatchError('bad-video', 'a video is named by its sha256');   // regex-ok: a sha256 is not language
  if (!heldPath(String(sha256), { env })) throw new WatchError('not-held', 'this computer does not hold a copy of that video right now');
  const s = writable(env), token = randomBytes(16).toString('base64url'); s.links[token] = { sha256: String(sha256).toLowerCase(), title: String(title).slice(0, 200), created: iso(now), expires: iso(now + days * DAY), views: 0 };
  save(env, s); return { token, ...s.links[token], state: 'live' };
}
/** the owner's list, newest first, with each link's state: live, expired or revoked (the token is included: it is theirs to copy again) */
export function listLinks(env, { now = Date.now() } = {}) { const s = load(env); return Object.entries(s.links).map(([token, r]) => ({ token, ...r, state: stateOf(r, now) })).sort((a, b) => (a.created < b.created ? 1 : -1)); }
/** take a link back: it is marked, not erased; taking back one that is already taken back keeps the first time */
export function revokeLink(env, token, { now = Date.now() } = {}) {
  if (!TOKEN.test(String(token))) return null; const s = load(env); const r = s.links[token]; if (!r || s.damaged) return null; if (!r.revoked) { r.revoked = iso(now); save(env, s); } return { token, ...r, state: 'revoked' };
}
/** the record behind a token if it opens now, else null: a made-up, expired or taken-back token all look the same to the one who tries it */
export function resolveLink(env, token, { now = Date.now() } = {}) { if (!TOKEN.test(String(token))) return null; const r = load(env).links[token]; return r && stateOf(r, now) === 'live' ? { token, ...r } : null; }
/** a page was shown for this link */
export function noteView(env, token, { now = Date.now() } = {}) { const s = load(env); const r = s.links[token]; if (!r || s.damaged) return; r.views = (r.views || 0) + 1; r.lastSeen = iso(now); try { save(env, s); } catch { /* a count is not worth failing a page for */ } }
