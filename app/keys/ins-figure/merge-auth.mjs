// merge-auth.mjs: "This is mine too". A new device proves the Foldbase password to one of the person's own, and the two end with a key nobody between them has (CONNECT-MERGE-2026-12-26.md).
//
//   asker   -> keeper   ask     OPAQUE's first message, and a fresh X-Wing key
//   keeper  -> asker    answer  OPAQUE's answer from the record kept with the sealed list, and a secret wrapped to that X-Wing key
//   asker   -> keeper   proof   OPAQUE's last message, and a MAC under the new key
//   key = HKDF-SHA256(OPAQUE's session key | the X-Wing secret, salt = SHA-256 of the link, both devices' keys and every message)
//
// The password check is OPAQUE (RFC 9807), vendored and reviewed by others (vendor/opaque); nothing here is a password scheme of our own. Its messages are tied to this link and these two devices by the salt: one who
// passes them on from another link, or changes one, ends with another key, so the MAC fails and what is sealed under it does not open. X-Wing is there because OPAQUE alone is classical.
//
// WHAT THE RECORD GIVES AWAY. Whoever holds it can guess the password on their own computer, at the cost of one Argon2id (64 MB) a guess. So it is kept only in the sealed list. Guesses made through a device are limited by
// the caller (connect.mjs), which counts ANSWERS, since a wrong guess need never be reported.
import { newBox, wrapKey, unwrapKey, isHybridKey } from '../con-figure/pq-wrap.mjs';
import { hkdf, hmac, concat } from '../kdf.mjs';

export const PASSWORD_MIN = 10;   // typed gap: hand-set
const NS = 'foldbase-merge/1', te = new TextEncoder(), td = new TextDecoder(), WHO = 'foldbase';
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const isHex = (s, n) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);   // regex-ok: hex key format
const sha = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text)));
const fail = (code, message) => Object.assign(new Error(message), { code });
const b64 = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const text = (v, most) => { if (typeof v !== 'string' || !v || v.length > most) throw fail('BAD_STEP', 'that is not a step of this check'); return v; };
/** one password, however the keyboard composed its letters */
const typed = (password) => String(password ?? '').normalize('NFKC');
let loaded = null;
const opaque = () => (loaded ||= import('../../vendor/opaque/opaque.mjs').then(async (O) => { await O.ready; return O; }));   // half a megabyte: only when two devices are being merged

/** what is kept to check a password against: never the password */
export async function makeRecord(password) {
  const p = typed(password); if ([...p].length < PASSWORD_MIN) throw fail('SHORT', `Use at least ${PASSWORD_MIN} characters.`);
  const { client, server } = await opaque(), setup = server.createSetup();
  const { clientRegistrationState, registrationRequest } = client.startRegistration({ password: p });
  const { registrationResponse } = server.createRegistrationResponse({ serverSetup: setup, userIdentifier: WHO, registrationRequest });
  const { registrationRecord } = client.finishRegistration({ password: p, registrationResponse, clientRegistrationState });
  return { v: 1, setup, record: registrationRecord };
}
export const isRecord = (r) => !!r && r.v === 1 && typeof r.setup === 'string' && typeof r.record === 'string';

