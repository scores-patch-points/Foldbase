// live-crypto.mjs: the sealing of a live stream, shared by the one who sends it (Node) and the page that plays it (browser), so there is ONE definition of it. WebCrypto only; no library.
//   * A password makes the key: PBKDF2-HMAC-SHA256, a random salt (public, in the stream's manifest), LIVE.iterations rounds. The server never sees the password, the key or any plain bytes.
//   * Every chunk of the stream is sealed with AES-256-GCM. Its nonce is a random per-stream prefix and the chunk's number, so no nonce is used twice under one key; what the chunk is for (the stream's id, its
//     number, its kind) is authenticated, so a server that reorders, repeats, swaps or alters chunks (or moves them between streams) is caught: the chunk does not open.
//   * Each chunk is padded to a multiple of LIVE.bucket before sealing, so what a server can see of a chunk's size says less about the picture.
//   * A wrong password and a tampered chunk look the same (it does not open): there is nothing to tell the two apart, and nothing partial is ever returned.
//   * THE PASSWORD IS SHARED, SO IT CANNOT SAY WHO MADE A CHUNK: every viewer can seal a chunk that opens. So the sender also SIGNS every sealed chunk (ECDSA P-256) with a key only the sender holds, and everyone who
//     handles a chunk (the relay, a viewer playing it, a viewer passing it on) checks the signature first, with no password needed. The stream's id is the hash of the sender's public key, so the link itself names
//     the key: a description, a chunk or an end marker made by anyone else (a viewer, the relay, another stream) fails against the id in the link. Signing is over the sealed bytes, and over the stream's id, the chunk's
//     number and its kind, so a chunk cannot be moved, repeated as another, or taken from another stream.
export const LIVE = Object.freeze({ iterations: 600000, minIterations: 200000, bucket: 65536 });      // typed gaps: the work per guess (OWASP's figure for PBKDF2-SHA256), the least a viewer accepts from a manifest (so a server cannot talk it down), the padding step
export class LiveError extends Error { constructor(code, message) { super(message || code); this.code = code; } }
const te = new TextEncoder();
export const toB64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };   // regex-ok: base64url
export const fromB64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));   // regex-ok: base64url
export const randomB64 = (n) => toB64(crypto.getRandomValues(new Uint8Array(n)));

/** the stream's key from the password: the salt and the number of rounds come from the manifest, and too few rounds are refused */
export async function deriveKey(password, salt, iterations) {
  if (!(iterations >= LIVE.minIterations)) throw new LiveError('weak-kdf', `a stream asking for fewer than ${LIVE.minIterations} rounds is refused`);
  if (typeof password !== 'string' || !password.length) throw new LiveError('no-password');
  const base = await crypto.subtle.importKey('raw', te.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const nonce = (epoch, index) => { const n = new Uint8Array(12); n.set(epoch.subarray(0, 4), 0); new DataView(n.buffer).setBigUint64(4, BigInt(index)); return n; };
const aad = (id, index, kind) => te.encode(`fb-live/2|${id}|${index}|${kind}`);
const pad = (data) => { const total = Math.ceil((4 + data.length) / LIVE.bucket) * LIVE.bucket, out = new Uint8Array(total); new DataView(out.buffer).setUint32(0, data.length); out.set(data, 4); return out; };
const unpad = (p) => { const n = new DataView(p.buffer, p.byteOffset, p.byteLength).getUint32(0); if (n > p.length - 4) throw new LiveError('bad-chunk'); return p.subarray(4, 4 + n); };
/** seal one chunk: { id, epoch (4 bytes), index, kind } says what it is; the result is what goes to the server */
export async function sealChunk(key, { id, epoch, index, kind }, data) { return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(epoch, index), additionalData: aad(id, index, kind) }, key, pad(data))); }
/** open one chunk, or throw LiveError('not-opened'): a wrong password, a changed byte, and a chunk that is not the one asked for are all the same to the one who asks */
export async function openChunk(key, { id, epoch, index, kind }, bytes) {
  let plain; try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(epoch, index), additionalData: aad(id, index, kind) }, key, bytes)); } catch { throw new LiveError('not-opened', 'wrong password, or the chunk was changed on the way'); }
  return unpad(plain);
}

