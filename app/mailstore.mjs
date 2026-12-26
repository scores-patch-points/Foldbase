// mailstore.mjs: a route that keeps a space's sealed objects as messages in the person's own mailbox, whichever provider it is. The provider is an ADAPTER (a few
// calls: put a message in a folder, list a folder newest first, read one back, remove one); everything that matters lives here once, and one conformance
// suite (test/mailstore.test.mjs) runs it against a stand-in for each provider.
//
// WHAT AN OBJECT BECOMES
//   An object (a pharos segment, named <writer>/<seq>-<count>-<hash8>.seg) is cut into SHARDS, one message each. A message is a text part that names the object and
//   the shard's place in it ("fb:<name> <i>/<n>": a listing reads it from the provider's preview, with no second call), and the shard's bytes as an attachment. It is
//   put straight into one folder with the provider's insert/import call, which does not send or deliver anything: nobody receives it, and it is never in the inbox.
//   The shard that says it is number 0 is written LAST, so an object that was not finished does not exist. Reading verifies each shard's checksum, then the whole.
//
// THE CHAIN
//   Names carry the writer and a per-writer sequence number, so a missing number is a visible gap; every entry inside records the frontier it had seen (pharos core).
//   A mailbox lists newest first, so a device that has already read the older ones asks only for what is new: it pages from the newest message and stops at the first
//   one it already knows. Messages other devices removed are noticed at the next full listing (every FULL_MS), or when a read finds one gone.
//   Typed gap: Foldbase does not yet write a periodic checkpoint (the folded state up to a point) so that a new device could skip the old segments; a new device reads all.
//
// PACKS (the long-term copy)
//   One message per change adds up. compact() takes the loose objects and writes them as ONE object, a pack, cut into blocks like any other object: the objects one after
//   another, then a header that names each (name, offset, length, checksum), then the header's length and a magic word. The header is at the END, so a reader that knows a
//   pack's size reads the last block, finds the header, and from then on fetches only the blocks an object lives in. Pharos sees the same names throughout: an object is
//   found loose or in a pack, and nothing above this file can tell which. Only after the pack has been written and read back whole are the loose messages trashed.
//   INDEX AND ACTIVATION, kept apart as everywhere in Foldbase (see cache.mjs): a pack's header is the INDEX. It is derived from the objects, immutable, kept in the pack itself so
//   it can never be lost without the pack, and cached here in memory; the list of pack names is the only manifest, and it is the mailbox's own listing. ACTIVATION, which blocks
//   were read and how lately, is private to this device: it decides which blocks stay cached and is never written to the mailbox.
//   Packs merge as they grow: a pack joins a tidy only if the rest of it is at least as big, so a large old pack is left alone. Typed gaps: a pack's header names objects in the clear
//   like the loose messages' text does, and the header cache is in memory only (a reload reads one block per pack again).
//
// WHAT A MAILBOX CANNOT DO: see each adapter's file. In every provider the messages stay in the account's own storage, search and retention rules (a work account's
// legal hold or archive keeps a copy of everything, deleted or not), and the account's owner can see that the messages exist.
export const SHARD = 3 * 1024 * 1024;
export const FULL_MS = 10 * 60 * 1000;
export const PACK = 'fbpack:';   // a pack's object name: not a name a pharos writer can have (a writer's name has no colon)
const MAGIC = new TextEncoder().encode('FBPACK1\n');
export const MARK = 'fb:';
/** the plain words every message carries, for whoever opens the mailbox one day: what it is, that nobody sent it, that it must not be deleted, and who to ask */
export const NOTE = [
  'PLEASE DO NOT DELETE, EDIT, MOVE OR "CLEAN UP" THIS MESSAGE.',
  'This is one small piece of locked (encrypted) data from a Foldbase space, filed here by the space owner\'s own Foldbase app. Nobody sent it to you.',
  'Foldbase keeps its records as many such pieces in this folder. Deleting one can permanently break or lose part of those records.',
  'You cannot read it: it is scrambled with a key only the space\'s owner holds, so there is nothing here to review or act on.',
  'If you need storage space, or want this folder gone, ask the space owner first.'].join('\n');