/** the link and its two devices, as what both sides hash. `link`: its root key; `asker`, `keeper`: the devices' keys in it */
const place = (at) => { for (const k of ['link', 'asker', 'keeper']) if (!isHex(at && at[k], 64)) throw fail('BAD_PLACE', 'the link and its two devices are not known'); return [NS, at.link, at.asker, at.keeper]; };
async function keysOf(sessionKey, secretHex, at, ask, answer, last) {
  const ikm = concat(b64(sessionKey), unhex(secretHex)), salt = await sha(JSON.stringify([place(at), ask.o, ask.box, answer.o, answer.wrap, last]));
  const out = async (label) => hkdf(ikm, salt, te.encode(`${NS}/${label}`));
  return { key: hex(await out('key')), mac: hex(await hmac(await out('proof'), salt)) };
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const wrapAad = (at, box) => `${place(at).join('|')}|${box}`;

/** the new device starts. `msg` is what it sends; the rest stays here */
export async function ask(password, at) {
  place(at); const { client } = await opaque(), p = typed(password), { clientLoginState, startLoginRequest } = client.startLogin({ password: p }), box = newBox();
  return { msg: { o: startLoginRequest, box: box.pub }, password: p, state: clientLoginState, secret: box.secret, at };
}
/** six figures of what was asked, for both screens to show */
export async function matchNumber(msg, at) {
  const d = await sha(JSON.stringify(['number', place(at), text(msg && msg.o, 4000), text(msg.box, 4000)])); return String(new DataView(d.buffer).getUint32(0) % 1000000).padStart(6, '0');
}
/** one of the person's own devices answers: this is one guess */
export async function answer(record, msg, at) {
  if (!isRecord(record)) throw fail('NO_PASSWORD', 'this Foldbase has no password yet');
  if (!isHybridKey(text(msg && msg.box, 4000))) throw fail('BAD_STEP', 'that is not a step of this check');
  const { server } = await opaque(), asked = { o: text(msg.o, 4000), box: msg.box };
  const { serverLoginState, loginResponse } = server.startLogin({ serverSetup: record.setup, userIdentifier: WHO, registrationRecord: record.record, startLoginRequest: asked.o });
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  return { msg: { o: loginResponse, wrap: JSON.stringify(await wrapKey(asked.box, secret, { aad: wrapAad(at, asked.box) })) }, state: serverLoginState, secret, asked, at };
}
/** the new device proves it knew the password: { msg, key }, or null when the password was wrong */
export async function prove(mine, msg) {
  const { client } = await opaque(), said = { o: text(msg && msg.o, 4000), wrap: text(msg.wrap, 8000) };
  const done = client.finishLogin({ clientLoginState: mine.state, loginResponse: said.o, password: mine.password }); if (!done) return null;
  let wrap = null; try { wrap = JSON.parse(said.wrap); } catch (e) { /* refused below */ }
  const secret = await unwrapKey(mine.secret, wrap, { aad: wrapAad(mine.at, mine.msg.box) }); if (!secret) throw fail('CHANGED', 'the answer was not made for this device: start again');
  const { key, mac } = await keysOf(done.sessionKey, secret, mine.at, mine.msg, said, done.finishLoginRequest);
  return { msg: { o: done.finishLoginRequest, mac }, key };
}
/** the person's own device takes the proof, once: the key, or it throws */
export async function accept(kept, msg) {
  if (!kept.state) throw fail('USED', 'an answer takes one proof, once'); const state = kept.state; kept.state = null;
  const { server } = await opaque(); let sessionKey;
  try { ({ sessionKey } = server.finishLogin({ serverLoginState: state, finishLoginRequest: text(msg && msg.o, 4000) })); } catch (e) { throw fail('WRONG', 'that did not match'); }
  const { key, mac } = await keysOf(sessionKey, kept.secret, kept.at, kept.asked, kept.msg, msg.o);
  if (!isHex(msg.mac, 64) || !same(mac, msg.mac)) throw fail('WRONG', 'that did not match');
  return key;
}

const aes = async (keyHex, purpose, uses) => crypto.subtle.importKey('raw', await hkdf(unhex(keyHex), new Uint8Array(0), te.encode(`${NS}/seal/${purpose}`)), 'AES-GCM', false, uses);
/** text sealed under the key, for one purpose */
export async function sealWith(key, purpose, said) { const iv = crypto.getRandomValues(new Uint8Array(12)); return hex(concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key, purpose, ['encrypt']), te.encode(said))))); }
export async function openWith(key, purpose, box) { const b = unhex(String(box)); return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, await aes(key, purpose, ['decrypt']), b.subarray(12))); }
