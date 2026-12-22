// login-grant.mjs: sharing a login with another device (PQ-FOLD-2026-12-22.md). Two ways, and the first is the default.
//   USE (mode 'use'): the owner's device keeps the secret and MAKES THE CALL for the other device. The other device sends a sealed request into the log, the owner's device checks it against the grant, calls the
//     service itself, and seals the answer to the asker. The secret never leaves the owner's device, and stopping it is one retract: the next call is refused.
//   GIVE THE SECRET (mode 'secret'): the credential itself is sealed to the other device. It refuses to run unless the caller says it was warned (`acknowledge: true`), because once a device has a secret nothing can
//     take it back: the only way to stop it is to change the login at the service. Revoking says so.
// Three entries: `login-grant+` (the owner's offer: who, which service, which rights, until when, a hash of a capability, and that capability sealed to the recipient's device key), `login-call+` (a request sealed to the
// owner's device key, carrying the capability) and `login-done+` (the answer, sealed to the recipient's device key, or a bare refusal that carries no secret).
//
// WHO IS WHO. A guest's writer name can be claimed by another guest (the engine says so in members()), so a writer name is not what decides who may spend a login. What decides it is the capability: a random secret
// sealed to the recipient's own device key, which only that device can open, sent back sealed to the owner's key inside each call. The owner keeps its hash and nothing else. A grant is accepted only from the device that
// made the space (a writer name no guest can have). Slice 1: that is the only owner; a grant from any other device is not read.
//
// WHAT THE OWNER'S DEVICE REFUSES, before anything is sent: a call whose path is not a plain same-service path (the secret is sent only to the origin the grant names, and redirects are not followed); a method the
// rights do not allow (read: GET and HEAD; write adds POST, PUT, PATCH and DELETE); a caller's own Authorization, Cookie or Host (replaced or dropped); a revoked, expired or someone else's grant.
//
// NOT DONE (typed gaps): two tabs of the owner's device may both answer one call (a POST could run twice); no rate limit; the limits below are hand-set; the owner's device must be open and online for a call to be answered;
// a read grant on a login that can read everything lets the other device read everything; the recipient of a secret can keep it; nothing here is wired to a page.
import { authHeaders, serviceById, specFor } from '../../logins.mjs';
import { deviceOf } from '../../infer.mjs';
import { deadSet } from '../../history.mjs';

export const T = { bodyChars: 100_000, callMs: 20_000, waitMs: 20_000, pollMs: 200, pathChars: 2048, reqBodyChars: 100_000 };   // typed gaps (rule 13): hand-set, not measured
const READ = ['GET', 'HEAD'], WRITE = ['POST', 'PUT', 'PATCH', 'DELETE'];
const DROP = new Set(['authorization', 'cookie', 'host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'proxy-authorization']);
const KEEP_BACK = ['content-type', 'etag', 'link', 'retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-request-id'];   // nothing that sets state in the other device's browser, such as a cookie
export class LoginGrantError extends Error { constructor(code, message) { super(message); this.name = 'LoginGrantError'; this.code = code; } }
const bad = (code, message) => new LoginGrantError(code, message);
const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s))));
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const guestWriter = (w) => String(w).startsWith('guest.');
const quiet = (space) => { try { return Promise.resolve(space.syncOnce()).catch(() => {}); } catch (e) { return Promise.resolve(); } };
const settled = async (space) => { try { await space.settle(); } catch (e) { /* signed on the next pass */ } await quiet(space); };   // an entry counts only once signed, and is for nobody until it is sent: as infer.mjs does after an answer

