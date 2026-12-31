// wire.mjs: a private network of a person's own devices, carried by WireGuard. Hyphae decides who is in it, how they find each other and which keys they use; WireGuard carries the packets.
// Pure: no files, no sockets, no programs. wire-end.mjs runs it beside a node, wire-relay.mjs is the meeting point, wire-up.mjs is the only part that needs an administrator.
//
// WHO IS IN IT. The active devices of the person's account, and nobody else. A device put out of the account is out of everyone's network at their next look.
// A CARD is what one device says of itself: its WireGuard key, where it can be met, and its half of each pair's secret. It is signed by that device's own key for this account, so one of the person's devices cannot
// speak for another, and it is kept in the sealed list (keys/con-figure/own-list.mjs), so nobody else reads it.
// ADDRESSES are made from the device's key: nobody hands them out, two never clash, and none can take another's.
// THE PAIR'S SECRET (WireGuard's preshared key) is made of two halves, one from each side, each sealed to the other's X-Wing key (space.sealFor). So traffic recorded today stays shut to a quantum computer later,
// though WireGuard's own exchange is X25519. A pair with a half missing is not connected at all: never the weaker way.
// MEETING. Two devices behind routers meet at a third of the person's own that has a public address (a hub). It passes their packets on and cannot read them: the tunnel is between the two ends.
// Both must pick the same hub with no word between them, so while they have not met, the clock picks: each SLOT has its place to try, the same for both.
//
// Typed gaps, hand-set: SLOT_MS, QUIET_MS, MTU, KEEP_S, FIRST_PORT, MOST_PAIRS. The two clocks must agree to well within a slot. A pair that met through a hub stays on it, also when both later stand in one house.
import { sha256, canonical } from '../vendor/pharos/core.mjs';
import { verifyBytes } from '../vendor/pharos/identity.mjs';
import { blake2s } from '../vendor/pharos/vendor/noble-pq/hashes/blake2.js';

export const SLOT_MS = 30_000, QUIET_MS = 75_000, KEEP_S = 25, MTU = 1280, LISTEN = 51820, FIRST_PORT = 51821, MOST_PAIRS = 200, MOST_LAN = 4;
const te = new TextEncoder(), hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join(''), sha = (s) => sha256(te.encode(s));
const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

/* ---- shapes. What passes these goes to a program that runs as administrator, so each is a closed form ---- */
const isId = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);   // regex-ok: a key's or an id's hex format
export const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(s);   // regex-ok: 32 bytes in base64, written the one way
export const isPort = (n) => Number.isInteger(n) && n > 0 && n < 65536;
const isV4 = (s) => typeof s === 'string' && /^(\d{1,3})(\.\d{1,3}){3}$/.test(s) && s.split('.').every((x) => Number(x) < 256 && String(Number(x)) === x);   // regex-ok: an address
/** a host as it may be given: an IPv4 address or a plain name, never the start of an option */
export const isHost = (s) => isV4(s) || (typeof s === 'string' && s.length <= 253 && !/^[\d.]+$/.test(s) && s.split('.').every((p) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(p)));   // regex-ok: a host name
export const isMeeting = (s) => { if (typeof s !== 'string') return false; const i = s.lastIndexOf(':'), p = s.slice(i + 1); return i > 0 && isHost(s.slice(0, i)) && /^[1-9]\d{0,4}$/.test(p) && isPort(Number(p)); };   // regex-ok: host:port
export const isAddress = (s) => typeof s === 'string' && /^fd[0-9a-f]{2}(:[0-9a-f]{4}){7}$/.test(s);   // regex-ok: an address written in full
/** an address in a house: what a device may say of itself. Never a public one, so a card cannot point the others' packets at a stranger */
export const isHome = (s) => { if (!isV4(s)) return false; const [a, b] = s.split('.').map(Number); return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32); };
/** a service let in: "22" or "53/udp" -> { port, proto }, or null */
export function service(s) { const m = /^([1-9]\d{0,4})(?:\/(tcp|udp))?$/.exec(String(s)); return m && isPort(Number(m[1])) ? { port: Number(m[1]), proto: m[2] || 'tcp' } : null; }   // regex-ok: port/protocol

