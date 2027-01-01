// pairs.mjs: talks between two people, with no address either of them has. Accepting an invite makes a secret only those two hold; everything else
// (where their messages are left on a relay, under what names, with what key) is worked out from it, so nothing about a person is the same in two talks.
//
//   by voice     two people on the phone: a number said, six figures read back (keys/ins-figure/meet.mjs), and then `propose` and `join` below. This is how somebody is invited.
//   the invite   only for an introduction, inside a talk that is already sealed, and for links older copies sent: whoever holds one gets in.
//                <app>/link.html#i=  1 | n | relay... | S (32 bytes). One person can take it, and it ends after a week.
//                in a box on the relay made from S:  key/offer  (who asks, what for, a one-time public key), taken away once it is accepted or ended
//                                                    accept     (the other's name, and R sealed to that key). A relay never writes over a name: first come
//                `found`: the two met on the list of people who asked to be found (find.mjs), so neither knows yet that the other is who they say, until they check (`checked`)
//   the secret   made from S and R. Who only carried the link (another chat app, a mail server) has S and not R, and cannot read the talk. Whoever OPENS it
//                first is the one who gets in: the inviter sees the name they gave.
//   the talk     sealed objects in a box made from the secret and the month, so where it is left moves on. Names say who wrote and which message, to those two only:
//                an object named as the receipt of a message is the receipt. Nothing is ever read as ours because it says so: our own words come from our log.
//   the log      `dm-*` entries in the person's own Foldbase, so every device of theirs has the history. The secret is sealed to those devices (kinds.mjs `owners`).
//
//   a new secret when a person takes one of their devices out (`renew`): sealed to a key only the other person's devices hold, signed by this side, left in the old talk.
//                It can be read there by nobody else, the device that was taken out included. What went before stays readable to whoever had the old secret.
//   two things   one person, one way: a talk also carries the way into a link (connect.mjs), over which things are shared; and a link made by a code gives a talk (`propose`, `join`).
//
// typed gap: one secret between two renewals. Whoever gets it (a device of either person) can read what the relay still holds, up to 90 days of it where the other side's app is too old to have it taken off, and until the renewal is heard can write as this person.
import { deadSet } from './history.mjs';
import { httpCarrier } from './net.mjs';
import { watchRelay } from './push-watch.mjs';
import { newBox, boxPublic, isWrapKey, wrapKey, unwrapKey } from './keys/con-figure/pq-wrap.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const DAY = 86_400_000;
export const INVITE_MS = 7 * DAY, PERIOD_MS = 30 * DAY;   // typed gaps: hand-set
export const TEXT_MAX = 8000, NAME_MAX = 80;
const PER_LOOK = 200, PAD = 1024, WATCHED = 24, VOUCHED = 200;   // typed gaps: what is taken in at one look, what sizes are rounded up to, sockets held, folders one person can be known in
const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
const isHex = (s, n) => typeof s === 'string' && s.length === n && [...s].every((c) => '0123456789abcdef'.includes(c));
const b64u = (u) => btoa(String.fromCharCode(...u)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
/** this side's own keys in one talk, made for it: a box others can seal to, and one that signs. `pub` is what the other side is told */
async function newKeys(one = newBox()) { const g = await subtle().generateKey(CURVE, true, ['sign', 'verify']); return { one: hex(one.secret), sign: await subtle().exportKey('jwk', g.privateKey), g: hex(new Uint8Array(await subtle().exportKey('raw', g.publicKey))) }; }
/** `d`: this copy of the app looks for messages under names a relay lets go of. It is told with the keys, so that nobody is left a message where an older copy does not look */
const pubOf = (k) => ({ b: boxPublic(unhex(k.one)), g: k.g, d: 1 });
const peerIn = (a) => (a && isWrapKey(a.b) && isHex(a.g, 130) ? { b: a.b, g: a.g, ...(a.d === 1 ? { d: 1 } : {}) } : null);
/** both sides have told each other their keys. Without it (a talk begun by an older copy) they go with every message */
const toldBoth = (a) => { const peer = peerIn(a); return peer ? { peer, both: 1 } : {}; };
const parse = (t) => { try { return JSON.parse(t) || null; } catch { return null; } };
const short = (s, n = NAME_MAX) => String(s ?? '').trim().slice(0, n);
export const newId = () => hex(random(12));

const WORDS = {
  bad: 'This invite is not complete.', used: 'This invite was used.', ended: 'This invite has ended.', offline: 'The server did not answer.', place: 'There is no place to meet yet.',
  shared: 'Other people can read this Foldbase. Open one of your own first.', own: 'This is your own invite.', have: 'You have this chat already.', blocked: 'You blocked them.', gone: 'That chat is not here.',
};
export class PairError extends Error { constructor(code) { super(WORDS[code] || code); this.code = code; } }

/* ---- what is worked out from a secret ---- */
async function bits(secretHex, info) {
  const base = await subtle().importKey('raw', unhex(secretHex), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('foldbase-pair/1'), info: te.encode(info) }, base, 256));
}
const keyFrom = async (secretHex) => subtle().importKey('raw', await bits(secretHex, 'seal'), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(key, about, value) {
  const text = te.encode(JSON.stringify(value)), plain = new Uint8Array(Math.ceil((text.length + 4) / PAD) * PAD), iv = random(12);
  new DataView(plain.buffer).setUint32(0, text.length); plain.set(text, 4);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(about) }, key, plain)), out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12); return out;
}
async function unseal(key, about, bytes) {
  try {
    const p = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: te.encode(about) }, key, bytes.slice(12)));
    const v = JSON.parse(td.decode(p.slice(4, 4 + new DataView(p.buffer).getUint32(0)))); return v && typeof v === 'object' ? v : null;
  } catch { return null; }
}

