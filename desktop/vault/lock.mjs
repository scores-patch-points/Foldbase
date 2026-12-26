// lock.mjs: how the vault's one data key is locked. Runs only inside the vault service.
//
//   daily lock     inner: the data key wrapped to an X-Wing key made from the passphrase (pq-wrap.mjs, the app's own hybrid suite)
//                  outer: that wrap, sealed under a secret only this Mac's security chip can make, after Touch ID
//                  Both are needed, one inside the other: the chip's P-256 alone gives a wrap that still needs the passphrase, and the passphrase alone cannot reach the wrap.
//                  Without a chip there is only the inner lock.
//   recovery lock  the data key wrapped to an X-Wing key made from the recovery key (160 random bits). Works on any computer.
//
// The outer lock is made new after every opening (a new one-time key against the chip's public key), so a secret the chip gave once opens nothing later.
import crypto from 'node:crypto';
import { wrapKey, unwrapKey, boxPublic } from '../../app/keys/con-figure/pq-wrap.mjs';
import { hkdf } from '../../app/keys/kdf.mjs';
import { normalizeRecoveryKey } from '../../app/keys/ins-figure/recovery.mjs';

const te = (s) => Buffer.from(s, 'utf8'), CURVE = 'prime256v1';
export const STRETCH = Object.freeze({ N: 131072, r: 8, p: 1 });   // typed gap: hand-set. scrypt, because the service runs in Node, which has it; the pages have only PBKDF2
export const b64 = (b) => Buffer.from(b).toString('base64');
export const unb64 = (s) => Buffer.from(String(s || ''), 'base64');

/** the secret made from a passphrase: 32 bytes, the whole private half of its X-Wing key */
export const fromPassphrase = (passphrase, salt, { N, r, p } = STRETCH) => new Promise((yes, no) => crypto.scrypt(te(String(passphrase).normalize('NFC')), salt, 32, { N, r, p, maxmem: 256 * N * r }, (e, k) => (e ? no(e) : yes(new Uint8Array(k)))));
/** the secret made from a recovery key, or null if that is not one. It is random already, so it is not stretched */
export async function fromRecovery(key) { const k = normalizeRecoveryKey(key); return k ? hkdf(te(k), te('foldbase-vault/1'), te('recovery')) : null; }

const wrapTo = (secret, dataKey, aad) => wrapKey(boxPublic(secret), Buffer.from(dataKey).toString('hex'), { aad });
async function openWith(secret, wrap, aad) { const h = await unwrapKey(secret, wrap, { aad }); return h ? Buffer.from(h, 'hex') : null; }

export const lockRecovery = async (secret, dataKey, id) => ({ v: 1, id, wrap: await wrapTo(secret, dataKey, `vault-recovery|${id}`) });
export const openRecovery = (secret, r) => openWith(secret, r.wrap, `vault-recovery|${r.id}`);

const outerKey = async (shared, eph, id) => Buffer.from(await hkdf(shared, eph, te(`foldbase-vault/chip/1|${id}`)));
/** the daily lock. `chip` is { blob, pub } or null */
export async function lockDaily({ secret, dataKey, id, chip = null }) {
  const inner = await wrapTo(secret, dataKey, `vault-daily|${id}`);
  if (!chip) return { chip: null, inner };
  const once = crypto.createECDH(CURVE), eph = once.generateKeys(), shared = once.computeSecret(unb64(chip.pub)), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await outerKey(shared, eph, id), iv); shared.fill(0);
  const ct = Buffer.concat([c.update(JSON.stringify(inner)), c.final(), c.getAuthTag()]);
  return { chip: { blob: chip.blob, pub: chip.pub }, eph: b64(eph), iv: b64(iv), ct: b64(ct) };
}
/** what is inside the outer lock, or null. `shared` is what the chip made */
export async function openOuter(daily, shared, id) {
  if (!daily.chip) return daily.inner;
  try {
    const ct = unb64(daily.ct), d = crypto.createDecipheriv('aes-256-gcm', await outerKey(shared, unb64(daily.eph), id), unb64(daily.iv), { authTagLength: 16 });
    d.setAuthTag(ct.subarray(-16)); return JSON.parse(Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).toString('utf8'));
  } catch { return null; }
}
export const openInner = (inner, secret, id) => openWith(secret, inner, `vault-daily|${id}`);

/** one question to the chip: answered once, soon, and to this service's own one-time key, so the answer is of no use to a program that sees it go by */
export function question(daily, { kind, now, lasts = 120_000 }) {
  const once = crypto.createECDH(CURVE), id = crypto.randomBytes(16).toString('hex');
  return { until: now + lasts, once, ask: { id, kind, blob: daily.chip.blob, eph: daily.eph, to: b64(once.generateKeys()) } };
}
/** the chip's secret out of its answer, or null */
export async function answered(q, answer) {
  try {
    const eph = unb64(answer.eph), box = unb64(answer.box), key = Buffer.from(await hkdf(q.once.computeSecret(eph), eph, te('foldbase-vault/answer/1')));
    const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12), { authTagLength: 16 }); d.setAAD(te(q.ask.id)); d.setAuthTag(box.subarray(-16));
    return Buffer.concat([d.update(box.subarray(12, -16)), d.final()]);
  } catch { return null; }
}
/** is this a public key of the chip's kind? */
export function isChipKey(pub) { try { const e = crypto.createECDH(CURVE); e.generateKeys(); e.computeSecret(unb64(pub)); return true; } catch { return false; } }
