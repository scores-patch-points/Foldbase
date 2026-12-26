// pairs.mjs: talks between two people, with no address either of them has. Accepting an invite makes a secret only those two hold; everything else
// (where their messages are left on a relay, under what names, with what key) is worked out from it, so nothing about a person is the same in two talks.
//
//   the invite   <app>/link.html#i=  1 | n | relay... | S (32 bytes). One person can take it, and it ends after a week.
//                in a box on the relay made from S:  key/offer  (who asks, what for, a one-time public key), taken away once it is accepted or ended
//                                                    accept     (the other's name, and R sealed to that key). A relay never writes over a name: first come
//   the secret   made from S and R. Who only carried the link (another chat app, a mail server) has S and not R, and cannot read the talk. Whoever OPENS it
//                first is the one who gets in: the inviter sees the name they gave.
//   the talk     sealed objects in a box made from the secret and the month, so where it is left moves on. Names say who wrote and which message, to those two only:
//                an object named as the receipt of a message is the receipt. Nothing is ever read as ours because it says so: our own words come from our log.
//   the log      `dm-*` entries in the person's own Foldbase, so every device of theirs has the history. The secret is sealed to those devices (kinds.mjs `owners`).
//
// typed gap: one secret for the whole talk. Whoever gets it (a device of either person) can read what the relay still holds, up to 90 days of it.
import { httpCarrier } from './net.mjs';
import { watchRelay } from './push-watch.mjs';
import { newBox, wrapKey, unwrapKey } from './keys/con-figure/pq-wrap.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const DAY = 86_400_000;
export const INVITE_MS = 7 * DAY, PERIOD_MS = 30 * DAY;   // typed gaps: hand-set
export const TEXT_MAX = 8000, NAME_MAX = 80;
const PER_LOOK = 200, PAD = 1024, WATCHED = 24;           // typed gaps: what is taken in at one look, what sizes are rounded up to, sockets held
const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
const isHex = (s, n) => typeof s === 'string' && s.length === n && [...s].every((c) => '0123456789abcdef'.includes(c));
const b64u = (u) => btoa(String.fromCharCode(...u)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const short = (s, n = NAME_MAX) => String(s ?? '').trim().slice(0, n);
export const newId = () => hex(random(12));

const WORDS = {
  bad: 'This invite is not complete.', used: 'This invite was used.', ended: 'This invite has ended.', offline: 'The server did not answer.', place: 'There is no place to meet yet.',
  shared: 'Other people can read this Foldbase. Open one of your own first.', own: 'This is your own invite.', blocked: 'You blocked them.', gone: 'That chat is not here.',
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
  const t = String(text || '').trim(), at = t.indexOf('#i='), code = at >= 0 ? t.slice(at + 3) : t;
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

/** a thing carried by a message: only the shapes this app knows, whatever the other side sent */
export function cleanCard(c) {
  if (!c || typeof c !== 'object') return null;
  if (c.k === 'doc') { const at = String(c.url || '').indexOf('#l='); return at < 0 ? null : { k: 'doc', title: short(c.title, 200) || 'Document', url: 'view.html' + String(c.url).slice(at, at + 2000) }; }   // opened from this app's own address, wherever it said
  if (c.k === 'intro' && isHex(c.id, 24)) return { k: 'intro', id: c.id, name: short(c.name) || 'Someone' };
  if ((c.k === 'meet' || c.k === 'invite') && readInvite(c.link)) return { k: c.k, link: String(c.link).slice(0, 2000), name: short(c.name) || 'Someone', ...(isHex(c.id, 24) ? { id: c.id } : {}) };
  return null;
}

/** everything the log says: people, invites still out, and messages. Only what the owner's own devices wrote counts. */
export function talks(space, now = Date.now()) {
  const own = space.owner(), pairs = new Map(), sets = new Map(), invites = new Map(), ended = new Set(), msgs = new Map(), done = new Map();
  for (const e of space.view()) {
    if (!e.op.startsWith('dm-') || e.ok === false || !own.wrote(e)) continue;
    const b = e.body || {};
    if (e.op === 'dm-pair+') pairs.set(b.id, { ...b, ts: (pairs.get(b.id) || {}).ts || b.at });
    else if (e.op === 'dm-pair=') sets.set(b.id, b);
    else if (e.op === 'dm-invite+') invites.set(b.id, b);
    else if (e.op === 'dm-invite=') ended.add(b.id);
    else if (e.op === 'dm-done+') { const k = b.pair + ':' + b.of, d = done.get(k) || { n: -1, got: false }; done.set(k, { n: Math.max(d.n, b.n ?? -1), got: d.got || b.st === 'got' }); }
    else if (e.op === 'dm-in+' || e.op === 'dm-out+') { const k = b.pair + ':' + e.op + ':' + b.id; if (!msgs.has(k)) msgs.set(k, { ...b, mine: e.op === 'dm-out+' }); }
  }
  const by = new Map([...pairs.keys()].map((id) => [id, []]));
  for (const m of msgs.values()) if (by.has(m.pair)) by.get(m.pair).push(m.mine ? { ...m, ...(done.get(m.pair + ':' + m.id) || { n: -1, got: false }) } : m);
  return {
    pairs: [...pairs.values()].map((p) => ({ ...p, name: (sets.get(p.id) || {}).name || p.name, blocked: !!(sets.get(p.id) || {}).blocked, messages: by.get(p.id).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)) })),
    invites: [...invites.values()].filter((i) => !ended.has(i.id)).map((i) => ({ ...i, over: i.until < now })),
  };
}