// ---------- who made it: the sender's signature ----------
export const SIG = 64;      // an ECDSA P-256 signature as WebCrypto makes it: r then s, 32 bytes each
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
/** what a chunk is for follows from its number, the same for the sender, the relay and every viewer: 0 the sealed description, 1 the start of the file, then media */
export const kindOf = (index) => (index === 0 ? 'meta' : index === 1 ? 'init' : 'media');
/** a stream's id is the first 16 bytes of the hash of the sender's public key: the link names the key it will be checked against */
export const idOf = async (publicRaw) => toB64((await sha256(publicRaw)).subarray(0, 16));
export const importPublic = (raw) => crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
/** a new sender: the private key is not exportable and never leaves this call's caller; the id comes from the public key */
export async function newSender() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']), publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { privateKey: pair.privateKey, publicRaw, id: await idOf(publicRaw) };
}
const sign = async (privateKey, bytes) => new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, bytes));
const verify = (publicKey, sig, bytes) => crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, sig, bytes);
const chunkInput = (id, index, sealed) => cat(te.encode(`fb-live/2|chunk|${id}|${index}|${kindOf(index)}|`), sealed);
/** sealed bytes followed by the sender's signature over them (and over the id, the number and the kind) */
export async function signChunk(privateKey, { id, index }, sealed) { return cat(sealed, await sign(privateKey, chunkInput(id, index, sealed))); }
/** check a signed chunk against the stream's public key and return the sealed bytes, or throw LiveError('forged'): no password is needed, so a relay or a viewer passing it on can check it too */
export async function verifyChunk(publicKey, { id, index }, signed) {
  if (!(signed && signed.length > SIG)) throw new LiveError('forged', 'a chunk without a signature');
  let ok = false; try { ok = await verify(publicKey, signed.subarray(signed.length - SIG), chunkInput(id, index, signed.subarray(0, signed.length - SIG))); } catch { ok = false; }
  if (!ok) throw new LiveError('forged', 'a chunk the sender did not make'); return signed.subarray(0, signed.length - SIG);
}
const manifestInput = (id, m) => te.encode(`fb-live/2|manifest|${id}|${m.v}|${m.salt}|${m.iter}|${m.epoch}`);
export const signManifest = async (privateKey, id, m) => toB64(await sign(privateKey, manifestInput(id, m)));
/** a description is genuine if its key hashes to the id in the link and its signature is that key's; returns the key to check the chunks with. The password's salt, the rounds and the prefix are all inside the signature. */
export async function verifyManifest(id, m) {
  try {
    if (!m || m.v !== 2 || !Number.isInteger(m.iter) || typeof m.salt !== 'string' || typeof m.epoch !== 'string') throw new Error('shape');
    const raw = fromB64(m.pk); if (raw.length !== 65 || (await idOf(raw)) !== id) throw new Error('not this stream\'s key'); const key = await importPublic(raw);
    if (!(await verify(key, fromB64(m.sig), manifestInput(id, m)))) throw new Error('signature'); return key;
  } catch { throw new LiveError('forged', 'this description is not from the sender the link names'); }
}
const endInput = (id, last) => te.encode(`fb-live/2|end|${id}|${last}`);
export const signEnd = async (privateKey, id, last) => toB64(await sign(privateKey, endInput(id, last)));
/** the stream is over only if the sender said so: a relay that merely stops answering proves nothing */
export async function verifyEnd(publicKey, id, end) { try { return !!end && Number.isInteger(end.last) && (await verify(publicKey, fromB64(end.sig), endInput(id, end.last))); } catch { return false; } }
