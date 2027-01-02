// doc-link.mjs: a link to one document that anyone can open and its owner can turn off ("anyone with the link").
// What goes out is the copy publish-site.mjs takes when the person asks for the link: the title and paragraphs, nothing else. It is sealed and signed here.
//
//   the link    <app>/view.html#l=  1 | relay | R (32 bytes) | H (32 bytes)
//               R  the reader's secret: the name the copy is kept under and its key are both made from it
//               H  the fingerprint of the signing key: only what the owner signed is ever shown
//   on a relay  blob/<name> = public key (65) | signature (64) | iv (12) | AES-GCM(page)
//   off switch  the copy is the only thing in a box of its own on the relay, opened by a pass made from the OWNER's secret, which is not in the link.
//               Erasing that box removes the copy. relay.mjs already does this, so a relay needs no change.
//   who holds   the signing key and the owner's secret are never written in the open: every member of a space reads its whole log, one who may only look
//               included. The mark in the log carries them sealed to the device that made the link and to the owner's devices (engine.mjs sealForOwners).
//               So any member can turn a link off in the log, and the copy comes off the relay when a device that can open them is next open.
//   limit       whoever opened the link may have kept a copy, and one who works at it can put that same old copy back under the link. They cannot change it.
import { passFor, PASS_HEADER } from './keys/def-ground/box.mjs';
import { deadSet } from './history.mjs';
import { checkedPage, cleanPage, told, standing, documentNow, documents } from './publish-site.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
const b64u = (u) => btoa(String.fromCharCode(...u)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const sha = async (bytes) => new Uint8Array(await subtle().digest('SHA-256', bytes));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const WORDS = {
  off: 'This link is turned off.', bad: 'This link is not complete.', forged: 'What is kept under this link was not put there by its owner, so it is not shown.',
  offline: 'The server did not answer.', 'owner-only': 'This server takes links only from its owner.', 'too-large': 'This document is too long for a link.', relay: 'The server did not take it.',
};
export class LinkError extends Error { constructor(code) { super(WORDS[code] || WORDS.relay); this.code = code; } }

/** the relay's address: https, or http on this computer only. With its path, where it has one: ours answers at matrix.foldbase.org/relay, and nothing answers at that host alone */
export function relayOrigin(address) {
  let u; try { u = new URL(String(address)); } catch { throw new LinkError('bad'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new LinkError('bad');
  let path = u.pathname; while (path.endsWith('/')) path = path.slice(0, -1);
  return u.origin + path;
}
const objectUrl = (relay, name) => `${relay}/o/${encodeURIComponent(name)}`;
/** fetch, with a server that cannot be reached said as that */
const ask = async (fetcher, url, init) => { try { return await fetcher(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...init }); } catch { throw new LinkError('offline'); } };

async function keysOf(reader) {
  const base = await subtle().importKey('raw', reader, 'HKDF', false, ['deriveBits']);
  const bits = async (info) => new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('foldbase-link/1'), info: te.encode(info) }, base, 256));
  return { name: `blob/${hex(await bits('name'))}`, key: await subtle().importKey('raw', await bits('key'), 'AES-GCM', false, ['encrypt', 'decrypt']) };
}

async function seal(link, name, key, page) {
  const iv = random(12), sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(page))));
  const sign = await subtle().importKey('jwk', link.sign, CURVE, false, ['sign']);
  const signature = new Uint8Array(await subtle().sign(SIGN, sign, join(te.encode(name), iv, sealed)));
  return join(unhex(link.pub), signature, iv, sealed);
}
/** the page, only if the holder of the link's signing key put it there */
async function unseal(bytes, name, key, print) {
  const pub = bytes.slice(0, 65), signature = bytes.slice(65, 129), iv = bytes.slice(129, 141), sealed = bytes.slice(141);
  try {
    if (!same(await sha(pub), print)) throw new Error('another key');
    const check = await subtle().importKey('raw', pub, CURVE, false, ['verify']);
    if (!await subtle().verify(SIGN, check, signature, join(te.encode(name), iv, sealed))) throw new Error('not signed');
    return cleanPage(JSON.parse(td.decode(await subtle().decrypt({ name: 'AES-GCM', iv }, key, sealed))));
  } catch { throw new LinkError('forged'); }
}