/* ---- relays ---- */
const relayOf = (uri) => {
  try { const u = new URL(String(uri).startsWith('relay:') ? String(uri).slice(6) : String(uri)); return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) ? u.href.replace(/\/+$/, '') : null; } catch { return null; }   // regex-ok: a closing slash
};
/** the relays among a space's routes: plain addresses, at most three */
export const relaysOf = (routes) => [...new Set((routes || []).filter((r) => String(r).startsWith('relay:') || String(r).startsWith('http')).map(relayOf).filter(Boolean))].slice(0, 3);

/* ---- the link ---- */
export function inviteLink({ relays, secret }, base) {
  const parts = [Uint8Array.of(1, relays.length), ...relays.flatMap((r) => { const t = te.encode(r); return [Uint8Array.of(t.length), t]; }), unhex(secret)];
  return new URL('link.html', base).href + '#i=' + b64u(Uint8Array.from(parts.flatMap((p) => [...p])));
}
/** a link, or only its code, or null */
export function readInvite(text) {
  const t = String(text || '').trim(), at = t.indexOf('#i='), code = (at >= 0 ? t.slice(at + 3) : t).match(/^[A-Za-z0-9_-]*/)[0];   // regex-ok: a link format; what a chat app adds after it is dropped
  try {
    const b = unb64u(code); if (b[0] !== 1 || b[1] < 1 || b[1] > 3) return null;
    let o = 2; const relays = [];
    for (let i = 0; i < b[1]; i++) { const r = relayOf(td.decode(b.slice(o + 1, o + 1 + b[o]))); if (!r) return null; relays.push(r); o += 1 + b[o]; }
    return b.length === o + 32 ? { relays, secret: hex(b.slice(o)) } : null;
  } catch { return null; }
}
const inviteBox = async (relay, secret) => httpCarrier(relay, { spaceKey: hex(await bits(secret, 'invite')) });
const pairSecret = async (s, r) => hex(await bits(s + r, 'pair'));
const pairId = async (p) => hex(await bits(p, 'id')).slice(0, 24);
/** which invite a talk came from, kept in one's own log, so that its link opened again leads to the talk */
const fromInvite = async (secret) => hex(await bits(secret, 'seen')).slice(0, 32);
const keyText = (id, side, w) => te.encode(JSON.stringify(['foldbase-pair-key/1', id, side, w]));

/** a thing carried by a message: only the shapes this app knows, whatever the other side sent */
export function cleanCard(c) {
  if (!c || typeof c !== 'object') return null;
  if (c.k === 'doc') { const at = String(c.url || '').indexOf('#l='); return at < 0 ? null : { k: 'doc', title: short(c.title, 200) || 'Document', url: 'view.html' + String(c.url).slice(at, at + 2000) }; }   // opened from this app's own address, wherever it said
  if (c.k === 'intro' && isHex(c.id, 24)) return { k: 'intro', id: c.id, name: short(c.name) || 'Someone' };
  if (c.k === 'link' && typeof c.link === 'string' && c.link.length < 8000) return { k: 'link', link: c.link, n: Number(c.n) || 0 };   // the way into what the two share: opened by connect.mjs, never shown
  if (c.k === 'folder' && typeof c.link === 'string' && c.link.length < 8000) return { k: 'folder', link: c.link, t: short(c.t, 200) || 'Folder', ...(c.by && isHex(c.by.key, 64) && isHex(c.by.g, 128) ? { by: { key: c.by.key, g: c.by.g } } : {}) };   // the way into a shared folder (folders.mjs), and which of its keys the sender's is
  if (c.k === 'member' && isHex(c.f, 64) && isHex(c.key, 64) && isHex(c.g, 128)) return { k: 'member', f: c.f, key: c.key, g: c.g };   // "in that folder this key is me": never shown, and believed only by its signature (folders.mjs)
  if ((c.k === 'meet' || c.k === 'invite') && readInvite(c.link)) return { k: c.k, link: String(c.link).slice(0, 2000), name: short(c.name) || 'Someone', ...(isHex(c.id, 24) ? { id: c.id } : {}) };
  if (c.k === 'thing' && c.src && c.src[0] === 'x' && isHex(c.src.slice(1), 24)) return { k: 'thing', src: c.src, f: ['file', 'table', 'sheet', 'note', 'doc'].includes(c.f) ? c.f : 'doc', t: short(c.t, 200) || 'Untitled' };   // one thing sent over what the two share
  return null;
}

/** WHO A TALK IS WITH is for the person's own devices, as its secret is: the name, what they call themselves, and the contact it belongs to go sealed in `who`. A copy of the app from before this shows "Someone". */
const WHO = ['name', 'said', 'me', 'ct', 'title'];
const hideWho = (b) => { const who = {}, rest = { ...b }; for (const k of WHO) if (k in rest) { if (rest[k] !== undefined) who[k] = rest[k]; delete rest[k]; } return { ...rest, name: 'Someone', who: JSON.stringify(who) }; };
const readWho = (b, was = {}) => { const { who, ...rest } = b, w = typeof who === 'string' ? parse(who) : null; if (w) return { ...rest, ...w }; return rest.name === 'Someone' ? { ...rest, ...Object.fromEntries(WHO.filter((k) => was[k] !== undefined).map((k) => [k, was[k]])) } : rest; };   // said again by an older copy, which could not read it: what was known stays