/** the one origin a login may be spent at: the service's own address, or the address saved with a login for a service that has none fixed. Never anything the caller sends. */
export function originOf(serviceId, conn) {
  const s = serviceById(serviceId) || null;
  const spec = s && specFor(s, conn || {});
  let url = spec && spec.test && spec.test.url ? String(spec.test.url) : '';
  if (url.includes('{url}')) url = url.replace('{url}', String((conn && conn.url) || '').replace(/\/+$/, ''));
  try { const u = new URL(url); if ((u.protocol === 'https:' || u.protocol === 'http:') && u.hostname) return u.origin; } catch (e) { /* none */ }
  throw bad('NO_ORIGIN', 'There is no address this login is for, so it cannot be shared: save the service\'s address with it first.');
}
/** the device that wrote this entry, if it is one that may offer a login: the one that made the space (its writer name is no guest's). Read by login-use.mjs too. */
export const ownerOf = (space, e) => { if (!e || guestWriter(e.writer)) return null; const id = deviceOf(e.writer), c = space.members().filter((m) => m.mine && m.id === id); return c.length === 1 ? c[0] : null; };
const memberBy = (space, pub) => space.members().find((m) => m.pub === pub) || null;
const expired = (until, now) => until != null && !(Date.parse(until) > now);
const readGrants = (space) => {
  const L = space.view(), dead = deadSet(L), out = new Map();
  for (const e of L) if (e.op === 'login-grant+' && e.ok && e.body && !dead.has(e.id) && typeof e.body.id === 'string' && ownerOf(space, e)) out.set(e.body.id, e);
  return out;
};

/** every login offer the log holds from the owner: { id, login, service, origin, to, owner, mode, rights, until, entry, live } */
export function grants(space, { now = Date.now() } = {}) {
  const L = space.view(), dead = deadSet(L), out = [];
  for (const e of L) if (e.op === 'login-grant+' && e.ok && e.body && typeof e.body.id === 'string' && ownerOf(space, e)) {
    const b = e.body; out.push({ id: b.id, login: b.login, service: b.service, origin: b.origin, to: b.to, owner: ownerOf(space, e).pub, mode: b.mode, rights: b.rights, until: b.until ?? null, entry: e.id, live: !dead.has(e.id) && !expired(b.until, now) });
  }
  return out;
}

/** offer a login to another device of the space. mode 'use' (default) keeps the secret here; mode 'secret' seals it to them and needs `acknowledge: true`. */
export async function grantLogin(space, { conn, service, to, mode = 'use', rights = ['read'], until = null, acknowledge = false } = {}) {
  if (guestWriter(space.writer)) throw bad('NOT_OWNER_DEVICE', 'Only the device that made this space can offer a login from it, for now.');
  if (mode !== 'use' && mode !== 'secret') throw bad('BAD_MODE', 'A login is shared to be used (the default) or by giving the secret.');
  if (mode === 'secret' && acknowledge !== true) throw bad('NEEDS_ACK', 'Giving a device the secret itself cannot be taken back: once it has it, the only way to stop it is to change the login at the service. Let it use the login instead, or say you understand.');
  if (!conn || !authHeaders(conn)) throw bad('NO_LOGIN', 'There is no saved login to share.');
  if (!Array.isArray(rights) || !rights.length || !rights.every((r) => r === 'read' || r === 'write')) throw bad('BAD_RIGHTS', 'Rights are read, or read and write.');
  if (until != null && !(Date.parse(until) > 0)) throw bad('BAD_UNTIL', 'Until is a date, or nothing.');
  const origin = originOf(service, conn), target = memberBy(space, to);
  if (!target || !target.box) throw bad('NO_BOX', 'That device has not published a key to seal to yet: let it finish joining and syncing.');
  if (to === space.devicePub) throw bad('SELF', 'This device already has the login.');
  const cap = rand(32), id = rand(8);
  const sealed = { cap, ...(mode === 'secret' ? { credential: Object.fromEntries(['kind', 'token', 'access_token', 'username', 'password', 'url'].filter((k) => conn[k] != null).map((k) => [k, conn[k]])) } : {}) };
  const entry = space.append('login-grant+', { id, login: String(conn.id || service), service, origin, to, mode, rights: [...rights], until, capHash: await sha(cap), seal: await space.sealFor(target.box, JSON.stringify(sealed)) });
  return { id, entry: entry && entry.id };
}
/** take an offer back. For a login that was only to be used this is the end of it; for one whose secret was given it is not, and the answer says so. */
export function revokeLogin(space, id) {
  const e = readGrants(space).get(id); if (!e) throw bad('NO_GRANT', 'There is no such offer to take back.');
  space.append('retract', { of: e.id, why: 'login-grant' });
  return { revoked: true, secretStillHeld: e.body.mode === 'secret' };
}
const myGrant = (space, id, now) => {
  const e = readGrants(space).get(id);
  if (!e) throw bad('NO_GRANT', 'There is no such offer, or it has been taken back.');
  if (e.body.to !== space.devicePub) throw bad('NOT_FOR_YOU', 'This offer is for another device.');
  if (expired(e.body.until, now)) throw bad('EXPIRED', 'This offer has run out.');
  return e;
};
/** the secret itself, for an offer that gave it to this device */
export async function openSharedSecret(space, id, { now = Date.now() } = {}) {
  const e = myGrant(space, id, now); if (e.body.mode !== 'secret') throw bad('NOT_A_SECRET', 'That offer lets this device use the login; it does not hold the secret.');
  let got; try { got = JSON.parse(await space.openSealed(e.body.seal)); } catch (err) { throw bad('NOT_FOR_YOU', 'This device cannot open that.'); }
  if (!got || !got.credential) throw bad('NOT_FOR_YOU', 'This device cannot open that.');
  return got.credential;
}
const cleanHeaders = (h) => { const out = {}; for (const [k, v] of Object.entries(h && typeof h === 'object' ? h : {})) if (/^[A-Za-z0-9-]{1,64}$/.test(k) && !DROP.has(k.toLowerCase()) && typeof v === 'string' && v.length <= 512) out[k] = v; return out; };   // regex-ok: header names
/** the URL a path means at an origin, or null: a plain path from the root that stays on the origin */
export function urlFor(origin, path) {
  if (typeof path !== 'string' || path.length > T.pathChars || !path.startsWith('/') || path.startsWith('//') || /[\s\\\u0000-\u001f]/.test(path)) return null;   // regex-ok: a URL path, not language
  try { const u = new URL(path, origin); return u.origin === origin ? u : null; } catch (e) { return null; }
}
const allowed = (rights, method) => READ.includes(method) || (rights.includes('write') && WRITE.includes(method));