/** the same words for a piece that was SENT to this mailbox by another person's Foldbase app (maildrop.mjs), not filed by its own owner */
export const NOTE_SENT = [
  'PLEASE DO NOT DELETE, EDIT, MOVE OR "CLEAN UP" THIS MESSAGE.',
  'This is one small piece of locked (encrypted) data from a shared Foldbase network, sent to you by another member\'s Foldbase app. It is not a message from a person.',
  'Your Foldbase app files it away by itself. Deleting one can permanently break or lose part of the shared records on this device.',
  'You cannot read it: it is scrambled with a key only the network\'s members hold, so there is nothing here to review or act on.',
  'If it keeps arriving and you do not want it, ask the network\'s owner to remove this address.'].join('\n');
/** The subject and the sender of a message carry no product word and nothing the same in every message, so that a search of a mailbox for one cannot find the rest: each is a fresh random mark
 *  (the sender at a domain no mail can come from, `.invalid`, where the provider's own call does not set it). Neither is READ: a listing reads the piece from the provider's preview text and
 *  a read from the X-Foldbase line or the text part, so nothing depends on them. What is still in the message, and said so it is not assumed: the plain note to whoever opens the mailbox
 *  (NOTE, which does name the product, on purpose, so that nobody deletes a piece), the X-Foldbase line, the `fb:` mark, the attachment's name, and the `.invalid` domain. Typed gap. */
const mark = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
export const subjectOf = () => mark(6);
export const senderOf = () => `${mark(8)}@mail.invalid`;

import { activationIndex } from './cache.mjs';

// ---- bytes <-> text ----
export const b64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const b64url = (s) => btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');   // regex-ok: trailing base64 padding
export const unb64url = (s) => atob(String(s).replaceAll('-', '+').replaceAll('_', '/'));
export const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));
const ENTITY = { '&#39;': "'", '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#x27;': "'" };
export const unescapeHtml = (s) => String(s).replace(/&#39;|&#x27;|&quot;|&amp;|&lt;|&gt;/g, (m) => ENTITY[m]);   // regex-ok: HTML entities a provider puts in a preview
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** run fn over items, at most n at a time, results in order; after one fails no new item is started */
export async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, n), items.length) }, async () => { while (!failed && next < items.length) { const k = next++; try { out[k] = await fn(items[k], k); } catch (e) { failed = true; throw e; } } }));
  return out;
}

/** a request that is tried again when the provider says it is busy (429, 5xx), the wait doubling each time */
export async function withRetry(send, { retries = 3, base = 300 } = {}) {
  for (let attempt = 0; ; attempt++) { const r = await send(); if ((r.status === 429 || r.status >= 500) && attempt < retries) { await sleep(base * 2 ** attempt); continue; } return r; }
}

// ---- a pack, built: the objects one after another, then the index, its length and the magic word. Pure: the same objects make the same pack, whoever builds it (a sender batching what it has to send does too) ----
const u32b = (n) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
/** objs: [{ n: name, bytes }] -> { name, body, list } where name is `fbpack:<id>.pack` and list is [{ n, o, l, h }]: where each object is and its checksum */
export async function buildPack(objs) {
  objs = [...objs].sort((x, y) => (x.n < y.n ? -1 : 1));
  const list = []; let o = 0; for (const x of objs) { list.push({ n: x.n, o, l: x.bytes.length, h: await sha(x.bytes) }); o += x.bytes.length; }
  const header = new TextEncoder().encode(JSON.stringify({ v: 1, objects: list })), id = (await sha(new TextEncoder().encode(list.map((x) => `${x.n}:${x.h}`).join('\n')))).slice(0, 16), name = `${PACK}${id}.pack`;
  const body = new Uint8Array(o + header.length + 12); let p = 0; for (const x of objs) { body.set(x.bytes, p); p += x.bytes.length; } body.set(header, p); body.set(u32b(header.length), p + header.length); body.set(MAGIC, p + header.length + 4);
  return { name, body, list };
}

// ---- the shard, as a message ----
/** an RFC 822 message for one shard: the text part (read from the preview) and the bytes as an attachment; headers say the same, for exact reading. The mailbox's insert and
 *  JMAP's import take this as it is. */