/** everything the log says: people, invites still out, and messages. Only what the owner's own devices wrote counts. */
export function talks(space, now = Date.now()) {
  const own = space.owner(), pairs = new Map(), sets = new Map(), invites = new Map(), ended = new Set(), msgs = new Map(), done = new Map();
  const view = space.view(), dead = deadSet(view), away = space.outOfView ? space.outOfView().all : new Set();   // deleted, hidden or removed: not shown
  for (const e of view) {
    if (!e.op.startsWith('dm-') || e.ok === false || !own.wrote(e)) continue;
    const b = e.body || {};
    if (e.op === 'dm-pair+') pairs.set(b.id, { ...readWho(b, pairs.get(b.id)), ts: (pairs.get(b.id) || {}).ts || b.at });
    else if (e.op === 'dm-pair=') sets.set(b.id, readWho(b, sets.get(b.id)));
    else if (e.op === 'dm-invite+') invites.set(b.id, readWho(b, invites.get(b.id)));
    else if (e.op === 'dm-invite=') ended.add(b.id);
    else if (e.op === 'dm-done+') { const k = b.pair + ':' + b.of, d = done.get(k) || { at: {}, got: false }; if (b.st === 'sent') d.at[b.e || 0] = Math.max(d.at[b.e || 0] ?? -1, b.n ?? -1); done.set(k, { at: d.at, got: d.got || b.st === 'got' }); }
    else if (e.op === 'dm-in+' || e.op === 'dm-out+') { const k = b.pair + ':' + e.op + ':' + b.id; if (!msgs.has(k)) msgs.set(k, { ...b, eid: e.id, mine: e.op === 'dm-out+' }); }
  }
  // taken back by the one who sent it (a `back` message can only take back that side's own)
  const back = new Set([...msgs.values()].filter((m) => m.back).map((m) => `${m.pair}|${m.mine}|${m.back}`));
  for (const m of msgs.values()) { m.taken = back.has(`${m.pair}|${m.mine}|${m.id}`); m.out = m.taken || !!m.back || dead.has(m.eid) || away.has(m.eid); }
  const by = new Map([...pairs.keys()].map((id) => [id, []]));
  for (const m of msgs.values()) if (by.has(m.pair)) { const d = done.get(m.pair + ':' + m.id) || { at: {}, got: false }; by.get(m.pair).push(m.mine ? { ...m, n: d.at[pairs.get(m.pair).e || 0] ?? -1, got: d.got } : m); }   // left under a secret since changed: left again
  return {
    pairs: [...pairs.values()].filter((p) => !(sets.get(p.id) || {}).gone).map((p) => { const all = by.get(p.id).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)), link = (m) => !!m.card && m.card.k === 'link', quiet = (m) => link(m) || (!!m.card && m.card.k === 'member');
      return { ...p, name: (sets.get(p.id) || {}).name || p.name, ...('ct' in (sets.get(p.id) || {}) ? { ct: sets.get(p.id).ct } : {}), blocked: !!(sets.get(p.id) || {}).blocked, checked: !!(sets.get(p.id) || {}).checked, all, messages: all.filter((m) => !quiet(m) && !m.out), links: all.filter((m) => link(m) && !m.out) }; }),
    invites: [...invites.values()].filter((i) => !ended.has(i.id)).map((i) => ({ ...i, over: i.until < now })),
  };
}