/** use a login the owner offered to this device: -> { status, headers, body, truncated }, or throws LoginGrantError (the owner's refusal, its silence, or a failure to reach the service). */
export async function callLogin(space, id, { method = 'GET', path, body = null, headers = {} } = {}, { waitMs = T.waitMs, pollMs = T.pollMs, now = Date.now() } = {}) {
  const e = myGrant(space, id, now);
  if (e.body.mode !== 'use') throw bad('NOT_USE', 'That offer gave this device the secret; it does not make calls for it.');
  const m = String(method).toUpperCase(), owner = ownerOf(space, e);
  if (!allowed(e.body.rights, m)) throw bad('NOT_ALLOWED', 'That offer does not allow this kind of call.');
  if (!urlFor(e.body.origin, path)) throw bad('BAD_PATH', 'A call names a path on the service, starting with one slash.');
  if (body != null && (typeof body !== 'string' || body.length > T.reqBodyChars)) throw bad('BAD_BODY', 'A call body is text of a sensible size.');
  let got; try { got = JSON.parse(await space.openSealed(e.body.seal)); } catch (err) { got = null; }
  if (!got || typeof got.cap !== 'string' || await sha(got.cap) !== e.body.capHash) throw bad('NOT_FOR_YOU', 'This device cannot open that offer.');
  const call = rand(8);
  space.append('login-call+', { id: call, grant: id, to: owner.pub, seal: await space.sealFor(owner.box, JSON.stringify({ v: 1, id: call, grant: id, cap: got.cap, method: m, path, headers: cleanHeaders(headers), body })) });
  const stop = Date.now() + waitMs;
  for (;;) {
    await quiet(space);
    const L = space.view(), dead = deadSet(L), d = L.find((x) => x.op === 'login-done+' && x.ok && x.body && x.body.req === call && !dead.has(x.id) && ownerOf(space, x));
    if (d) {
      if (d.body.refused) throw bad('REFUSED', `The owner's device refused: ${String(d.body.refused).slice(0, 120)}`);
      let reply; try { reply = JSON.parse(await space.openSealed(d.body.seal)); } catch (err) { throw bad('NO_ANSWER', 'The answer could not be opened.'); }
      if (reply && reply.error) throw bad('FAILED', String(reply.error).slice(0, 160));
      return reply;
    }
    if (Date.now() > stop) throw bad('TIMEOUT', 'The owner\'s device did not answer: it has to be open and online.');
    await sleep(pollMs);
  }
}

