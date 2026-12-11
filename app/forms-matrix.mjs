// forms-matrix.mjs: public forms carried by a Matrix homeserver, with no server of our own. Every device gets an account of its own, made silently
// (the way the AB app does it): the visitor's to send with, and one "inbox" account of the space to receive with. Nothing readable reaches the
// homeserver: the definition is encrypted under a key that is only in the link, and each reply is sealed to the form's key (forms.mjs).
//   form room (made by the inbox, world readable): a state event says whether the form is open and where its encrypted definition is
//   reply: a new private room made by the visitor, inviting the inbox, holding one event that points at the sealed bytes

export const FORM_EVENT = 'social.hyphae.form', REPLY_EVENT = 'social.hyphae.form.reply';
export const REPLY_ROOM = (formId) => `form-reply:${formId}`;
const SILENT = new Set(['m.login.dummy', 'm.login.terms']);   // sign-up steps that need no person
const te = new TextEncoder(), td = new TextDecoder();
const rand = (n) => [...globalThis.crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** one request; a homeserver that says "slow down" is waited for (a few times), as it asks */
async function request(fetcher, url, init = {}, tries = 4) {
  for (let i = 0; ; i++) {
    const r = await fetcher(url, { cache: 'no-store', ...init });
    if (r.status !== 429 || i >= tries) return r;
    const d = await r.json().catch(() => ({}));
    await new Promise((ok) => setTimeout(ok, Math.min(Number(d.retry_after_ms) || 2000, 30000)));
  }
}
const fail = async (r) => { const d = await r.json().catch(() => ({})); return Object.assign(new Error(r.status === 429 ? 'The server is busy. Try again in a minute.' : d.error || `The server answered ${r.status}.`), { status: r.status, errcode: d.errcode }); };

/** a new account with a random name and password. The password is not kept: the token is enough, and can be revoked by the server. */
export async function register(hs, { fetcher = (...a) => globalThis.fetch(...a), label = 'Foldbase form' } = {}) {
  const url = `${hs}/_matrix/client/v3/register`, post = (body) => request(fetcher, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let r = await post({}), d = await r.json();
  if (r.status !== 401 || !d.session) throw new Error(d.error || 'This server does not allow new accounts.');
  const flow = (d.flows || []).map((f) => f.stages).find((s) => s.every((x) => SILENT.has(x)));
  if (!flow) throw new Error('This server’s sign-up needs a person, so an account cannot be made automatically.');
  let session = d.session, username = `form-${rand(8)}`; const password = rand(24), done = [];
  for (let i = 0; i < flow.length + 5; i++) {
    const stage = flow.find((s) => !done.includes(s)) || flow.at(-1);
    r = await post({ username, password, initial_device_display_name: label, auth: { type: stage, session } }); d = await r.json();
    if (r.ok) return { hs, userId: d.user_id, token: d.access_token };
    if (d.errcode === 'M_USER_IN_USE') { username = `form-${rand(8)}`; continue; }
    if (!d.session) break;
    session = d.session; done.push(...(d.completed || [stage]));
  }
  throw new Error((d && d.error) || 'Sign-up did not finish.');
}

export function client(account, fetcher = (...a) => globalThis.fetch(...a)) {
  const { hs, token, userId } = account, enc = encodeURIComponent;
  const call = async (path, init = {}) => { const r = await request(fetcher, hs + path, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } }); if (!r.ok) throw await fail(r); return r; };
  const json = async (method, path, body) => (await call(path, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })).json();
  const room = (id) => `/_matrix/client/v3/rooms/${enc(id)}`;
  return {
    userId,
    upload: async (bytes) => (await (await call('/_matrix/media/v3/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })).json()).content_uri,
    download: async (mxc) => {
      const m = /^mxc:\/\/([^/?#]+)\/([\w\-=.]+)$/.exec(mxc || '');   // regex-ok: media address format
      if (!m) throw new Error('That is not a media address.');
      return new Uint8Array(await (await call(`/_matrix/client/v1/media/download/${enc(m[1])}/${enc(m[2])}`)).arrayBuffer());
    },
    createRoom: async (body) => (await json('POST', '/_matrix/client/v3/createRoom', body)).room_id,
    setState: (id, type, content) => json('PUT', `${room(id)}/state/${enc(type)}/`, content),
    getState: (id, type) => json('GET', `${room(id)}/state/${enc(type)}/`),
    send: (id, type, content, txn) => json('PUT', `${room(id)}/send/${enc(type)}/${enc(txn)}`, content),
    join: (id) => json('POST', `${room(id)}/join`, {}),
    leave: async (id) => { await json('POST', `${room(id)}/leave`, {}); await json('POST', `${room(id)}/forget`, {}); },
    sync: (since) => json('GET', `/_matrix/client/v3/sync?timeout=0&filter=${enc(JSON.stringify({ room: { timeline: { limit: 10 } }, presence: { types: [] } }))}${since ? `&since=${enc(since)}` : ''}`),      // `since` makes the second look a NEW question: a server may answer an identical one from its cache (Synapse does, for two minutes)
  };
}

/* ---- the definition: encrypted under the link's key ---- */
const aes = (key, use) => globalThis.crypto.subtle.importKey('raw', unb64u(key), 'AES-GCM', false, [use]);
const AAD = te.encode('foldbase-form-def/1');
export const newLinkKey = () => b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
async function sealDef(key, value) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await aes(key, 'encrypt'), te.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
const openDef = async (key, bytes) => JSON.parse(td.decode(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: AAD }, await aes(key, 'decrypt'), bytes.slice(12))));

/* ---- the owner's side ---- */
/** put the form up, or replace what is there: the room and the link's key stay, so the link stays. `body` = { id, def, theme, css, pub } */
export async function publish({ inbox, room, key, body }) {
  const c = client(inbox), k = key || newLinkKey();
  const r = room || await c.createRoom({ preset: 'private_chat', name: 'Form', initial_state: [{ type: 'm.room.history_visibility', state_key: '', content: { history_visibility: 'world_readable' } }] });
  await c.setState(r, FORM_EVENT, { open: true, def: await c.upload(await sealDef(k, body)) });
  return { room: r, key: k };
}
export async function close({ inbox, room }) { const c = client(inbox), now = await c.getState(room, FORM_EVENT); await c.setState(room, FORM_EVENT, { ...now, open: false }); }
export const linkFor = (page, { hs, room, key }) => `${page}#${new URLSearchParams({ s: hs, r: room, k: key })}`;

/** the waiting replies, in the shape forms.collect() reads. Only invitations named for this form are accepted. */
export function inboxOf({ inbox, room: formRoom, formId }) {
  const c = client(inbox), nameIn = (events) => (events || []).find((e) => e.type === 'm.room.name')?.content?.name;
  return {
    async status() {
      let s = await c.sync();
      const invited = Object.entries(s.rooms?.invite || {}).filter(([, v]) => nameIn(v.invite_state?.events) === REPLY_ROOM(formId));
      let joined = 0;
      for (const [id] of invited) {
        try { await c.join(id); joined++; } catch (e) { if (e.status === 429) break; }   // the rest wait for next time
      }
      const rooms = { ...(s.rooms?.join || {}) };      // rooms joined before, and then the ones joined just now: asked for as what changed since the first look, never as the same question twice
      if (joined) Object.assign(rooms, (await c.sync(s.next_batch)).rooms?.join || {});
      const items = [];
      for (const [id, v] of Object.entries(rooms)) {
        const events = [...(v.state?.events || []), ...(v.timeline?.events || [])];
        if (nameIn(events) !== REPLY_ROOM(formId)) continue;
        const e = (v.timeline?.events || []).find((x) => x.type === REPLY_EVENT && x.sender !== inbox.userId);
        if (e && typeof e.content?.mxc === 'string') items.push({ name: `${id} ${e.content.mxc}`, at: Number(e.origin_server_ts) || Date.now() });
      }
      const state = formRoom ? await c.getState(formRoom, FORM_EVENT).catch(() => null) : null;
      return { open: !!state?.open, inbox: items.sort((a, b) => a.at - b.at) };
    },
    get: (_id, name) => c.download(name.split(' ')[1]),
    remove: (_id, name) => c.leave(name.split(' ')[0]),
  };
}

/* ---- the visitor's side ---- */
export async function readForm({ account, room, key }) {
  const c = client(account), state = await c.getState(room, FORM_EVENT).catch((e) => { throw e.status === 401 ? e : new Error('This form could not be found. Check the link.'); });
  if (!state.open) return { open: false };
  let body;
  try { body = await openDef(key, await c.download(state.def)); } catch (e) { if (e.status === 401) throw e; throw new Error('This form could not be opened. The link may be incomplete.'); }
  return { open: true, ...body };   // who receives is in the definition, which only the link's key opens
}
/** send one sealed reply. `progress` remembers how far a try got, so pressing Send again does not make a second copy. */
export async function sendReply({ account, form, sealed, progress = {} }) {
  const c = client(account);
  progress.mxc ||= await c.upload(sealed);
  progress.room ||= await c.createRoom({ preset: 'private_chat', name: REPLY_ROOM(form.id), invite: [form.owner] });
  await c.send(progress.room, REPLY_EVENT, { form: form.id, mxc: progress.mxc }, `r${progress.mxc.slice(-24).replaceAll('/', '')}`);
}