/* ---- addresses ---- */
const groups = (h) => h.match(/.{4}/g).join(':');
const net48 = (acct) => `fd${hex(sha(`hyphae-wire/1|net|${acct}`)).slice(0, 10)}`;
/** the whole network of an account, and one device's place in it */
export const netOf = (acct) => `${groups(`${net48(acct)}${'0'.repeat(20)}`)}/48`;
export const addressOf = (acct, pub) => groups(`${net48(acct)}0000${hex(sha(`hyphae-wire/1|host|${acct}|${pub}`)).slice(0, 16)}`);

/** the same thing with its names in order, for comparing two */
export const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** one name for two devices, the same from either side */
export const pairOf = (a, b) => hex(sha(`hyphae-wire/1|pair|${[a, b].sort().join('|')}`)).slice(0, 32);

/* ---- cards ---- */
export const cardName = (pub) => `wire:${pub}`;
export const cardText = (acct, card) => { const { sig, ...said } = card; return `hyphae-wire/1\n${acct}\n${hex(sha(canonical(said)))}\n${card.device}`; };
/** `said`: { device, wg, at, lan, hub, halves }. `sign(text) -> hex`, by the device's own key (engine signStatement) */
export function makeCard(acct, said, sign) { const card = { v: 1, ...said }; return { ...card, sig: sign(cardText(acct, card)) }; }
/** the card of `device`, or null: anything wrong with it and it is as if nothing was said */
export function readCard(acct, device, c) {
  if (!c || typeof c !== 'object' || c.v !== 1 || c.device !== device || !isId(device) || !isKey(c.wg) || !Number.isSafeInteger(c.at)) return null;
  if (!Array.isArray(c.lan) || c.lan.length > MOST_LAN || !c.lan.every(isHome) || !isPort(c.listen)) return null;
  if (c.hub !== null && !(c.hub && isHost(c.hub.host) && c.hub.pairs && typeof c.hub.pairs === 'object' && Object.entries(c.hub.pairs).every(([k, p]) => /^[0-9a-f]{32}$/.test(k) && isPort(p)))) return null;   // regex-ok: a pair's name
  if (!c.halves || typeof c.halves !== 'object' || typeof c.sig !== 'string' || !/^[0-9a-f]{128}$/.test(c.sig)) return null;   // regex-ok: a signature's hex format
  try { return verifyBytes(device, te.encode(cardText(acct, c)), c.sig) ? c : null; } catch { return null; }
}

/* ---- the pair's secret ---- */
export const newHalf = () => hex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
/** what is sealed to the other: it says from whom and to whom, so a half moved to another pair is refused */
export const halfText = (acct, from, to, half) => ['hyphae-wire-half/1', acct, from, to, half].join('\n');
export function halfFrom(text, acct, from, to) { const l = String(text).split('\n'); return l.length === 5 && l.slice(0, 4).join('\n') === ['hyphae-wire-half/1', acct, from, to].join('\n') && isId(l[4]) ? l[4] : null; }
export function pairSecret(acct, a, halfA, b, halfB) { const [x, y] = a < b ? [halfA, halfB] : [halfB, halfA]; return b64(sha(['hyphae-wire-psk/1', acct, ...[a, b].sort(), x, y].join('\n'))); }

/* ---- hubs ---- */
/** a hub's port for each pair of the others. One given once stays given, so nobody's way changes when a device joins; one of a device that left is free again */
export function portsFor(others, had = {}, first = FIRST_PORT) {
  const want = []; const s = [...others].sort(); for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) want.push(pairOf(s[i], s[j]));
  const out = {}, used = new Set(), ok = (p) => isPort(p) && p >= first && p < first + MOST_PAIRS;
  for (const k of want) if (ok(had[k]) && !used.has(had[k])) { out[k] = had[k]; used.add(had[k]); }
  let p = first; for (const k of want) { if (out[k]) continue; while (used.has(p)) p++; if (!ok(p)) break; out[k] = p; used.add(p); }
  return out;
}