/** the owner's device: answer the calls waiting for it. `conns(id)` gives a saved login by the id the grant names; `fetch` is the platform's. -> { served: [call ids], refused: [{ call, why }], errors: [] } */
export async function serveLoginsOnce(space, { conns, fetch: doFetch = globalThis.fetch, now = Date.now() } = {}) {
  const out = { served: [], refused: [], errors: [] };
  if (guestWriter(space.writer)) return out;
  await quiet(space);
  const L = space.view(), dead = deadSet(L), mine = space.devicePub, G = readGrants(space), said = new Set();
  for (const x of L) if (x.op === 'login-done+' && x.ok && x.body && !dead.has(x.id)) said.add(x.body.req);
  for (const c of L) {
    if (c.op !== 'login-call+' || !c.ok || !c.body || dead.has(c.id) || c.body.to !== mine || said.has(c.body.id)) continue;
    const callId = c.body.id, no = async (why) => { space.append('login-done+', { req: callId, grant: c.body.grant, refused: why }, [c.id]); said.add(callId); out.refused.push({ call: callId, why }); await settled(space); };
    const g = G.get(c.body.grant);
    if (!g || g.body.mode !== 'use') { await no('no such offer, or it was taken back'); continue; }
    if (expired(g.body.until, now)) { await no('the offer has run out'); continue; }
    let req; try { req = JSON.parse(await space.openSealed(c.body.seal)); } catch (e) { await no('that call could not be opened'); continue; }
    if (!req || req.id !== callId || req.grant !== c.body.grant || typeof req.cap !== 'string' || await sha(req.cap) !== g.body.capHash) { await no('that call does not hold the key to this offer'); continue; }
    const method = String(req.method || '').toUpperCase(), u = urlFor(g.body.origin, req.path), conn = conns ? conns(g.body.login) : null, to = memberBy(space, g.body.to);
    if (!allowed(g.body.rights, method)) { await no('that offer does not allow that kind of call'); continue; }
    if (!u) { await no('that path is not one this offer allows'); continue; }
    if (!conn || !authHeaders(conn)) { await no('the login is not saved on this device'); continue; }
    if (!to || !to.box) { await no('the other device has no key to answer to'); continue; }
    if (req.body != null && (typeof req.body !== 'string' || req.body.length > T.reqBodyChars)) { await no('that body is not one this offer allows'); continue; }
    let reply;
    try {
      const init = { method, headers: { ...cleanHeaders(req.headers), ...authHeaders(conn) }, redirect: 'manual', signal: AbortSignal.timeout(T.callMs), ...(req.body != null && !['GET', 'HEAD'].includes(method) ? { body: req.body } : {}) };
      const r = await doFetch(u.href, init), text = String(await r.text()), cut = text.length > T.bodyChars;
      reply = { status: r.status, headers: Object.fromEntries(KEEP_BACK.map((k) => [k, r.headers && typeof r.headers.get === 'function' ? r.headers.get(k) : null]).filter(([, v]) => v != null)), body: cut ? text.slice(0, T.bodyChars) : text, truncated: cut };
    } catch (e) { reply = { error: `the service did not answer (${e && e.name === 'TimeoutError' ? 'too slow' : 'failed'})` }; out.errors.push({ call: callId, error: String((e && e.message) || e).slice(0, 120) }); }
    // what was asked, kept for the owner alone: sealed to this device's own key, so the log holds no path and no method in the clear, and no other device can open it (login-use.mjs reads it)
    const me = space.members().find((m) => m.self), note = me && me.box ? await space.sealFor(me.box, JSON.stringify({ method, path: req.path, status: reply.status ?? null })) : null;
    space.append('login-done+', { req: callId, grant: c.body.grant, seal: await space.sealFor(to.box, JSON.stringify(reply)), ...(note ? { log: note } : {}) }, [c.id]); said.add(callId); out.served.push(callId); await settled(space);
  }
  return out;
}
