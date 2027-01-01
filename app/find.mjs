// find.mjs: FIND ME. Off until a person turns it on. Then a name and a line they chose are on a public list (find/server.mjs), with a key made for it; off takes them away, and on again makes a new key.
// Somebody who finds them leaves a request: an ordinary one-use invite (pairs.mjs), sealed to that key. Yes opens a talk and gives nothing else. No, or silence, tells the other side nothing.
// The list's keeper could show a wrong key for a name, so a talk begun here is `found`: not checked until the two compare over a call (`check`, `checkWith`). That is optional.
// typed gap: a request names where to meet, and only places this copy already uses are gone to, or a stranger could learn this device's address by asking.
import { boxPublic, isWrapKey, newBox, unwrapKey, wrapKey } from './keys/con-figure/pq-wrap.mjs';
import { readInvite, relaysOf } from './pairs.mjs';

export const NAME_MAX = 80, ABOUT_MAX = 160, SAY_MAX = 500;
const AGAIN_MS = 7 * 86_400_000, LOOK_MS = 60_000;   // typed gaps: the list forgets somebody after 30 days unseen; how often requests are asked for
const te = new TextEncoder(), td = new TextDecoder(), S = () => globalThis.crypto.subtle;
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join(''), unhex = (h) => Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
const isHex = (s, n) => typeof s === 'string' && s.length === n && [...s].every((c) => '0123456789abcdef'.includes(c));
const parse = (t) => { try { const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' }, said = (t) => te.encode('foldbase-find/1|' + t);
const SAID = { OFFLINE: 'The list did not answer.', BUSY: 'Too many tries. Wait a little.', GONE: 'They are not on the list now.', NO: 'The list did not take that.', FULL: 'The list is full.' };
export class FindError extends Error { constructor(code) { super(SAID[code] || code); this.code = code; } }
export const idOf = async (g) => hex(new Uint8Array(await S().digest('SHA-256', unhex(g)))).slice(0, 32);
/** an entry of the list, if the key in it signed it; else null */
export async function readCard({ card, sig } = {}) {
  const c = parse(card); if (!c || c.do !== 'list' || !isHex(c.g, 130) || !isHex(sig, 128) || !isWrapKey(c.b) || typeof c.name !== 'string' || typeof c.about !== 'string') return null;
  try { const k = await S().importKey('raw', unhex(c.g), CURVE, false, ['verify']); if (!await S().verify(SIGN, k, unhex(sig), said(card))) return null; } catch { return null; }
  return { id: await idOf(c.g), name: c.name.slice(0, NAME_MAX), about: c.about.slice(0, ABOUT_MAX), b: c.b };
}

/** `space`: the person's own. `P`: its talks (pairs.mjs). `at()`: the list's address. `places()`: the relays two strangers may meet at */
export function finder(space, P, { at, places, now = Date.now, onChange = () => {} }) {
  let asks = [], looked = 0, skew = 0;
  const own = () => !space.mirror && space.owner().here && !(space.audience && space.audience() === 'others');
  const state = () => { const o = space.owner(); let s = null; for (const e of space.view()) if (e.op === 'dm-find=' && e.ok !== false && o.wrote(e)) { const k = parse(e.body && e.body.k); if (k) s = k; } return s; };   // sealed to this person's devices
  const keep = async (s) => { await space.appendSealed('dm-find=', { id: 'me', at: now(), k: JSON.stringify(s) }); await space.settle(); onChange(); };
  async function call(path, method, body) {
    let r; try { r = await fetch(at().replace(/\/+$/, '') + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); } catch { throw new FindError('OFFLINE'); }   // regex-ok: a closing slash
    const v = await r.json().catch(() => ({})); if (r.ok) return v;
    throw Object.assign(new FindError(r.status === 429 ? 'BUSY' : r.status === 404 ? 'GONE' : r.status === 507 ? 'FULL' : r.status >= 500 ? 'OFFLINE' : 'NO'), { status: r.status, now: v.now });
  }
  /** signed with the key on the list, and once more by the list's clock where this device's is wrong */
  async function told(s, path, method, name, value) {
    const k = await S().importKey('jwk', s.sign, CURVE, false, ['sign']);
    for (let i = 0; ; i++) {
      const text = JSON.stringify({ ...value, at: now() + skew }), sig = hex(new Uint8Array(await S().sign(SIGN, k, said(text))));
      try { return await call(path, method, { [name]: text, sig }); } catch (e) { if (i || e.status !== 409 || !Number.isFinite(e.now)) throw e; skew = e.now - now() + 1; }
    }
  }
  const card = (s, what) => ({ v: 1, do: what, name: s.name, about: s.about, b: boxPublic(unhex(s.one)), g: s.g });
  const put = async (s, what) => told(s, `/me/${await idOf(s.g)}`, 'PUT', 'card', card(s, what));

  const me = () => { const s = state(); return s ? { on: !!s.on, name: s.name, about: s.about } : { on: false, name: '', about: '' }; };
  async function on({ name, about = '' }) {
    if (!own()) throw new Error('Other people can read this Foldbase. Open one of your own first.');
    name = String(name || '').trim().slice(0, NAME_MAX); about = String(about || '').trim().slice(0, ABOUT_MAX); if (!name) throw new Error('A name is needed.');
    let s = state(); if (s && !s.on && !s.left) await off();
    if (!s || !s.on) { const g = await S().generateKey(CURVE, true, ['sign', 'verify']); s = { one: hex(newBox().secret), sign: await S().exportKey('jwk', g.privateKey), g: hex(new Uint8Array(await S().exportKey('raw', g.publicKey))) }; }
    s = { ...s, on: true, left: false, name, about, said: now() }; await keep({ ...s, said: 0 }); await put(s, 'list'); await keep(s);   // kept first: what is on the list can always be taken off
  }
  async function off() {
    const s = state(); if (!s || (!s.on && s.left)) return; if (s.on) await keep({ ...s, on: false, left: false }); asks = [];
    await put(s, 'off'); await keep({ ...s, on: false, left: true });
  }
  async function search(q) {
    const v = await call('/search', 'POST', { q: String(q) }), s = state(), mine = s && s.on ? await idOf(s.g) : '';
    return { people: (await Promise.all((Array.isArray(v.people) ? v.people : []).map(readCard))).filter((c) => c && c.id !== mine), more: !!v.more };
  }
  /** "wants to connect": left for them on the list. -> the invite's id; it is waiting until they say yes */
  async function ask(who, { me: name, x = '' }) {
    const say = String(x || '').slice(0, SAY_MAX), i = await P.invite({ name: who.name, me: name, x: say, places: places(), found: 1 });
    try { await call(`/to/${who.id}`, 'POST', { w: await wrapKey(who.b, hex(te.encode(JSON.stringify({ v: 1, name: String(name || '').slice(0, NAME_MAX), x: say, link: i.link }))), { aad: `foldbase-find/1|${who.id}` }) }); } catch (e) { await P.endInvite(i.id); throw e; }
    return i.id;
  }
  async function read(s, id, a) {
    const h = a && a.w && await unwrapKey(unhex(s.one), a.w, { aad: `foldbase-find/1|${id}` }).catch(() => null), v = h && parse(td.decode(unhex(h))), i = v && v.v === 1 && readInvite(v.link); if (!i) return null;
    const known = new Set(relaysOf(places())); if (!i.relays.every((r) => known.has(r))) return null;
    return { id: a.k, name: String(v.name || '').trim().slice(0, NAME_MAX) || 'Someone', x: String(v.x || '').slice(0, SAY_MAX), at: Number(a.at) || now(), link: v.link };
  }
  async function look(drop = []) {
    const s = state(); if (!s || !s.on) { asks = []; return; } const id = await idOf(s.g);
    let v; try { v = await told(s, `/from/${id}`, 'POST', 'ask', { do: 'from', drop }); } catch (e) { if (e.code !== 'GONE') throw e; await put(s, 'list'); await keep({ ...s, said: now() }); return; }   // the list forgot them
    const bad = [], was = asks.map((a) => a.id).join(); asks = (await Promise.all((v.asks || []).map(async (a) => { const r = await read(s, id, a); if (!r && a) bad.push(a.k); return r; }))).filter(Boolean);
    if (asks.map((a) => a.id).join() !== was) onChange(); if (bad.length && !drop.length) await look(bad);
  }
  /** yes: a talk, and nothing else */
  async function yes(id, { me: name }) {
    const a = asks.find((x) => x.id === id); if (!a) throw new FindError('GONE');
    try { const pair = await P.accept(await P.look(a.link, { known: relaysOf(places()) }), { me: name, found: 1 }); await look([id]).catch(() => {}); asks = asks.filter((x) => x.id !== id); onChange(); return pair; }
    catch (e) { if (e.code === 'used' || e.code === 'ended') await no(id); throw e; }
  }
  async function no(id) { await look([id]); asks = asks.filter((x) => x.id !== id); onChange(); }
  async function tick() {
    if (!own()) return; const s = state(); if (!s) return; if (!s.on) { if (!s.left) await off(); return; }
    if (!s.said || now() - s.said > AGAIN_MS) { await put(s, 'list'); await keep({ ...s, said: now() }); }
    if (now() - looked < LOOK_MS) return; looked = now(); await look();
  }
  return { me, on, off, search, ask, asks: () => asks, look, yes, no, tick };
}

/* ---- checking, if they want to: meet.mjs carries this between the two, after a number said and figures read back ---- */
const CHECK = 'check|';
export const isCheck = (way) => typeof way === 'string' && way.startsWith(CHECK);
/** what each side says: which talk it is. The id comes from the talk's secret, so two people with somebody between them have two different ones */
export const check = (pair) => CHECK + pair;
/** the talk they mean, if this side has it */
export const checkWith = (way, pairs) => (isCheck(way) && pairs.find((p) => check(p.id) === way)) || null;