/** where `me` can try to meet `peer`, in an order both sides share: [[place, …], …], one list a turn. A hub's place in the order must be the same from both ends, so the first turn (the house) is there even when it is empty */
export function meetings(me, peer, cards) {
  const to = cards.get(peer), pair = pairOf(me, peer);
  if (to.hub) return [[`${to.hub.host}:${to.listen}`]];                          // it can be reached where it is
  if (cards.get(me)?.hub) return [];                                             // it comes to us
  const hubs = [...cards.values()].filter((c) => c.device !== me && c.device !== peer && c.hub?.pairs[pair]).sort((a, b) => (a.device < b.device ? -1 : 1));
  return [to.lan.map((ip) => `${ip}:${to.listen}`), ...hubs.map((c) => [`${c.hub.host}:${c.hub.pairs[pair]}`])];
}
/** the place to try at `now`, or null: nothing in this turn. Both ends get the same turn from the same clock */
export function tryAt(turns, now) {
  if (!turns.length) return null; const slot = Math.floor(now / SLOT_MS), turn = turns[slot % turns.length]; return turn.length ? turn[Math.floor(slot / turns.length) % turn.length] : null;
}

/**
 * what this device's tunnel is to be. `cards`: checked ones of the account's active devices, by device. `secrets`: device -> the pair's secret; a device with none is left out.
 * This is all the administrator's part (wire-up.mjs) is given.
 */
export function plan({ acct, me, privateKey, listen = LISTEN, open = [], cards, secrets }) {
  // two devices that say one key: WireGuard could not tell them apart, and nobody here can say whose it is, so neither is let in
  const said = new Map(); for (const c of cards.values()) said.set(c.wg, (said.get(c.wg) || 0) + 1);
  const peers = [...cards.values()].filter((c) => c.device !== me && said.get(c.wg) === 1 && isKey(secrets.get(c.device))).sort((a, b) => (a.device < b.device ? -1 : 1))
    .map((c) => ({ device: c.device, key: c.wg, secret: secrets.get(c.device), address: addressOf(acct, c.device), turns: meetings(me, c.device, cards) }));
  return { v: 1, on: true, address: addressOf(acct, me), net: netOf(acct), privateKey, listen, open: [...open], peers };
}
/** is this a plan, whole and in every part of the closed form? Said again on the administrator's side, which trusts no file. -> what is wrong, or null */
export function planProblem(p) {
  if (!p || p.v !== 1 || typeof p.on !== 'boolean') return 'not a plan';
  if (!p.on) return null;
  if (!isAddress(p.address) || typeof p.net !== 'string' || !p.net.endsWith('/48') || !isAddress(p.net.slice(0, -3)) || p.net.slice(0, 14) !== p.address.slice(0, 14)) return 'bad address';
  if (!isKey(p.privateKey) || !isPort(p.listen)) return 'bad key or port';
  if (!Array.isArray(p.open) || !p.open.every((s) => typeof s === 'string' && service(s))) return 'bad service';
  if (!Array.isArray(p.peers) || p.peers.length > 500) return 'bad list of devices';
  for (const q of p.peers) if (!q || !isId(q.device) || !isKey(q.key) || !isKey(q.secret) || !isAddress(q.address) || q.address.slice(0, 14) !== p.address.slice(0, 14) || q.address === p.address || !Array.isArray(q.turns) || !q.turns.every((t) => Array.isArray(t) && t.every(isMeeting))) return 'bad device';
  return new Set(p.peers.map((q) => q.key)).size === p.peers.length && new Set(p.peers.map((q) => q.address)).size === p.peers.length ? null : 'the same key or address twice';
}
/** the settings `wg syncconf` takes. No endpoint is in it: it would put back an old one over the one a device has moved to */
export const confText = (p) => [`[Interface]\nPrivateKey = ${p.privateKey}\nListenPort = ${p.listen}`, ...p.peers.map((q) => `[Peer]\nPublicKey = ${q.key}\nPresharedKey = ${q.secret}\nAllowedIPs = ${q.address}/128\nPersistentKeepalive = ${KEEP_S}`)].join('\n\n') + '\n';

/* ---- WireGuard's own first check, all a hub needs to tell the two ends apart (WireGuard whitepaper, 5.4.4) ---- */
export const labelOf = (key) => blake2s(Uint8Array.from([...te.encode('mac1----'), ...unb64(key)]));
const AT = { 1: [148, 116], 2: [92, 60] };
/** is this packet the start or the answer of a handshake made out to the device with this label? */
export function madeOutTo(msg, label) {
  const at = AT[msg[0]]; if (!at || msg.length !== at[0] || msg[1] || msg[2] || msg[3]) return false;
  const mac = blake2s(Uint8Array.from(msg.subarray(0, at[1])), { key: label, dkLen: 16 }); let d = 0; for (let i = 0; i < 16; i++) d |= mac[i] ^ msg[at[1] + i]; return d === 0;
}