/** `space`: the person's own. `routes()`: where their invites may meet. `onChange()`: something was written. */
export function pairs(space, { routes = () => [], base = () => globalThis.location?.href, now = Date.now, onChange = () => {}, WS } = {}) {
  const period = () => Math.floor(now() / PERIOD_MS), opened = new Map(), looked = new Map(), names = new Map(), watchers = new Map(), down = new Map();
  const isDown = (r) => (down.get(r) || 0) > Date.now();   // passed over for a minute, and only while another place answers
  let busy = null, again = false, shut = false;
  const wrote = async () => { await space.settle(); onChange(); };
  const mine = () => { if (space.mirror || !space.owner().here || (space.audience && space.audience() === 'others')) throw new PairError('shared'); };
  let kept = null;
  /** talks(), read again only when the log has grown, or a few seconds have passed (who is the owner can change without it) */
  const list = () => { const v = space.view(), last = v.length ? v[v.length - 1].id : ''; if (!kept || kept.n !== v.length || kept.last !== last || Math.abs(now() - kept.at) > 5000) kept = { n: v.length, last, at: now(), t: talks(space, now()) }; return kept.t; };
  const find = (id) => { const p = list().pairs.find((x) => x.id === id); if (!p) throw new PairError('gone'); return p; };
  const keys = new Map();
  const keyOf = async (p) => keys.get(p.s) || keys.set(p.s, await keyFrom(p.s)).get(p.s);
  const other = (side) => (side === 'a' ? 'b' : 'a');
  const nameFor = async (p, what, n, side, id) => { const k = `${p.id}|${what}|${n}|${side}|${id}`; return names.get(k) || names.set(k, 'm/' + hex(await bits(p.s, `${what}|${n}|${side}|${id}`))).get(k); };
  const boxAt = async (relay, p, n) => httpCarrier(relay, { spaceKey: hex(await bits(p.s, 'box|' + n)) });
  /** put, where the same name already being there is as good */
  const put = async (box, name, bytes) => { try { await box.putNew(name, bytes); } catch (e) { if (e.status !== 409) throw e; } };

  async function invite({ name, me, card = null, ct = '' }) {   // `ct`: the contact it is for, so that two people of one name stay two
    mine();
    const relays = relaysOf(routes()); if (!relays.length) throw new PairError('place');
    const secret = hex(random(32)), one = newBox(), until = now() + INVITE_MS, id = newId();
    const offer = await seal(await keyFrom(secret), 'offer', { v: 1, name: short(me), card: cleanCard(card), box: one.pub, until });
    let at = null;
    for (const r of relays) { try { await (await inviteBox(r, secret)).putNew('key/offer', offer); at = r; break; } catch { /* the next one */ } }
    if (!at) throw new PairError('offline');
    const meet = [at, ...relays.filter((r) => r !== at)];
    await space.appendSealed('dm-invite+', { id, name: short(name) || 'Someone', me: short(me), title: card ? short(card.title, 200) : '', ...(card ? { card: cleanCard(card) } : {}), ...(ct ? { ct } : {}), relays: meet, until, s: JSON.stringify({ secret, one: hex(one.secret) }) });
    await wrote(); return { id, link: inviteLink({ relays: meet, secret }, base()), until };
  }
  /** what an invite says, before anything is answered */
  async function look(link) {
    const i = readInvite(link); if (!i || i.relays.some((r) => r.startsWith('http://') && !relaysOf(routes()).includes(r))) throw new PairError('bad');   // a place on this very computer is nobody else's to name
    if (list().invites.some((x) => x.s && JSON.parse(x.s).secret === i.secret)) throw new PairError('own');
    const box = await inviteBox(i.relays[0], i.secret); let bytes, names;
    try { bytes = await box.get('key/offer'); names = bytes ? [] : await box.list(); } catch { throw new PairError('offline'); }
    if (!bytes) throw new PairError(names.includes('accept') ? 'used' : 'ended');
    const o = await unseal(await keyFrom(i.secret), 'offer', bytes); if (!o || o.v !== 1) throw new PairError('bad');
    if (!(o.until > now())) throw new PairError('ended');
    return { ...i, name: short(o.name) || 'Someone', card: cleanCard(o.card), box: o.box, until: o.until };
  }
  /** `seen`: what look() gave. Asked again after a broken connection, the same answer is sent, so it is not taken for somebody else's */
  async function accept(seen, { me, name, via }) {
    mine();
    if (!seen.answer) { const r = hex(random(32)); seen.r = r; seen.answer = await seal(await keyFrom(seen.secret), 'accept', { v: 1, name: short(me) || 'Someone', w: await wrapKey(seen.box, r), at: now() }); }
    const box = await inviteBox(seen.relays[0], seen.secret);
    try { await box.putNew('accept', seen.answer); } catch (e) { throw new PairError(e.status === 409 ? 'used' : 'offline'); }
    const s = await pairSecret(seen.secret, seen.r), id = await pairId(s);
    await space.appendSealed('dm-pair+', { id, name: short(name) || seen.name, me: short(me), side: 'b', relays: seen.relays, at: now(), ...(via ? { via } : {}), s });
    if (seen.card) await space.append('dm-in+', { id: id, pair: id, x: '', at: now(), card: seen.card });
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
    await wrote(); tick(); return id;
  }
  const set = async (pair, change) => { mine(); const p = find(pair); await space.append('dm-pair=', { id: pair, name: p.name, blocked: p.blocked, ...change }); if (change.blocked) unwatch(pair); await wrote(); };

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
      if (!i.s) continue; const { secret, one } = JSON.parse(i.s), box = await inviteBox(i.relays[0], secret);
      let bytes; try { bytes = await box.get('accept'); } catch { continue; }
      const a = bytes && await unseal(await keyFrom(secret), 'accept', bytes), r = a && a.at <= i.until && await unwrapKey(unhex(one), a.w);
      if (r && isHex(r, 64)) {
        const s = await pairSecret(secret, r), id = await pairId(s);
        await space.appendSealed('dm-pair+', { id, name: i.name === 'Someone' ? short(a.name) : i.name, said: short(a.name), me: i.me, side: 'a', relays: i.relays, at: now(), ...(i.ct ? { ct: i.ct } : {}), s });
        if (i.card) { await space.append('dm-out+', { id, pair: id, x: '', at: now(), card: i.card }); await space.append('dm-done+', { of: id, pair: id, st: 'got' }); }   // it went with the invite
        n++;
      } else if (!bytes && !i.over) continue;
      await box.del('key/offer').catch(() => {});
      await space.append('dm-invite=', { id: i.id }); n++;
    }
    return n;
  }

  async function lookIn(p) {
    const key = await keyOf(p), at = period(), first = Math.max(Math.floor(p.ts / PERIOD_MS) - 1, at - 3); let n = 0;
    const known = new Set(p.messages.filter((m) => !m.mine).map((m) => m.id)), waiting = p.messages.filter((m) => m.mine && !m.got); let end = (p.messages.at(-1) || {}).at || 0;
    await Promise.all(p.relays.map(async (relay) => { for (let k = at + ((now() % PERIOD_MS) > PERIOD_MS - 2 * DAY ? 1 : 0); k >= first; k--) {
      // this month at every look; last month now and then; older ones once
      const mark = relay + p.id + k, last = looked.get(mark) || 0; if (k < at && last && (k < at - 1 || now() - last < 600_000)) continue;
      const box = await boxAt(relay, p, k); let names; if (isDown(relay) && p.relays.some((r) => !isDown(r))) break; try { names = new Set(await box.list()); } catch { down.set(relay, Date.now() + 60_000); break; }
      looked.set(mark, now());
      for (const m of waiting) if (!m.got && names.has(await nameFor(p, 'got', k, other(p.side), m.id))) { m.got = true; await space.append('dm-done+', { of: m.id, pair: p.id, st: 'got' }); n++; }
      const skip = new Set(); for (const m of p.messages) { skip.add(await nameFor(p, 'msg', k, m.mine ? p.side : other(p.side), m.id)); skip.add(await nameFor(p, 'got', k, m.mine ? other(p.side) : p.side, m.id)); }
      const receipt = async (id) => { const name = await nameFor(p, 'got', k, p.side, id); if (!names.has(name)) await put(box, name, await seal(key, name, {})).catch(() => {}); };
      for (const id of known) if (names.has(await nameFor(p, 'msg', k, other(p.side), id))) await receipt(id);
      let took = 0; const fresh = [];
      for (const name of names) {
        if (skip.has(name) || opened.has(relay + name)) continue; if (took++ >= PER_LOOK) break;
        let bytes; try { bytes = await box.get(name); } catch { break; }
        const m = bytes && await unseal(key, name, bytes); opened.set(relay + name, 1);
        if (!m || !isHex(m.id, 24) || name !== await nameFor(p, 'msg', k, other(p.side), m.id)) continue;   // a receipt, or not theirs to say
        fresh.push(m);
      }
      // in the order they were written, after what is already here: a reply never stands above what it answers, whatever the two clocks say
      for (const m of fresh.sort((x, y) => (Number(x.at) || 0) - (Number(y.at) || 0))) {
        if (!known.has(m.id)) {
          known.add(m.id); const card = cleanCard(m.card); end = Math.max(Math.min(Number(m.at) || now(), now()), end + 1);
          await space.append('dm-in+', { id: m.id, pair: p.id, x: String(m.x || '').slice(0, TEXT_MAX), at: end, ...(card ? { card } : {}) }); n++;
        }
        await receipt(m.id);
      }
    } }));
    return n;
  }
  async function flush(p) {
    const key = await keyOf(p), at = period(); let n = 0;
    for (const m of p.messages) {
      if (!m.mine || m.got || (m.n >= 0 && m.n > at - 2)) continue;   // left where they no longer look, and never collected: left again
      const name = await nameFor(p, 'msg', at, p.side, m.id), bytes = await seal(key, name, { id: m.id, x: m.x, at: m.at, ...(m.card ? { card: m.card } : {}) });
      const ok = await Promise.any(p.relays.map(async (relay) => put(await boxAt(relay, p, at), name, bytes))).then(() => true, () => false);   // sent once one has it; the others go on taking it
      if (!ok) break;   // in order
      await space.append('dm-done+', { of: m.id, pair: p.id, st: 'sent', n: at }); n++;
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
  function tick() {
    if (busy) { again = true; return busy; }
    return (busy = (async () => {
      let n = 0;
      try {
        do {
          again = false; try { mine(); } catch { return n; }
          n += await answers(); await space.settle();
          let got = 0;
          const each = async (f) => { const l = list().pairs.filter((p) => !p.blocked && p.s); for (let i = 0; i < l.length && !shut; i += 6) for (const x of await Promise.all(l.slice(i, i + 6).map(f))) got += x; };
          await each(lookIn);
          if (got) await space.settle();
          for (const p of list().pairs) if (!p.blocked && p.s) { await forward(p); }
          await space.settle();
          await each(flush);
          n += got; await space.settle(); if (!shut) await watch(list().pairs.filter((p) => !p.blocked && p.s));
        } while (again && !shut);
      } finally { busy = null; if (n) onChange(); }
      return n;
    })());
  }
  return { invite, look, accept, endInvite, linkOf, send, introduce, meet, rename: (id, name) => set(id, { name: short(name) }), block: (id, on = true) => set(id, { blocked: on }), tick, list, close() { shut = true; for (const id of [...watchers.keys()]) unwatch(id); } };
}