/** `space`: the person's own. `routes()`: where their invites may meet. `onChange()`: something was written. */
export function pairs(space, { routes = () => [], base = () => globalThis.location?.href, now = Date.now, onChange = () => {}, WS } = {}) {
  const period = () => Math.floor(now() / PERIOD_MS), opened = new Map(), looked = new Map(), names = new Map(), watchers = new Map(), down = new Map();
  const isDown = (r) => (down.get(r) || 0) > Date.now();   // passed over for a minute, and only while another place answers
  let busy = null, again = false, shut = false;
  const wrote = async () => { await settle(); onChange(); };
  const mine = () => { if (space.mirror || !space.owner().here || (space.audience && space.audience() === 'others')) throw new PairError('shared'); };
  const putPair = (b) => space.appendSealed('dm-pair+', hideWho(b));
  let kept = null;
  const settle = async () => { await space.settle(); kept = null; };   // an entry counts once it is signed: what was read before that is read again
  /** talks(), read again only when the log has grown, or a few seconds have passed (who is the owner can change without it) */
  const list = () => { const v = space.view(), last = v.length ? v[v.length - 1].id : ''; if (!kept || kept.n !== v.length || kept.last !== last || Math.abs(now() - kept.at) > 5000) kept = { n: v.length, last, at: now(), t: talks(space, now()) }; return kept.t; };
  const find = (id) => { const p = list().pairs.find((x) => x.id === id); if (!p) throw new PairError('gone'); return p; };
  const keys = new Map();
  const keyOf = async (p) => keys.get(p.s) || keys.set(p.s, await keyFrom(p.s)).get(p.s);
  const other = (side) => (side === 'a' ? 'b' : 'a');
  const nameFor = async (p, what, n, side, id) => { const k = `${p.s}|${what}|${n}|${side}|${id}`; return names.get(k) || names.set(k, 'm/' + hex(await bits(p.s, `${what}|${n}|${side}|${id}`))).get(k); };
  /* A relay lets go of a name that begins key/ and of no other (relay.mjs), so a message is left under one and taken off once it has arrived; its receipt goes after it. */
  const loose = (name) => 'key/' + name.slice(name.indexOf('/') + 1), lies = (names, name) => (names.has(loose(name)) ? loose(name) : names.has(name) ? name : null), easy = (p) => !!(keysOf(p).peer || {}).d;
  const off = (box, name) => box.del(loose(name)).catch(() => {});
  const boxAt = async (relay, p, n) => httpCarrier(relay, { spaceKey: hex(await bits(p.s, 'box|' + n)) });
  /** put, where the same name already being there is as good */
  const put = async (box, name, bytes) => { try { await box.putNew(name, bytes); } catch (e) { if (e.status !== 409) throw e; } };

  async function invite({ name, me, card = null, ct = '', x = '', places = null, found = 0 }) {   // `x`: the first message, which goes inside the invite   // `ct`: the contact it is for, so that two people of one name stay two
    mine();
    const relays = relaysOf(places || routes()); if (!relays.length) throw new PairError('place');   // `places`: for somebody found on the list, who goes only where their own copy already goes
    const secret = hex(random(32)), k = await newKeys(), until = now() + INVITE_MS, id = newId();
    const offer = await seal(await keyFrom(secret), 'offer', { v: 1, name: short(me), x: String(x || '').slice(0, TEXT_MAX), card: cleanCard(card), box: pubOf(k).b, g: k.g, d: 1, until });
    let at = null;
    at = await Promise.any(relays.map(async (r) => { await (await inviteBox(r, secret)).putNew('key/offer', offer); return r; })).catch(() => null);   // the first that takes it; a slow one is not waited for
    if (!at) throw new PairError('offline');
    const meet = [at, ...relays.filter((r) => r !== at)];
    await space.appendSealed('dm-invite+', { ...hideWho({ name: short(name) || 'Someone', me: short(me), title: card ? short(card.title, 200) : '', ...(ct ? { ct } : {}) }), id, ...(found ? { found: 1 } : {}), ...(card ? { card: cleanCard(card) } : {}), ...(x ? { x: String(x).slice(0, TEXT_MAX) } : {}), at: now(), relays: meet, until, s: JSON.stringify({ secret, ...k }) });
    await wrote(); return { id, link: inviteLink({ relays: meet, secret }, base()), until };
  }
  /** what an invite says, before anything is answered */
  async function look(link, { known = [] } = {}) {   // `known`: places the caller vouches for, beside this space's own
    const i = readInvite(link); if (!i || i.relays.some((r) => r.startsWith('http://') && !relaysOf(routes()).includes(r) && !known.includes(r))) throw new PairError('bad');   // a place on this very computer is nobody else's to name
    if (list().invites.some((x) => x.s && JSON.parse(x.s).secret === i.secret)) throw new PairError('own');
    const from = await fromInvite(i.secret), had = list().pairs.find((x) => x.inv === from);
    if (had) throw Object.assign(new PairError('have'), { pair: had.id });
    const box = await inviteBox(i.relays[0], i.secret); let bytes, names;
    try { bytes = await box.get('key/offer'); names = bytes ? [] : await box.list(); } catch { throw new PairError('offline'); }
    if (!bytes) throw new PairError(names.includes('accept') ? 'used' : 'ended');
    const o = await unseal(await keyFrom(i.secret), 'offer', bytes); if (!o || o.v !== 1) throw new PairError('bad');
    if (!(o.until > now())) throw new PairError('ended');
    return { ...i, name: short(o.name) || 'Someone', x: String(o.x || '').slice(0, TEXT_MAX), card: cleanCard(o.card), box: o.box, g: o.g, d: o.d, until: o.until };
  }
  /** `seen`: what look() gave. Asked again after a broken connection, the same answer is sent, so it is not taken for somebody else's */
  async function accept(seen, { me, name, via, found }) {
    mine();
    if (!seen.answer) { const r = hex(random(32)); seen.r = r; seen.k = await newKeys(); seen.answer = await seal(await keyFrom(seen.secret), 'accept', { v: 1, name: short(me) || 'Someone', ...pubOf(seen.k), w: await wrapKey(seen.box, r), at: now() }); }
    const box = await inviteBox(seen.relays[0], seen.secret);
    try { await box.putNew('accept', seen.answer); } catch (e) { throw new PairError(e.status === 409 ? 'used' : 'offline'); }
    const s = await pairSecret(seen.secret, seen.r), id = await pairId(s);
    await putPair({ id, name: short(name) || seen.name, me: short(me), side: 'b', relays: seen.relays, at: now(), inv: await fromInvite(seen.secret), ...(via ? { via } : {}), ...(found ? { found: 1 } : {}), s, k: JSON.stringify({ ...seen.k, ...toldBoth({ b: seen.box, g: seen.g, d: seen.d }) }) });
    if (seen.card || seen.x) await space.append('dm-in+', { id: id, pair: id, x: seen.x || '', at: now(), ...(seen.card ? { card: seen.card } : {}) });
    await box.del('key/offer').catch(() => {});   // read once: the inviter's device removes it too
    await wrote(); return id;
  }
  async function endInvite(id) {
    const i = list().invites.find((x) => x.id === id); if (!i) return;
    await (await inviteBox(i.relays[0], JSON.parse(i.s).secret)).del('key/offer').catch(() => {});
    await space.append('dm-invite=', { id }); await wrote();
  }
  const linkOf = (id) => { const i = list().invites.find((x) => x.id === id); return i && i.s ? inviteLink({ relays: i.relays, secret: JSON.parse(i.s).secret }, base()) : null; };

  async function send(pair, x, card = null, more = {}) {
    mine(); const p = find(pair); if (p.blocked) throw new PairError('blocked');
    const id = more.id || newId(); await space.append('dm-out+', { id, pair, x: String(x || '').slice(0, TEXT_MAX), at: Math.max(now(), ((p.messages.at(-1) || {}).at || 0) + 1), ...(card ? { card } : {}), ...(more.to ? { to: more.to } : {}) });
    await wrote(); post(pair).catch(() => {}); tick(); return id;
  }
  /** unsend one of this side's messages: a place that still holds it loses it, and the other side is told to take it away. They may already have a copy */
  async function takeBack(pair, of) {
    mine(); const p = find(pair), m = p.all.find((x) => x.mine && x.id === of); if (!m || m.taken || !isHex(of, 24)) return;
    await space.append('dm-out+', { id: newId(), pair, x: '', back: of, at: Math.max(now(), ((p.all.at(-1) || {}).at || 0) + 1) }); await wrote();
    if (m.n >= 0) { const name = await nameFor(p, 'msg', m.n, p.side, of); await Promise.all(p.relays.map(async (r) => off(await boxAt(r, p, m.n), name))); }
    post(pair).catch(() => {}); tick();
  }
  const set = async (pair, change) => { mine(); const p = find(pair); await space.appendSealed('dm-pair=', hideWho({ id: pair, name: p.name, ct: p.ct || '', blocked: p.blocked, ...(p.checked ? { checked: 1 } : {}), ...change })); if (change.blocked) unwatch(pair); await wrote(); };

  /* two people who both know this person: each says yes, and the link between them passes through here once */
  async function introduce(one, two) { const id = newId(), a = find(one), b = find(two); return send(a.id, '', { k: 'intro', id, name: b.name }, { to: b.id }); }
  async function meet(pair, card, me) { const { link } = await invite({ name: card.name, me }); return send(pair, '', { k: 'meet', id: card.id, link, name: card.name }); }
  async function forward(p) {
    for (const m of p.messages) {
      if (m.mine || !m.card || m.card.k !== 'meet') continue;
      const asked = p.messages.find((q) => q.mine && q.card && q.card.k === 'intro' && q.card.id === m.card.id && q.to); if (!asked) continue;   // only what this person started
      const to = list().pairs.find((x) => x.id === asked.to); if (!to || to.blocked || to.messages.some((q) => q.mine && q.id === m.card.id)) continue;
      await space.append('dm-out+', { id: m.card.id, pair: to.id, x: '', at: now(), card: { k: 'invite', link: m.card.link, name: p.name } });
    }
  }

  /** invites that were answered become people; ones that are over are taken away */
  async function answers() {
    let n = 0;
    for (const i of list().invites) {
      if (!i.s) continue; const { secret, ...k } = JSON.parse(i.s), { one } = k, box = await inviteBox(i.relays[0], secret);
      let bytes; try { bytes = await box.get('accept'); } catch { continue; }
      const a = bytes && await unseal(await keyFrom(secret), 'accept', bytes), r = a && a.at <= i.until && await unwrapKey(unhex(one), a.w);
      if (r && isHex(r, 64)) {
        const s = await pairSecret(secret, r), id = await pairId(s);
        await putPair({ id, name: i.name === 'Someone' ? short(a.name) : i.name, said: short(a.name), me: i.me, side: 'a', relays: i.relays, at: now(), inv: await fromInvite(secret), ...(i.ct ? { ct: i.ct } : {}), ...(i.found ? { found: 1 } : {}), s, k: JSON.stringify({ ...(k.sign ? k : await newKeys({ secret: unhex(one) })), ...toldBoth(a) }) });
        if (i.card || i.x) { await space.append('dm-out+', { id, pair: id, x: i.x || '', at: i.at || now(), ...(i.card ? { card: i.card } : {}) }); await space.append('dm-done+', { of: id, pair: id, st: 'got' }); }   // it went with the invite
        n++;
      } else if (!bytes && !i.over) continue;
      await box.del('key/offer').catch(() => {});
      await space.append('dm-invite=', { id: i.id }); n++;
    }
    return n;
  }

  async function lookIn(p) {
    const key = await keyOf(p), at = period(), first = Math.max(Math.floor(p.ts / PERIOD_MS) - 1, at - 3); let n = 0, told = 0;
    const known = new Set(p.all.filter((m) => !m.mine).map((m) => m.id)), waiting = p.all.filter((m) => m.mine && !m.got); let end = (p.all.at(-1) || {}).at || 0, heard = false;
    await Promise.all(p.relays.map(async (relay) => { for (let k = at + ((now() % PERIOD_MS) > PERIOD_MS - 2 * DAY ? 1 : 0); k >= first; k--) {
      // this month at every look; last month now and then; older ones once
      const mark = relay + p.id + k, last = looked.get(mark) || 0; if (k < at && last && (k < at - 1 || now() - last < 600_000)) continue;
      const box = await boxAt(relay, p, k); let names; if (isDown(relay) && p.relays.some((r) => !isDown(r))) break; try { names = new Set(await box.list()); } catch { down.set(relay, Date.now() + 60_000); break; }
      looked.set(mark, now());
      for (const m of waiting) if (!m.got && lies(names, await nameFor(p, 'got', k, other(p.side), m.id))) { m.got = true; await space.append('dm-done+', { of: m.id, pair: p.id, st: 'got' }); n++; }
      const gone = p.all.filter((m) => m.mine && m.got); if (gone.length) await settle(); for (const m of gone) { const l = lies(names, await nameFor(p, 'msg', k, p.side, m.id)); if (l && l === loose(l)) off(box, l); }   // it has arrived: taken off, once that is written down here
      const skip = new Set(); const aside = (name) => skip.add(name).add(loose(name)); for (const m of p.all) { aside(await nameFor(p, 'msg', k, m.mine ? p.side : other(p.side), m.id)); aside(await nameFor(p, 'got', k, m.mine ? other(p.side) : p.side, m.id)); }
      const receipt = async (id) => { const had = await nameFor(p, 'got', k, p.side, id), name = easy(p) ? loose(had) : had; if (!lies(names, had)) (async () => put(box, name, await seal(key, name, {})))().catch(() => {}); };   // not waited for: it may cost work at a full place
      for (const id of known) { if (lies(names, await nameFor(p, 'msg', k, other(p.side), id))) { heard = true; await receipt(id); } else { const l = lies(names, await nameFor(p, 'got', k, p.side, id)); if (l && l === loose(l)) off(box, l); } }
      let took = 0; const fresh = [];
      for (const name of names) {
        if (skip.has(name) || opened.has(relay + name)) continue; if (took++ >= PER_LOOK) break;
        let bytes; try { bytes = await box.get(name); } catch { break; }
        const m = bytes && await unseal(key, name, bytes); opened.set(relay + name, 1);
        if (!m || !isHex(m.id, 24) || loose(name) !== loose(await nameFor(p, 'msg', k, other(p.side), m.id))) continue;   // a receipt, or not theirs to say
        heard = true; if (m.key) { if (await newSecret(p, m.key)) return; continue; } if (peerIn(m)) await meet_(p, m);
        fresh.push(m);
      }
      // in the order they were written, after what is already here: a reply never stands above what it answers, whatever the two clocks say
      for (const m of fresh.sort((x, y) => (Number(x.at) || 0) - (Number(y.at) || 0))) {
        if (!known.has(m.id)) {
          known.add(m.id); const card = cleanCard(m.card); if (card && card.k === 'member') { if (await vouch(p, card)) n++; continue; } end = Math.max(Math.min(Number(m.at) || now(), now()), end + 1);
          await space.append('dm-in+', { id: m.id, pair: p.id, x: String(m.x || '').slice(0, TEXT_MAX), at: end, ...(card ? { card } : {}), ...(isHex(m.back, 24) ? { back: m.back } : {}) }); n++;
        }
      }
      if (fresh.length) await settle(); for (const m of fresh) await receipt(m.id);   // kept here first: the receipt is what has it taken off there
      if (n > told) { told = n; await settle(); onChange(); }   // shown as soon as one place has it, not when the slowest has answered
    } }));
    if (heard || n) await forgetOld(p);
    return n;
  }
  /** what the other side says its key is in a shared folder: kept with this talk's own keys, sealed to this person's devices. Nothing of it goes into the folder */
  async function vouch(p, c) {
    const now_ = list().pairs.find((x) => x.id === p.id), k = now_ && keysOf(now_); if (!k || !now_.s) return false; const had = (k.in || {})[c.f]; if (had && had.key === c.key && had.g === c.g) return false;
    const { [c.f]: old, ...rest } = k.in || {}; await say(now_, { k: JSON.stringify({ ...k, in: Object.fromEntries([...Object.entries(rest).slice(1 - VOUCHED), [c.f, { key: c.key, g: c.g }]]) }) }); return true;
  }
  /** who, of the people talked with, says they are in folder `f`: [{ pair, name, ct, key, g, asked }]. The signature is folders.mjs's to check. `asked`: this person sent them a way into it */
  const vouched = (f) => list().pairs.flatMap((p) => { const c = [(keysOf(p).in || {})[f], ...p.all.filter((m) => !m.mine && m.card && m.card.k === 'folder' && m.card.by).map((m) => m.card.by)].filter(Boolean), asked = p.all.some((m) => m.mine && m.card && m.card.k === 'folder' && m.card.f === f); return c.map((x) => ({ pair: p.id, name: p.name, ct: p.ct || '', key: x.key, g: x.g, asked })); });
  /* ---- a new secret for a talk that goes on ---- */
  const keysOf = (p) => parse(p.k) || {};
  const say = async (p, more) => { await putPair({ id: p.id, name: p.name, ...(p.said ? { said: p.said } : {}), me: p.me, side: p.side, relays: p.relays, at: p.at, ...(p.via ? { via: p.via } : {}), ...(p.ct ? { ct: p.ct } : {}), ...(p.inv ? { inv: p.inv } : {}), ...(p.found ? { found: 1 } : {}), ...(p.e ? { e: p.e } : {}), s: p.s, ...(p.k ? { k: p.k } : {}), ...more }); await settle(); };
  /** what the other side says its keys are, in a talk begun before both told each other */
  async function meet_(p, m) { const now_ = list().pairs.find((x) => x.id === p.id) || p, k = keysOf(now_), peer = peerIn(m); if (!k.one || (k.peer && k.peer.b === peer.b && k.peer.g === peer.g && (k.peer.d || !peer.d))) return; await say(now_, { k: JSON.stringify({ ...k, peer }) }); }
  /** the old secret goes once the other side was heard under the new one */
  async function forgetOld(p) { const now_ = list().pairs.find((x) => x.id === p.id), k = now_ && keysOf(now_); if (k && k.was && now_.s === p.s) { delete k.was; await say(now_, { k: JSON.stringify(k) }); } }
  /** the other side took a device out: take the talk's new secret, if that side signed it. Both at once: the one who invited is followed */
  async function newSecret(p, m) {
    const now_ = list().pairs.find((x) => x.id === p.id), k = now_ && keysOf(now_); if (!k || !k.peer || !m || !m.w || !isHex(m.g, 128)) return false;
    const crossed = p.s !== now_.s; if (crossed && !(k.was && k.was.s === p.s && p.side === 'b')) return false; const own = crossed ? k.was.old : k;   // crossed: both changed it at once. It was sealed to the keys this side had then
    try {
      const check = await subtle().importKey('raw', unhex(k.peer.g), CURVE, false, ['verify']); if (!await subtle().verify(SIGN, check, unhex(m.g), keyText(p.id, other(p.side), m.w))) return false;
      const v = parse(td.decode(unhex(await unwrapKey(unhex(own.one), m.w)))), peer = peerIn(v); if (!peer || !isHex(v.s, 64)) return false;
      await say(now_, { s: v.s, e: Math.max(now_.e || 0, Number(v.e) || 0) + (crossed ? 1 : 0), k: JSON.stringify({ one: own.one, sign: own.sign, g: own.g, peer, both: 1, ...(k.in ? { in: k.in } : {}), ...(crossed ? { again: 1 } : {}) }) }); unwatch(p.id); return true;   // `again`: the device this side took out holds the keys that opened it
    } catch { return false; }
  }
  /** leave the word of a new secret in the old talk, and look there for the other side's, until that side is heard under the new one */
  async function handOver(p) {
    const { was } = keysOf(p); if (!was) return false; const old = { ...p, s: was.s, all: [], messages: [] }, key = await keyOf(old), at = period(); let left = false;
    for (const relay of p.relays) try {
      const box = await boxAt(relay, old, at), mine_ = await nameFor(old, 'msg', at, p.side, was.id), names = await box.list();
      if (!names.includes(mine_)) await put(box, mine_, await seal(key, mine_, { id: was.id, key: was.key })); left = true;
      if (p.side === 'b') for (const name of names) { if (name === mine_ || opened.has(relay + name)) continue; const bytes = await box.get(name), m = bytes && await unseal(key, name, bytes); opened.set(relay + name, 1); if (m && m.key && isHex(m.id, 24) && name === await nameFor(old, 'msg', at, 'a', m.id) && await newSecret(old, m.key)) return true; }
    } catch { /* the next place, or the next time */ }
    return left;
  }
  /** this person took one of their devices out: every talk goes on under a secret it cannot learn. Gives the names of those whose app is too old to follow */
  async function renew() {
    mine(); const left = [];
    for (const i of list().invites) if (!i.over) await endInvite(i.id);   // that device could answer them
    for (const p of list().pairs) if (p.s && !await renewOne(p)) { left.push(p.name); await say(p, { k: JSON.stringify({ ...keysOf(p), due: 1 }) }); }   // done as soon as they have told their keys
    await wrote(); await tick(); return left;
  }
  async function renewOne(p) {
    const k = keysOf(p); if (!k.peer || !k.sign) return false;
    const s = hex(random(32)), next = await newKeys(), e = (p.e || 0) + 1, w = await wrapKey(k.peer.b, hex(te.encode(JSON.stringify({ s, e, ...pubOf(next) }))));
    const g = hex(new Uint8Array(await subtle().sign(SIGN, await subtle().importKey('jwk', k.sign, CURVE, false, ['sign']), keyText(p.id, p.side, w))));
    await say(p, { s, e, k: JSON.stringify({ ...next, peer: k.peer, both: 1, ...(k.in ? { in: k.in } : {}), was: { s: p.s, id: newId(), key: { w, g }, old: { one: k.one, sign: k.sign, g: k.g } } }) }); unwatch(p.id); return true;
  }

  /* ---- a talk made over a link two devices already have (connect.mjs) ---- */
  /** begin one: gives { id, text }; `text` goes to the other end over the link, and what comes back goes to `learn` */
  /** `places`: where the talk goes when this Foldbase names no relay that somebody elsewhere can reach */
  async function propose({ me, name, ct = '', places = null }) {
    mine(); const all = relaysOf(routes()), far = all.filter((r) => r.startsWith('https:')), relays = places && !far.length ? relaysOf(places) : places ? far : all; if (!relays.length) throw new PairError('place'); const s = hex(random(32)), k = await newKeys(), id = await pairId(s);
    await putPair({ id, name: short(name) || 'Someone', me: short(me), side: 'a', relays, at: now(), ...(ct ? { ct } : {}), s, k: JSON.stringify(k) }); await wrote();
    return { id, text: JSON.stringify({ s, relays, name: short(me), ...pubOf(k) }) };
  }
  async function join(text, { me, name }) {
    mine(); const o = parse(text), peer = peerIn(o), relays = relaysOf(o && o.relays); if (!peer || !isHex(o.s, 64) || !relays.length) throw new PairError('bad'); const k = await newKeys(), id = await pairId(o.s);
    if (!list().pairs.some((p) => p.id === id)) { await putPair({ id, name: short(o.name) || short(name) || 'Someone', me: short(me), side: 'b', relays, at: now(), s: o.s, k: JSON.stringify({ ...k, ...toldBoth(peer) }) }); await wrote(); }
    return { id, text: JSON.stringify({ name: short(me), ...pubOf(keysOf(find(id))) }) };
  }
  /** `keep`: the name this person gave them stays, and what they call themselves is kept beside it */
  async function learn(id, text, { keep = false } = {}) { const p = find(id), o = parse(text), k = keysOf(p); if (!peerIn(o) || k.peer) return; await say(p, { ...(short(o.name) ? { [keep ? 'said' : 'name']: short(o.name) } : {}), k: JSON.stringify({ ...k, ...toldBoth(o) }) }); await wrote(); }
  /** 32 bytes only this side of this talk holds, the same on each of the person's devices */
  /** a secret of this talk for another use (`info` names it), the same for both people: the radio's (mesh-seal.mjs). The talk's own secret stays here */
  const sharedBits = async (id, info) => hex(await bits(find(id).s, `shared|${info}`));
  const ownBits = async (id, info) => { const k = keysOf(find(id)); return k.one ? hex(await bits(k.one, info)) : null; };
  const keysHere = async (p) => { if (!p.k) await say(p, { k: JSON.stringify(await newKeys()) }); };   // a talk from before both sides had keys of their own

  async function flush(p) {
    const key = await keyOf(p), at = period(); let n = 0; const k = keysOf(p), tell = k.one && (!k.both || !(k.peer || {}).d) ? pubOf(k) : {};
    for (const m of p.all) {
      if (!m.mine || m.taken || m.got || (m.n >= 0 && m.n > at - 2)) continue;   // left where they no longer look, and never collected: left again
      const plain = await nameFor(p, 'msg', at, p.side, m.id), name = easy(p) ? loose(plain) : plain, bytes = await seal(key, name, { id: m.id, x: m.x, at: m.at, ...(m.card ? { card: m.card } : {}), ...(m.back ? { back: m.back } : {}), ...tell });
      const ok = await Promise.any(p.relays.map(async (relay) => put(await boxAt(relay, p, at), name, bytes))).then(() => true, () => false);   // sent once one has it; the others go on taking it
      if (!ok) break;   // in order
      await space.append('dm-done+', { of: m.id, pair: p.id, st: 'sent', n: at, ...(p.e ? { e: p.e } : {}) }); n++;
    }
    return n;
  }
  const unwatch = (id) => { const w = watchers.get(id); if (w) { w.w.close(); watchers.delete(id); } };
  async function watch(list) {
    if (WS === null) return; const at = period(), near = list.slice().sort((a, b) => ((b.messages.at(-1) || b).at) - ((a.messages.at(-1) || a).at)).slice(0, WATCHED), want = new Set(near.map((p) => p.id));
    for (const id of [...watchers.keys()]) if (!want.has(id) || watchers.get(id).at !== at) unwatch(id);
    for (const p of near) if (!watchers.has(p.id)) { const spaceKey = hex(await bits(p.s, 'box|' + at)); if (shut) return; watchers.set(p.id, { at, w: watchRelay(p.relays[0], { spaceKey, onNotice: () => tick(), ...(WS ? { WS } : {}) }) }); }
  }
  /** answer, collect and send. One at a time; asked for meanwhile, it runs once more */
  // what waits for one person goes out in its own turn: not behind a look at every talk and place
  const posting = new Map();
  const post = (pair) => { const next = (posting.get(pair) || Promise.resolve()).then(async () => { if (shut) return 0; const p = list().pairs.find((x) => x.id === pair); if (!p || p.blocked || !p.s) return 0; const n = await flush(p); if (n) { await settle(); onChange(); } return n; }).catch((e) => { if (shut) return 0; throw e; }); /* closed meanwhile, as when the private area locks: it goes when it is open again */ posting.set(pair, next.catch(() => 0)); return next; };
  function tick() {
    if (busy) { again = true; return busy; }
    return (busy = (async () => {
      let n = 0;
      try {
        do {
          again = false; try { mine(); } catch { return n; }
          n += await answers(); await settle();
          for (const p of list().pairs) if (!p.blocked && p.s) { await keysHere(p); if (keysOf(p).again || (keysOf(p).due && keysOf(p).peer)) { await renewOne(p); } await handOver(list().pairs.find((x) => x.id === p.id) || p); } await settle();
          let got = 0;
          const each = async (f) => { const l = list().pairs.filter((p) => !p.blocked && p.s); for (let i = 0; i < l.length && !shut; i += 6) for (const x of await Promise.all(l.slice(i, i + 6).map(f))) got += x; };
          await each(lookIn);
          if (got) await settle();
          for (const p of list().pairs) if (!p.blocked && p.s) { await forward(p); }
          await settle();
          await each((p) => post(p.id));
          n += got; await settle(); if (!shut) await watch(list().pairs.filter((p) => !p.blocked && p.s));
        } while (again && !shut);
      } catch (e) { if (!shut) throw e; } finally { busy = null; if (n && !shut) onChange(); }
      return n;
    })());
  }
  return { vouched, contact: (id, ct) => set(id, { ct: String(ct || '') }), takeBack, renew, propose, join, learn, ownBits, sharedBits, drop: (id) => set(id, { gone: true }), invite, look, accept, endInvite, linkOf, send, introduce, meet, rename: (id, name) => set(id, { name: short(name) }), checked: (id) => set(id, { checked: 1 }), block: (id, on = true) => set(id, { blocked: on }), tick, list, close() { shut = true; for (const id of [...watchers.keys()]) unwatch(id); } };
}
