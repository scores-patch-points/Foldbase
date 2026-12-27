// cask.mjs: INS·Figure. One sealed thing under a passphrase, written as numbered records (a whole drive's worth: each record is sealed alone, so nothing is held in memory).
// PBKDF2-SHA512 and AES-256-GCM, as recovery.mjs; the 600,000 rounds are the same stated default, not measured. The strength is the passphrase's.
// A record is bound to this cask, its part and its number, so records cannot be swapped or moved. Knows nothing about files.
import { concat } from '../kdf.mjs';

export const ROUNDS = 600000;
const te = new TextEncoder();
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(2 * i, 2 * i + 2), 16));

async function cask(passphrase, seal) {
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-512', salt: unhex(seal.salt), iterations: seal.rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const aad = (part, n) => te.encode(`cask1|${seal.id}|${part}|${n}`);
  return {
    async lock(part, n, plain) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(part, n) }, key, plain)));
    },
    async open(part, n, box) {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: aad(part, n) }, key, box.subarray(12)));
    },
  };
}

/** a new cask: { seal (public, kept beside the records), lock, open } */
export async function makeCask(passphrase, rounds = ROUNDS) {
  const seal = { v: 1, kdf: 'PBKDF2-SHA512', rounds, salt: hex(crypto.getRandomValues(new Uint8Array(16))), id: hex(crypto.getRandomValues(new Uint8Array(16))) };
  const c = await cask(passphrase, seal);
  return { seal: { ...seal, check: hex(await c.lock('seal', 0, te.encode('cask-ok'))) }, ...c };
}

/** an existing cask; a wrong passphrase is refused here */
export async function openCask(passphrase, seal) {
  const c = await cask(passphrase, seal);
  try { await c.open('seal', 0, unhex(seal.check)); } catch { throw new Error('wrong passphrase'); }
  return { seal, ...c };
}