export function shardMessage({ name, index, count, total, whole, part, bytes, to, note }) {
  const edge = `fb${mark(8)}`, me = senderOf();
  const lines = b64(bytes).match(/.{1,76}/g) || [];   // regex-ok: wrapping base64 at 76 characters
  return [
    `From: ${me}`, `To: ${to || me}`, `Subject: ${subjectOf()}`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${edge}@mail.invalid>`, `X-Foldbase: 1 ${name} ${index}/${count} ${total} ${whole} ${part}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${edge}"`, '',
    `--${edge}`, 'Content-Type: text/plain; charset=utf-8', '', `${MARK}${name} ${index}/${count}`, ...(note || NOTE).split('\n'), '',
    `--${edge}`, 'Content-Type: application/octet-stream; name="locked.bin"', 'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment; filename="locked.bin"', '', ...lines, '', `--${edge}--`, '',
  ].join('\r\n');
}
/** read a shard back from its message text: { name, index, count, total, whole, part, bytes } or null if it is not one of ours */
export async function readShard(raw) {
  const head = raw.indexOf('\r\n\r\n'), top = head < 0 ? raw : raw.slice(0, head);
  const line = top.split('\r\n').find((l) => l.startsWith('X-Foldbase: ')); if (!line) return null;
  const [, v, name, place, total, whole, part] = line.split(' '); if (v !== '1' || !name || !place) return null;
  const [index, count] = place.split('/').map(Number);
  const at = raw.indexOf('Content-Transfer-Encoding: base64'); if (at < 0) return null;
  const from = raw.indexOf('\r\n\r\n', at) + 4, to = raw.indexOf('\r\n--', from);
  const bytes = unb64(raw.slice(from, to < 0 ? raw.length : to).replaceAll('\r\n', ''));
  if (await sha(bytes) !== part) throw new Error(`a shard of ${name} does not match its checksum`);
  return { name, index, count, total: Number(total), whole, part, bytes };
}
/** what a provider with no custom headers keeps in the text part instead: two lines, the place ("fb:<name> <i>/<n>") and the details ("<total> <whole> <part>") */
export const textPart = ({ name, index, count, total, whole, part }) => `${MARK}${name} ${index}/${count}\n${total} ${whole} ${part}\n${NOTE}`;
/** a shard from its text part and its bytes, checked against the checksums in the text */
export async function shardFromText(text, bytes) {
  const [first, second] = unescapeHtml(text).split(/\r?\n/);   // regex-ok: the line break of a text part
  const place = readSnippet(first || ''); if (!place || !second) return null;
  const [total, whole, part] = second.split(' ');
  if (await sha(bytes) !== part) throw new Error(`a shard of ${place.name} does not match its checksum`);
  return { ...place, total: Number(total), whole, part, bytes };
}
/** the object named at the start of a preview: "fb:<name> <i>/<n> …" -> { name, index, count }, or null when the preview was cut before the place (the caller reads the message) */
export function readSnippet(snippet) {
  const s = unescapeHtml(snippet).trim(); if (!s.startsWith(MARK)) return null;
  const [first, place] = s.split(/\s+/); if (!place) return null;   // regex-ok: whitespace between the tokens of our own marker
  const [i, n] = place.split('/').map(Number); if (!Number.isInteger(i) || !Number.isInteger(n) || n < 1 || i < 0 || i >= n) return null;
  return { name: first.slice(MARK.length), index: i, count: n };
}

/**
 * The route for a space, over any adapter:
 *   adapter.insert(shard)        put one shard in the folder; returns its id        adapter.trash(id)       remove one
 *   adapter.page(token)          -> { items: [{ id, text }], next } newest first    adapter.read(id)        -> a shard, or null if it is gone
 *   adapter.shard                bytes per message for this provider
 * list / get / putNew / del: the carrier contract.  compact / shouldCompact / compactIfDue: packing.  getRange: some bytes of an object, from only the blocks they are in.
 */
