// jmap.mjs: a mailbox route over JMAP (RFC 8620 and 8621), the open JSON-over-HTTPS mail protocol Fastmail speaks (see mailstore.mjs for what an object becomes). Each shard is
// uploaded as a blob and imported into one mailbox ("Foldbase (locked)", under Archive when the account has one) with Email/import, which puts a message in a mailbox
// without sending or delivering anything. Nothing reaches the inbox. Email/set destroy removes one for good.
//
// A route is written   jmap:<host>   Only hosts in HOSTS can be added from the log (a log entry is data others write: it must not be able to point the sign-in at a server of its
// own). The person makes an API token in their provider's settings (Fastmail: Settings > Privacy & Security > API tokens, with read and write access to Email) and pastes it;
// it is kept in this tab only and sent only to that host.
//
// WHAT IS NOT MEASURED: a browser reaching the host (it must answer cross-origin requests: JMAP servers are meant to, and Fastmail's does not need checking here until it is run
// against it), Fastmail's rate and size limits, and whether other JMAP servers behave the same. Tested against a stand-in for the calls (test/mailstore.test.mjs), not against a provider.
import { mailCarrier, shardMessage, readShard, withRetry, SHARD } from './mailstore.mjs';

export const HOSTS = new Set(['api.fastmail.com']);
export const FOLDER = 'Foldbase (locked)';
const MAIL = 'urn:ietf:params:jmap:mail', CORE = 'urn:ietf:params:jmap:core', WAIT_MS = 30000;
const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
export const savedToken = (host) => { try { return store().getItem(`eodb-jmap-${host}`) || null; } catch (e) { return null; } };
export const forgetToken = (host) => { try { store().removeItem(`eodb-jmap-${host}`); } catch (e) { /* nothing kept */ } };
export function signIn(host, apiToken) { if (!String(apiToken || '').trim()) throw new Error('Paste the API token from your mail provider.'); store().setItem(`eodb-jmap-${host}`, apiToken.trim()); return apiToken.trim(); }

export function jmapAdapter(host, { token = () => savedToken(host), base = `https://${host}`, retries = 3, limit = 200 } = {}) {
  let session = null, mailbox = null;
  async function http(url, opts = {}) {
    const t = await token(); if (!t) throw new Error('paste your mail API token again');
    const r = await withRetry(async () => fetch(url, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(WAIT_MS) }), { retries });
    if (r.status === 401 || r.status === 403) { forgetToken(host); throw new Error('paste your mail API token again'); }
    return r;
  }
  async function sess() {
    if (session) return session;
    const r = await http(`${base}/jmap/session`); if (!r.ok) throw new Error(`the mail server would not start a session (${r.status})`);
    const j = await r.json(), accountId = (j.primaryAccounts || {})[MAIL]; if (!accountId) throw new Error('that account has no mail');
    for (const k of ['apiUrl', 'uploadUrl', 'downloadUrl']) if (!String(j[k] || '').startsWith(base)) throw new Error('the mail server pointed somewhere else: refused');   // its own address only
    return (session = { accountId, apiUrl: j.apiUrl, uploadUrl: j.uploadUrl, downloadUrl: j.downloadUrl });
  }
  async function api(calls) {
    const s = await sess(), r = await http(s.apiUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ using: [CORE, MAIL], methodCalls: calls.map(([m, a, id]) => [m, { accountId: s.accountId, ...a }, id]) }) });
    if (!r.ok) throw new Error(`the mail server would not answer (${r.status})`);
    const out = (await r.json()).methodResponses || []; for (const [name, body] of out) if (name === 'error') throw new Error(`the mail server refused: ${body.type || 'error'}`);
    return out.map(([, body]) => body);
  }
  async function mailboxId() {
    if (mailbox) return mailbox;
    const [all] = await api([['Mailbox/get', { ids: null, properties: ['id', 'name', 'role', 'parentId'] }, 'g']]), list = all.list || [];
    const archive = list.find((m) => m.role === 'archive'), found = list.find((m) => m.name === FOLDER && (!archive || m.parentId === archive.id || !m.parentId));
    if (found) return (mailbox = found.id);
    const [made] = await api([['Mailbox/set', { create: { m: { name: FOLDER, parentId: archive ? archive.id : null } } }, 's']]);
    if (!made.created || !made.created.m) throw new Error('the mail server would not make its folder');
    return (mailbox = made.created.m.id);
  }
  return {
    shard: SHARD,
    /** this account's id on the server: no other account has it, so it salts the names of what is kept here. It is not sent anywhere. */
    async account() { return (await sess()).accountId; },
    async insert(shard) {
      const s = await sess(), up = await http(s.uploadUrl.replace('{accountId}', encodeURIComponent(s.accountId)), { method: 'POST', headers: { 'content-type': 'message/rfc822' }, body: shardMessage(shard) });
      if (!up.ok) throw new Error(`the mail server would not take the upload (${up.status})`);
      const { blobId } = await up.json(), [done] = await api([['Email/import', { emails: { e: { blobId, mailboxIds: { [await mailboxId()]: true }, keywords: { $seen: true }, receivedAt: new Date().toISOString() } } }, 'i']]);
      if (!done.created || !done.created.e) throw new Error('the mail server would not file the message');
      return done.created.e.id;
    },
    async page(position) {
      const pos = Number(position || 0), [q, g] = await api([
        ['Email/query', { filter: { inMailbox: await mailboxId() }, sort: [{ property: 'receivedAt', isAscending: false }], position: pos, limit }, 'q'],
        ['Email/get', { '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' }, properties: ['id', 'preview'] }, 'g']]);
      return { items: (g.list || []).map((m) => ({ id: m.id, text: m.preview || '' })), next: (q.ids || []).length === limit ? String(pos + limit) : '' };
    },
    async read(id) {
      const [g] = await api([['Email/get', { ids: [id], properties: ['blobId'] }, 'g']]); const m = (g.list || [])[0]; if (!m) return null;
      const s = await sess(), r = await http(s.downloadUrl.replace('{accountId}', encodeURIComponent(s.accountId)).replace('{blobId}', encodeURIComponent(m.blobId)).replace('{name}', 'locked.eml').replace('{type}', 'message%2Frfc822'));
      if (r.status === 404) return null; if (!r.ok) throw new Error(`the mail server would not read (${r.status})`);
      return readShard(await r.text());
    },
    async trash(id) { await api([['Email/set', { destroy: [id] }, 'd']]); },
  };
}
/** a JMAP mailbox as a route for a space */
export function jmapCarrier(host, { token, base, shard = SHARD, fresh = 15000, retries = 3, concurrency = 4, limit, cacheBytes } = {}) {
  if (!HOSTS.has(host) && !base) throw new Error('that mail host is not one Foldbase talks to');
  return mailCarrier(jmapAdapter(host, { token, base, retries, limit }), { shard, fresh, concurrency, cacheBytes });
}
