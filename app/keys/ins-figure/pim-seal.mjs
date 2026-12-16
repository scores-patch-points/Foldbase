// pim-seal.mjs: the mail key. What keeps a person's mail, calendar and contacts readable only by that person's own devices, even in a space whose link has leaked.
//
// THE PROBLEM. One key opens a whole space: whoever holds the link reads every entry in it (ACCESS.md, "a leaked link reads"). Mail written into the log as it is (sender,
// recipients, subject, date, and where the words are kept) is therefore readable by anyone the link reaches. Guarding who may connect an account (pim-trust.mjs) does not
// help once the link is out.
//
// WHAT THIS DOES. A random 32-byte MAIL KEY, made by a device that is the maker's own, and handed (sealed to each device's key, like an account's sign-in) to every device that
// is the maker's own or an approved helper, and to no other. Each entry that carries mail, calendar or contacts is written as { the few fields the log itself needs (its id),
// which key, and the rest sealed under it }. The words and attachments are sealed under a key of their own, and that key is inside the sealed part. Someone who holds the
// link but not the mail key sees that entries exist, their ids, and how big they are, and nothing else.
//
// WHAT IT DOES NOT DO, said so it is not assumed.
//  - Mail written before the key was made stays readable by whoever holds the link: an append-only log cannot take it back. The remedy is a new space, with the mail connected there.
//  - A device that held the key still holds it after it is taken out. Taking a device out makes a NEW key (rotate) that it is never given: what it already had, it keeps.
//  - It hides what is IN the mail. That an entry exists, when it was written, and how big it is, is still visible to the log.
//  - A helper that has not been updated keeps writing mail the old way (readable): update helpers.
//  - A rule that copies mail into a table (mail rules) puts those words where the table's readers can see them: that is what the rule is for.
//
// WHO HOLDS IT. The devices the maker named as its own (engine markMine) and the maker; and helpers approved to hold accounts (pim-trust.mjs). A wrap counts only if one of those
// signed it, the same rule an account is delivered under. No Node in here: the page and the helper read the same rules.
import { approvals, mayDeliver, trustOf } from '../../pim-trust.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(String(s).match(/../g) || [], (h) => parseInt(h, 16));   // regex-ok: hex digits
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); };
const unb64 = (t) => Uint8Array.from(atob(String(t).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const sha256hex = async (u) => hex(new Uint8Array(await subtle().digest('SHA-256', u)));
const kidOf = async (keyHex) => (await sha256hex(te.encode(`eodb-pimkey/1|${keyHex}`))).slice(0, 16);

/** the ops that carry mail, calendar or contacts, and for each the fields left in the clear because the log's own bookkeeping reads them (engine addrOf, pim-trust) */
export const CLEAR = {
  'mail+': ['id', 'blobs'], 'mail-out+': ['id', 'blobs'], 'cal+': ['id'], 'cal-out+': ['id'], 'ct+': ['id'], 'ct-out+': ['id'],
  'mail-st+': ['of'], 'rule+': ['id'], 'calsrc+': ['id'], 'pim-acct=': ['id'],
  'pim-cred+': ['id', 'to', 'w', 'fwd', 'rm'],   // w is already sealed to one device; the label (often the address) is what this seals
};
export const isSealedOp = (op) => Object.prototype.hasOwnProperty.call(CLEAR, op);
// the log keeps a body's keys in its own order, so what is bound to the ciphertext is written with keys sorted
const canon = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`) : JSON.stringify(v === undefined ? null : v));
const aad = (op, kid, clear) => te.encode(`eodb-pim/1|${op}|${kid}|${canon(CLEAR[op].map((k) => [k, clear[k] === undefined ? null : clear[k]]))}`);
const aesKey = (keyHex, use) => subtle().importKey('raw', unhex(keyHex), 'AES-GCM', false, [use]);

/** an entry's body as it is written: its clear fields, which key, and the rest sealed (bound to the clear fields, so a sealed part cannot be moved under another id) */
export async function sealBody(op, body, keyHex, kid) {
  const clear = {}, rest = {}; for (const [k, v] of Object.entries(body)) (CLEAR[op].includes(k) ? clear : rest)[k] = v;
  const iv = rand(12), ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(op, kid, clear) }, await aesKey(keyHex, 'encrypt'), te.encode(JSON.stringify(rest))));
  const z = new Uint8Array(12 + ct.length); z.set(iv); z.set(ct, 12);
  return { ...clear, kid, z: b64(z) };
}
export async function openBody(op, env, keyHex) {
  const clear = {}; for (const k of CLEAR[op]) if (k in env) clear[k] = env[k];
  const z = unb64(env.z), rest = JSON.parse(td.decode(await subtle().decrypt({ name: 'AES-GCM', iv: z.subarray(0, 12), additionalData: aad(op, env.kid, clear) }, await aesKey(keyHex, 'decrypt'), z.subarray(12))));
  return { ...rest, ...clear };
}

/* ---- words and attachments: sealed under a key of their own, which lives inside the sealed entry, so a stranger who can list blobs still cannot open one ---- */
export async function sealBytes(bytes) {
  const k = rand(32), iv = rand(12), ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await aesKey(hex(k), 'encrypt'), bytes)), box = new Uint8Array(12 + ct.length);
  box.set(iv); box.set(ct, 12); return { box, k: hex(k), h: await sha256hex(box) };
}
export async function openBytes(box, kHex) {
  const u = box instanceof Uint8Array ? box : new Uint8Array(box);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, await aesKey(kHex, 'decrypt'), u.subarray(12)));
}

/* ---- who holds the key, and the key's life in a space ---- */
// the key's wraps and approvals are read from the whole log, whichever branch is open: a branch that lacks them must not look like a space with no key (and make a second one)
const everything = (space) => (typeof space.viewAll === 'function' ? space.viewAll() : space.view());
const STATE = new WeakMap();
const st = (space) => { let s = STATE.get(space); if (!s) STATE.set(space, s = { keys: new Map(), tried: new Set(), opened: new Map(), version: 0 }); return s; };
/** bumps whenever something was opened: a page that builds its screens from the log builds them again */
export const version = (space) => st(space).version;

/** the devices that may hold the key: the maker's own, and approved helpers (under the key they were approved with), each with the box key the space verified for it */
function holders(space, L) {
  const members = space.members(), trust = trustOf(space, members), owned = trust.owned, appr = approvals(L, trust);
  return { members, trust, owned, appr, rows: members.filter((m) => m.box && (owned.has(m.pub) || (appr.get(m.pub) && appr.get(m.pub).box === m.box))) };
}
/** the wraps of the key that a device entitled to give them wrote: { kid, n, to, box, id } */
function wraps(L, trust, appr) {
  return L.filter((e) => e.op === 'pim-key+' && e.body && typeof e.body.kid === 'string' && typeof e.body.to === 'string' && Number.isInteger(e.body.n) && e.body.fwd === true && mayDeliver(e, appr, trust)).map((e) => ({ ...e.body, id: e.id }));
}
const generationOf = (ws) => ws.reduce((g, w) => (!g || w.n > g.n || (w.n === g.n && w.kid > g.kid) ? { kid: w.kid, n: w.n } : g), null);
/** the key now in use in this space: { kid, n }, or null while none was ever made (mail is written as it always was) */
export function generation(space, L = everything(space)) { const { trust, appr } = holders(space, L); return generationOf(wraps(L, trust, appr)); }
/** may this device write what carries mail right now? True where no key was ever made, and where this device holds the one in use. */
export const ready = (space) => { const g = generation(space); return !g || st(space).keys.has(g.kid); };
/** does this device hold the key now in use? (false while none was ever made) */
export const holdsKey = (space) => { const g = generation(space); return !!g && st(space).keys.has(g.kid); };
const inUse = (L) => L.some((e) => isSealedOp(e.op) || e.op === 'pim-ok=' || e.op === 'pim-helper=');

/** take the keys sealed to this device, and open what they open. Async because the browser's cipher is; what it opened is then read, synchronously, by openView. */
export async function prime(space, L = everything(space)) {
  const s = st(space); let changed = false; const { trust, appr } = holders(space, L);
  for (const w of wraps(L, trust, appr)) {
    const at = `${w.id}|${space.boxPublic}`;
    if (w.to !== space.devicePub || s.tried.has(at)) continue; s.tried.add(at);
    try { const keyHex = await space.openSealed(w.w); if (await kidOf(keyHex) === w.kid) { s.keys.set(w.kid, keyHex); changed = true; } } catch (e) { /* sealed to an older key of this device */ }
  }
  for (const e of L) {
    if (!isSealedOp(e.op) || !e.body || !e.body.z || s.opened.has(e.id)) continue;
    const keyHex = s.keys.get(e.body.kid); if (!keyHex) continue;   // not here yet: tried again after the next sync
    try { s.opened.set(e.id, await openBody(e.op, e.body, keyHex)); } catch (err) { s.opened.set(e.id, null); }
    changed = true;
  }
  if (changed) s.version++;
  return changed;
}

/** what a helper does something about: sending, writing to the person's calendar or address book, filing their mail, following a calendar */
const REQUESTS = new Set(['mail-out+', 'cal-out+', 'ct-out+', 'rule+', 'calsrc+']);
/**
 * The log as this device may read it. Sealed entries come open if this device holds their key, and are left out if it does not. Entries written before a key was made
 * stay, but once one exists only those an entitled device signed do. A request (REQUESTS) is there only if an entitled device signed it, or this device did, key or no key.
 */
export function openView(space, L = space.view()) {
  const s = st(space), A = everything(space), { trust, owned, appr } = holders(space, A), keyMade = generationOf(wraps(A, trust, appr)) !== null;
  const mine = (e) => trust.authors(e).some((k) => owned.has(k) || appr.has(k));
  const out = [];
  for (const e of L) {
    if (!isSealedOp(e.op) || !e.body) { out.push(e); continue; }
    if (REQUESTS.has(e.op) && !mine(e) && !trust.authors(e).includes(space.devicePub)) continue;
    if (e.body.z) { const b = s.opened.get(e.id); if (b) out.push({ ...e, body: b }); continue; }
    if (!keyMade || mine(e)) out.push(e);
  }
  return out;
}

/** write an entry; one that carries mail is sealed under the key in use. Where no key was ever made it is written as before. Where one exists and this device lacks it, nothing is written. */
export async function put(space, op, body, of) {
  if (!isSealedOp(op)) return space.append(op, body, of);
  const L = everything(space), g = generation(space, L); if (!g) return space.append(op, body, of);
  if (op === 'mail+' || op === 'mail-out+') {   // the hashes of the bytes it holds are named outside, so the engine moves them like any file (they open only with the keys inside)
    const blobs = [body.part && body.part.k && body.part.h, ...(body.att || []).filter((a) => a && a.k && a.hash).map((a) => a.hash)].filter(Boolean);
    if (blobs.length) body = { ...body, blobs };
  }
  await prime(space, L);
  const keyHex = st(space).keys.get(g.kid);
  if (!keyHex) throw Object.assign(new Error('this device does not have the mail key yet: another of your devices gives it on its next look'), { code: 'NO_PIM_KEY' });
  return space.append(op, await sealBody(op, body, keyHex, g.kid), of);
}

/**
 * Keep the key in order, from a device that holds it or may make it: the maker's own device makes the first one once mail is in use, and any device that holds a key gives it
 * (every key it holds, so a device added later can read what came before) to each device now entitled and lacking it. Returns what it did.
 */
export async function maintain(space) {
  const out = { made: 0, wrapped: 0 }, L = everything(space); if (!inUse(L)) return out;
  await prime(space, L);
  const s = st(space), { trust, owned, appr, rows } = holders(space, L), ws = wraps(L, trust, appr);
  if (!generationOf(ws)) {
    if (!owned.has(space.devicePub) || !rows.some((m) => m.pub === space.devicePub)) return out;   // only a device that is the maker's own may start a key, and only once it can keep it (its own wrap)
    const keyHex = hex(rand(32)), kid = await kidOf(keyHex); s.keys.set(kid, keyHex); out.made++;
    ws.push({ kid, n: 1, to: '', box: '' });
  }
  const gens = new Map(ws.map((w) => [w.kid, w.n])), have = new Set(ws.map((w) => `${w.kid}|${w.to}|${w.box}`));
  for (const [kid, keyHex] of s.keys) {
    for (const m of rows) {
      if (!gens.has(kid) || have.has(`${kid}|${m.pub}|${m.box}`)) continue;
      space.append('pim-key+', { kid, n: gens.get(kid), to: m.pub, box: m.box, w: await space.sealFor(m.box, keyHex), fwd: true }); out.wrapped++;
    }
  }
  return out;
}

/** a new key, given to the devices that are entitled now and to no one taken out: what is written from here on is sealed under it. Only a maker's own device that holds the key can. */
export async function rotate(space) {
  const L = everything(space), s = st(space); await prime(space, L);
  const { trust, owned, appr } = holders(space, L), g = generationOf(wraps(L, trust, appr));
  if (!g || !owned.has(space.devicePub) || !s.keys.has(g.kid)) throw Object.assign(new Error('only a device of yours that holds the mail key can make a new one'), { code: 'NO_PIM_KEY' });
  const keyHex = hex(rand(32)), kid = await kidOf(keyHex); s.keys.set(kid, keyHex);
  const { rows } = holders(space, L);
  for (const m of rows) space.append('pim-key+', { kid, n: g.n + 1, to: m.pub, box: m.box, w: await space.sealFor(m.box, keyHex), fwd: true });
  return { kid, n: g.n + 1 };
}

/* ---- the words of a message, and attachments, as the key makes them ---- */
/** keep some words (or a file's bytes) under a key of their own: { h, n, k }. Before a mail key exists in the space it is the space's own way (engine putSealed), as it was. */
export async function putPart(space, bytes) {
  if (!generation(space)) return space.putSealed(bytes);
  const { box, k, h } = await sealBytes(bytes); space.blobs.put(h, box, 'application/x-foldbase-sealed');
  if (typeof space.blobs.settled === 'function') await space.blobs.settled();
  return { h, n: bytes.length, k };
}
export async function readPart(space, part) {
  if (!part || !part.k) return space.readSealed(part);   // written before the mail key: opened the way it was
  const b = space.blobs.get(part.h); let box = b ? (b.bytes || b) : null;
  if (!box && typeof space.openRemoteFile === 'function') { try { const f = await space.openRemoteFile(part.h); box = await f.read(0, f.size); } catch (e) { box = null; } }   // from wherever it is kept, as the engine reads a sealed part
  if (!box && typeof space.fetchFile === 'function') { try { await space.fetchFile(part.h); const c = space.blobs.get(part.h); box = c ? (c.bytes || c) : null; } catch (e) { box = null; } }
  if (!box) throw Object.assign(new Error('its bytes have not reached this device yet'), { gap: 'no-copy' });
  return openBytes(box, part.k);
}