/* ---- the link ---- */
export async function newLink() {
  const pair = await subtle().generateKey(CURVE, true, ['sign', 'verify']);
  return { reader: hex(random(32)), owner: hex(random(32)), sign: await subtle().exportKey('jwk', pair.privateKey), pub: hex(new Uint8Array(await subtle().exportKey('raw', pair.publicKey))) };
}
/** base: where the app is opened from */
export async function linkUrl(link, relay, base) {
  const where = te.encode(relayOrigin(relay));
  return `${new URL('view.html', base).href}#l=${b64u(join(new Uint8Array([1, where.length]), where, unhex(link.reader), await sha(unhex(link.pub))))}`;
}
/** what a link's address says (the part after #) */
export function readFragment(fragment) {
  const text = new URLSearchParams(String(fragment).replace(/^#/, '')).get('l');   // regex-ok: the leading # of an address
  let bytes; try { bytes = unb64u(text || ''); } catch { throw new LinkError('bad'); }
  const n = bytes[1];
  if (bytes[0] !== 1 || bytes.length !== 2 + n + 64) throw new LinkError('bad');
  return { relay: relayOrigin(td.decode(bytes.slice(2, 2 + n))), reader: bytes.slice(2, 2 + n), at: 2 + n, secret: bytes.slice(2 + n, 34 + n), print: bytes.slice(34 + n) };
}

/** what the link shows: { title, blocks } */
export async function openLink(fragment, { fetcher = (...a) => fetch(...a) } = {}) {
  const { relay, secret, print } = readFragment(fragment), { name, key } = await keysOf(secret);
  const res = await ask(fetcher, objectUrl(relay, name));
  if (res.status === 404) throw new LinkError('off');
  if (!res.ok) throw new LinkError('relay');
  return unseal(new Uint8Array(await res.arrayBuffer()), name, key, print);
}

const passHeaders = async (link, origin, headers) => ({ ...headers, [PASS_HEADER]: await passFor(link.owner, origin) });
const erase = async (link, origin, headers, fetcher) => { const res = await ask(fetcher, `${origin}/o`, { method: 'DELETE', headers: await passHeaders(link, origin, headers) }); if (!res.ok) throw new LinkError('relay'); };

/** make the link show `page`. A copy that already says this is left alone. `headers`: the relay owner's key, where a relay asks for one. */
export async function publishLink(link, relay, page, { headers = {}, fetcher = (...a) => fetch(...a) } = {}) {
  const origin = relayOrigin(relay), { name, key } = await keysOf(unhex(link.reader)), print = await sha(unhex(link.pub));
  const now = await ask(fetcher, objectUrl(origin, name));
  if (now.ok) {
    try { if (JSON.stringify(await unseal(new Uint8Array(await now.arrayBuffer()), name, key, print)) === JSON.stringify(cleanPage(page))) return; } catch { /* something else is there: replace it */ }
    await erase(link, origin, headers, fetcher);   // a relay never writes over a name: the old copy goes first
  }
  const body = await seal(link, name, key, cleanPage(page));
  const res = await ask(fetcher, objectUrl(origin, name), { method: 'PUT', headers: await passHeaders(link, origin, headers), body });
  if (!res.ok) throw new LinkError(res.status === 403 ? 'owner-only' : res.status === 413 ? 'too-large' : 'relay');
}

/** take the copy down. True once the link no longer answers. */
export async function turnOff(link, relay, { headers = {}, fetcher = (...a) => fetch(...a) } = {}) {
  const origin = relayOrigin(relay), { name } = await keysOf(unhex(link.reader));
  await erase(link, origin, headers, fetcher);
  return (await ask(fetcher, objectUrl(origin, name))).status === 404;
}

/* ---- what the log says about links ---- */
// Like the website's marks, and by the same rule about who wrote them (publish-site.mjs): anyone can turn a link off, and a device sends a document only to a link that the owner made or that it
// made itself. Every doubt is resolved toward off: an undone "copy link", a "turn off" the copy had not heard of, a deleted document. A delete ends the link for good: bringing the document back does not.
const marksOf = (entries) => {
  const marks = new Map();
  for (const e of entries) if (e.op === 'link=' && e.body && typeof e.body.doc === 'string') { if (!marks.has(e.body.doc)) marks.set(e.body.doc, []); marks.get(e.body.doc).push(e); }
  return marks;
};
/** a mark that names a link's keys in the open, as builds before this rule wrote them */
const inTheOpen = (body) => body.sign !== undefined || body.owner !== undefined;
/**
 * `who`: the space's owner(). -> { live, out, off, marks }
 *   live  Map(doc -> the mark of its link), only a link of the owner's or of this device's own: what Copy link uses again and what is sent
 *   out   Map(doc -> the mark of a link to it that is on, whoever made it): what a person is told, and what Turn off turns off
 *   off   marks whose copy should be gone from the relay
 * A link whose keys were ever written in the open is neither live nor out, whatever else is said of it: any member could be the one deciding what it shows.
 */
export function foldLinks(entries, { owns, wrote } = {}) {
  told(owns);
  const { dead, undone } = standing(entries, told(wrote)), there = documents(entries, undone), made = new Set(), exists = new Set(), marks = marksOf(entries);
  for (const e of entries) if (e.op === 'doc+' && e.body) { made.add(e.body.id); if (!dead.has(e.id)) exists.add(e.body.id); }
  const exposed = new Set();
  for (const list of marks.values()) for (const e of list) if (e.body.on === true && inTheOpen(e.body)) exposed.add(e.body.reader);
  const live = new Map(), out = new Map(), off = new Map(), keep = new Set(), taken = new Map();   // taken: every deletion of an entry, undone since or not
  for (const e of entries) if (e.op === 'retract' && e.body) taken.set(e.body.of, [...(taken.get(e.body.of) || []), e.id]);
  const deletedSince = (b) => (taken.get(b.made) || []).some((id) => !(Array.isArray(b.over) && b.over.includes(id)));
  for (const [doc, list] of marks) {
    const offs = list.filter((e) => e.body.on !== true), ons = list.filter((e) => e.body.on === true);
    const counts = (e) => {
      if (!e || dead.has(e.id) || !there(e) || deletedSince(e.body) || exposed.has(e.body.reader)) return false;
      const saw = new Set(Array.isArray(e.body.saw) ? e.body.saw : []);
      return offs.every((x) => saw.has(x.id));
    };
    const mine = ons.findLast(wrote), any = ons.at(-1);
    if (counts(mine)) { live.set(doc, mine.body); keep.add(mine.body.reader); }
    if (counts(any)) {
      out.set(doc, any.body);
      if (!ons.some((e) => wrote(e) && e.body.reader === any.body.reader)) keep.add(any.body.reader);   // somebody else's link is left to them; ours is not kept up by their saying it is on
    }
    const gone = made.has(doc) && !exists.has(doc), unmade = !made.has(doc);   // a document that has not arrived yet is not one that was deleted
    if (!unmade) for (const e of ons) if (!off.has(e.body.reader) || wrote(e)) off.set(e.body.reader, { ...e.body, deleted: gone || deletedSince(e.body) });   // taken down where its maker put it, not where a later mark says
  }
  return { live, out, off: [...off.values()].filter((m) => !keep.has(m.reader)), marks };
}
const before = (entries, doc) => { const list = marksOf(entries).get(doc) || []; return { saw: list.filter((e) => e.body.on !== true).map((e) => e.id), after: list.at(-1)?.id || null }; };
const KEYS = 'foldbase-link-keys/1';
/** the body of the entry that says `doc` has this link, showing what it says now. `seal`: the space's sealForOwners, which is how the link's keys go into the log. */
export async function onMark(entries, doc, link, relay, seal, now = Date.now()) {
  const where = relayOrigin(relay), page = checkedPage(doc);
  const keys = await seal(JSON.stringify({ v: KEYS, doc: doc.id, relay: where, reader: link.reader, pub: link.pub, owner: link.owner, sign: link.sign }));
  return { doc: doc.id, ...documentNow(entries, doc.id), on: true, relay: where, reader: link.reader, pub: link.pub, keys, page, ...before(entries, doc.id), at: now };
}
/**
 * A link's mark with the keys that write it and turn it off, or null where this device cannot read them. `open`: the space's openForMe. What was sealed has to be for
 * this document, this link and this relay. A mark from before the rule has them in the open, and they are good for taking it down.
 */
export async function withKeys(mark, open) {
  if (inTheOpen(mark)) return typeof mark.owner === 'string' ? mark : null;
  let k = null; try { k = JSON.parse(await open(mark.keys)); } catch { return null; }
  if (!k || k.v !== KEYS || k.doc !== mark.doc || k.relay !== mark.relay || k.reader !== mark.reader || k.pub !== mark.pub || typeof k.owner !== 'string' || !k.sign || typeof k.sign !== 'object') return null;
  return { ...mark, owner: k.owner, sign: k.sign };
}
export const offMark = (entries, doc, now = Date.now()) => ({ doc: doc.id, on: false, after: before(entries, doc.id).after, at: now });