export function mailCarrier(adapter, { shard = adapter.shard || SHARD, fresh = 15000, full = FULL_MS, concurrency = 4, cacheBytes = 24 * 1024 * 1024 } = {}) {
  const listed = new Set();   // ids a listing has shown. A message this device filed itself is not one until a listing shows it: another device's may lie just under it, unseen
  const at = new Map(), byId = new Map();   // "name\0index" -> { id, count };  id -> "name\0index"
  const meta = new Map(), sizes = new Map(), heads = new Map(), where = new Map();   // name -> { total, block };  name -> bytes (known);  pack -> its header;  object -> { pack, o, l, h }
  const blocks = new Map(), activation = activationIndex(); let blockBytes = 0;   // blocks read, and which were read how lately: THIS device only, never written to the mailbox
  let listedAt = 0, fullAt = 0;
  const keyOf = (name, i) => `${name}\0${i}`;
  async function shardOf(item) {
    const s = readSnippet(item.text || ''); if (s) return s;
    const m = await adapter.read(item.id); return m || null;   // a preview cut short: read the message
  }
  async function refresh(forceFull = false) {
    if (adapter.arrive) await adapter.arrive();   // mail that other people SENT to this mailbox is filed into the folder first (maildrop.mjs), so the listing below finds it
    const incremental = !forceFull && listedAt && Date.now() - fullAt < full, found = new Map(), seen = []; let token, stop = false;
    do {
      const p = await adapter.page(token);
      for (const it of p.items) {
        if (incremental && listed.has(it.id)) { stop = true; break; }   // newest first: everything beyond this is already known
        seen.push(it.id); if (incremental && byId.has(it.id)) continue;   // filed from here
        const s = await shardOf(it); if (s) found.set(it.id, { key: keyOf(s.name, s.index), count: s.count });
      }
      token = p.next;
    } while (token && !stop);
    if (!incremental) { at.clear(); byId.clear(); listed.clear(); fullAt = Date.now(); }
    for (const id of seen) listed.add(id);
    for (const [id, v] of found) { const had = at.get(v.key); if (!had || !byId.has(had.id)) at.set(v.key, { id, count: v.count }); byId.set(id, v.key); }   // the copy already in use stays in use: one that turns up later under its name does not take its place
    listedAt = Date.now();
  }
  /** every object that is whole (packs included): every shard it says it has is there */
  function wholeNames() {
    const out = [];
    for (const [k, v] of at) { const [name, i] = k.split('\0'); if (i !== '0') continue; let whole = true; for (let n = 1; n < v.count; n++) if (!at.has(keyOf(name, n))) whole = false; if (whole) out.push(name); }
    return out;
  }
  const packNames = () => wholeNames().filter((n) => n.startsWith(PACK));
  const looseNames = () => wholeNames().filter((n) => !n.startsWith(PACK));
  const forget = (key) => { const v = at.get(key); if (v) byId.delete(v.id); at.delete(key); };

  // ---- blocks: read once, kept while this device keeps reading them ----
  function keep(key, bytes) {
    blocks.set(key, bytes); blockBytes += bytes.length; activation.read(key);
    while (blockBytes > cacheBytes && blocks.size > 1) {   // drop what this device has read least lately, never the one just kept
      let worst = null, low = Infinity; for (const k of blocks.keys()) { if (k === key) continue; const v = activation.value(k); if (v < low) { low = v; worst = k; } }
      if (worst === null) break; blockBytes -= blocks.get(worst).length; blocks.delete(worst);
    }
  }
  async function block(name, i) {
    const key = keyOf(name, i), had = blocks.get(key); if (had) { activation.read(key); return had; }
    const loc = at.get(key); if (!loc) return null;
    const m = await adapter.read(loc.id); if (!m) { forget(key); return null; }
    meta.set(name, { total: m.total, count: m.count, last: i === m.count - 1 ? m.bytes.length : meta.get(name)?.last });
    keep(key, m.bytes); return m.bytes;
  }
  /** some bytes of an object, reading only the blocks they are in */
  async function getRange(name, start, end) {
    const first = at.get(keyOf(name, 0)); if (!first) return null;
    let m = meta.get(name);
    if (!m || m.last === undefined) { if (!(await block(name, first.count - 1))) return null; m = meta.get(name); }
    const total = m.total, b = first.count > 1 ? (total - m.last) / (first.count - 1) : total, to = Math.min(end, total);
    if (start >= to) return new Uint8Array(0);
    const i0 = Math.floor(start / b), i1 = Math.floor((to - 1) / b), got = await pool(Array.from({ length: i1 - i0 + 1 }, (_, k) => i0 + k), concurrency, (i) => block(name, i));
    if (got.some((x) => !x)) return null;
    const joined = new Uint8Array(got.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of got) { joined.set(x, o); o += x.length; }
    return joined.subarray(start - i0 * b, to - i0 * b);
  }

  // ---- packs: the header at the end is the index ----
  const u32 = (n) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const readU32 = (a, o) => ((a[o] << 24) | (a[o + 1] << 16) | (a[o + 2] << 8) | a[o + 3]) >>> 0;
  async function packHeader(name) {
    if (heads.has(name)) return heads.get(name);
    const first = at.get(keyOf(name, 0)); if (!first || !(await block(name, first.count - 1))) return null;
    const total = meta.get(name).total, tail = await getRange(name, Math.max(0, total - 12), total); if (!tail || tail.length < 12 || !MAGIC.every((x, i) => tail[4 + i] === x)) return null;
    const len = readU32(tail, 0), start = total - 12 - len; if (start < 0) return null;
    const raw = await getRange(name, start, total - 12); if (!raw) return null;
    let j; try { j = JSON.parse(new TextDecoder().decode(raw)); } catch (e) { return null; }
    if (!j || j.v !== 1 || !Array.isArray(j.objects)) return null;
    const head = { objects: new Map(j.objects.filter((x) => x && typeof x.n === 'string' && x.o >= 0 && x.l >= 0 && x.o + x.l <= start).map((x) => [x.n, x])) }; heads.set(name, head); return head;
  }
  /** learn the headers of the packs the listing shows, and what each holds */
  async function syncPacks() {
    const todo = packNames().filter((n) => !heads.has(n)); if (todo.length) await pool(todo, concurrency, (n) => packHeader(n));
    for (const pack of [...heads.keys()]) if (!at.has(keyOf(pack, 0))) heads.delete(pack);   // a pack that is gone takes its objects with it...
    for (const [n, v] of [...where]) if (!heads.has(v.pack)) where.delete(n);
    for (const [pack, h] of heads) for (const [n, x] of h.objects) if (!where.has(n)) where.set(n, { pack, o: x.o, l: x.l, h: x.h });   // ...and an object is found in whichever pack still holds it
  }
  const names = () => [...new Set([...looseNames(), ...where.keys()])];

  async function list() { if (!listedAt || Date.now() - listedAt >= fresh) { await refresh(); await syncPacks(); } return names(); }
  async function readLoose(name) {
    const first = at.get(keyOf(name, 0)); if (!first) return null;
    const locs = []; for (let i = 0; i < first.count; i++) { const loc = at.get(keyOf(name, i)); if (!loc) return null; locs.push(loc); }
    const parts = await pool(locs, concurrency, (loc) => adapter.read(loc.id));   // the shards are read side by side: a mailbox's wait is mostly the round trip
    const lost = parts.findIndex((m) => !m); if (lost >= 0) { forget(keyOf(name, lost)); return null; }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.bytes.length, 0)); let o = 0; for (const p of parts) { out.set(p.bytes, o); o += p.bytes.length; }
    if (out.length !== parts[0].total || await sha(out) !== parts[0].whole) throw new Error(`${name} does not match its checksum`);
    return out;
  }
  async function readPacked(name) {
    const w = where.get(name); if (!w) return null;
    const bytes = await getRange(w.pack, w.o, w.o + w.l); if (!bytes) return null;
    if (bytes.length !== w.l || await sha(bytes) !== w.h) throw new Error(`${name} does not match its checksum`);
    return bytes;
  }
  async function get(name) {
    const have = async () => (looseNames().includes(name) ? readLoose(name) : null) ?? (where.has(name) ? readPacked(name) : null);
    let out = await have(); if (out) { sizes.set(name, out.length); return out; }
    await refresh(); await syncPacks();   // not found, or gone from under a stale listing (another device packed it): look again
    out = await have(); if (out) sizes.set(name, out.length); return out;
  }
  async function putNew(name, bytes) {
    if (!/^[^\s]{1,512}$/.test(name)) throw new Error(`${name} is not a name a mailbox can keep`);   // regex-ok: an object name has no spaces: the listing reads it up to the first one
    const had = await get(name);
    if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); }
    const count = Math.max(1, Math.ceil(bytes.length / shard)), whole = await sha(bytes), pieces = [];
    for (let i = 0; i < count; i++) { const part = bytes.subarray(i * shard, (i + 1) * shard); pieces.push({ name, index: i, count, total: bytes.length, whole, part: await sha(part), bytes: part }); }
    const put = async (p) => { const id = await adapter.insert(p); at.set(keyOf(p.name, p.index), { id, count: p.count }); byId.set(id, keyOf(p.name, p.index)); };
    await pool(pieces.slice(1), concurrency, put);   // the rest first, side by side; shard 0 only after every one of them is in: until it is there the object does not exist
    await put(pieces[0]); sizes.set(name, bytes.length);
  }
  /** every message that says it is this piece: two devices that filed one at the same moment, or a cut line that filed it twice, leave more than one */
  const copiesOf = (key, first) => [first, ...[...byId].filter(([id, k]) => k === key && id !== first).map(([id]) => id)];
  async function delLoose(name, o) {
    const first = at.get(keyOf(name, 0)); if (!first) return;
    const order = [0, ...Array.from({ length: first.count - 1 }, (_, i) => first.count - 1 - i)];   // writing ended with shard 0, so deleting starts with it: the object is gone at once
    for (const i of order) { const k = keyOf(name, i), loc = at.get(k); if (!loc) continue; for (const id of copiesOf(k, loc.id)) { await adapter.trash(id, o); byId.delete(id); listed.delete(id); } forget(k); blocks.delete(k); }
  }
  /** `forever`: not left in the provider's trash either, where the adapter can do that */
  async function del(name, o) {
    await refresh(); await syncPacks();
    if (looseNames().includes(name)) await delLoose(name, o);
    const w = where.get(name); if (w) await dropFromPack(name);   // inside a pack: the pack is written again without it
  }
  /** an object inside a pack is removed by writing that pack again without it, reading the new one back, and only then trashing the old: a key that has to be destroyed
   *  (a file deleted for good) cannot be left in a message that cannot change. A pack that held only that object is simply trashed. */
  async function dropFromPack(name) {
    for (const pk of [...heads.keys()]) {
      const h = heads.get(pk); if (!h || !h.objects.has(name)) continue;
      const objs = [];
      for (const [n, x] of h.objects) { if (n === name) continue; const bytes = await getRange(pk, x.o, x.o + x.l); if (!bytes || await sha(bytes) !== x.h) throw new Error(`${n} could not be read out of ${pk}: not changing it`); objs.push({ n, bytes }); }
      const kept = objs.length ? await writePack(objs) : null;
      if (kept !== pk) await delLoose(pk);   // the old pack goes only once the new one is whole
      heads.delete(pk); where.delete(name); await syncPacks();
    }
  }

  // ---- compaction ----
  /** What a tidy would take: the loose objects, and the packs that are not much bigger than what is being added to them. A pack joins only if the rest of the merge is at least as big
   *  as it, so a large old pack is left alone and each byte is rewritten about log(n) times, not n (a loose object up to one block joins freely: a block is the least a mailbox can hold; a pack never does). A tidy is worth it only if it saves more messages than it writes (so a pile of
   *  tiny objects is packed, three nearly full messages are not). No threshold is typed in: both come from the objects' sizes and the block size. An object whose size is not known
   *  counts as a full block, so it is never packed on a guess. */
  function plan(force = false) {   // force: the person asked for a tidy, so every pack up to a block joins as well
    const items = [];
    for (const n of looseNames().filter((x) => !where.has(x))) { const count = at.get(keyOf(n, 0)).count; items.push({ n, pack: false, msgs: count, bytes: sizes.get(n) ?? shard * count }); }
    for (const n of packNames()) { const count = at.get(keyOf(n, 0)).count, m = meta.get(n), h = heads.get(n); if (h && m) { let held = 0; for (const x of h.objects.values()) held += x.l; items.push({ n, pack: true, msgs: count, bytes: held }); } }   // what it holds, its own index left out: the index is written again whatever joins
    items.sort((x, y) => x.bytes - y.bytes || (x.n < y.n ? -1 : 1));
    const take = []; let sum = 0;
    for (const it of items) {
      if (it.pack && !force && take.length && it.bytes > sum) continue;   // a pack joins only what is at least its size, however small: Gmail's block is 3 MB, and a pack under it written again at every tidy was hundreds of MB a day
      if (take.length && it.bytes > Math.max(sum, shard)) break;   // a loose object up to a block always joins: it is the least a mailbox can hold
      take.push(it); sum += it.bytes;
    }
    const now = take.reduce((n, x) => n + x.msgs, 0), after = Math.ceil((sum + 1024) / shard);   // the objects, and a header of about a kilobyte
    return { take, loose: take.filter((x) => !x.pack).map((x) => x.n), packs: take.filter((x) => x.pack).map((x) => x.n), now, after, worth: take.length >= 2 && now - after > after };
  }
  async function shouldCompact() { await list(); return plan().worth; }
  /** write these objects as one pack: the objects one after another, then the index. Returns the pack's name, once it has been read back whole and its own index names everything. */
  async function writePack(objs) {
    const { name, body, list: list2 } = await buildPack(objs);
    await putNew(name, body);
    const back = await readLoose(name); if (!back || back.length !== body.length) throw new Error('the pack did not read back whole: the old messages were kept');   // checked whole, by checksum
    heads.delete(name); await syncPacks(); const mine = heads.get(name); if (!mine || list2.some((x) => !mine.objects.has(x.n))) throw new Error('the pack\'s own index does not name everything: the old messages were kept');
    return name;
  }
  /** write what the plan takes as one pack, read it back whole, and only then trash the messages it replaces (they go to the provider's trash, which keeps them for a while) */
  async function compact({ force = false, trash = true } = {}) {
    await refresh(); await syncPacks();
    const { take, loose, packs, worth } = plan(force); if (take.length < 2 || (!worth && !force)) return { packed: 0, trashed: 0, pack: null, blocks: 0 };
    const objs = [];
    await pool(loose, concurrency, async (n) => { const bytes = await get(n); if (!bytes) throw new Error(`${n} could not be read: not packing`); objs.push({ n, bytes }); });
    for (const pk of packs) { const h = heads.get(pk); for (const [n, x] of h.objects) { const bytes = await getRange(pk, x.o, x.o + x.l); if (!bytes || await sha(bytes) !== x.h) throw new Error(`${n} could not be read out of ${pk}: not packing`); const had = objs.find((y) => y.n === n); if (!had) objs.push({ n, bytes }); else if (await sha(had.bytes) !== x.h) throw new Error(`there are two different copies of ${n}: not packing, so that neither is lost`); } }
    const name = await writePack(objs);
    let trashed = 0; if (trash) { await pool([...loose, ...packs.filter((x) => x !== name)], concurrency, async (n) => { await delLoose(n); trashed++; }); await syncPacks(); }
    return { packed: objs.length, trashed, pack: name, blocks: at.get(keyOf(name, 0)).count, merged: packs.length };
  }
  /** a mark that changes when what a name holds may have changed: the ids of its messages (a message cannot be edited, only replaced), or the pack it is in, where in it, and its checksum. null if it is not here. */
  function version(name) {
    const first = at.get(keyOf(name, 0)); const ids = (n) => { const f = at.get(keyOf(n, 0)); if (!f) return null; const out = []; for (let i = 0; i < f.count; i++) { const l = at.get(keyOf(n, i)); if (!l) return null; out.push(l.id); } return out.join(','); };
    if (first && !name.startsWith(PACK)) { const m = ids(name); return m === null ? null : `m:${m}`; }
    const w = where.get(name); if (w) { const m = ids(w.pack); return m === null ? null : `p:${w.pack}:${w.o}:${w.l}:${w.h}:${m}`; }
    return null;
  }
  const compactIfDue = async (o) => ((await shouldCompact()) ? compact(o) : { packed: 0, trashed: 0, pack: null, blocks: 0 });
  return { ...(adapter.account ? { account: () => adapter.account() } : {}), list, get, version, putNew, del, getRange, compact, shouldCompact, compactIfDue, _debug: { activation, blocks: () => blocks.size, packs: () => packNames() } };
}
