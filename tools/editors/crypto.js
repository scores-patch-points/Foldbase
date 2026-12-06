// Encrypted email with OpenPGP (openpgp.js, LGPL-3.0): the format every mail program that does encryption understands. Keys are made and used on this
// device. The private key only ever leaves it locked under the person's own passphrase.
import * as pgp from 'openpgp';

export async function makeKey(name, email, passphrase) {
  const { publicKey, privateKey } = await pgp.generateKey({ type: 'ecc', curve: 'curve25519Legacy', userIDs: [{ name, email }], passphrase, format: 'armored' });
  return { publicKey, privateKey, fp: (await pgp.readKey({ armoredKey: publicKey })).getFingerprint() };
}
/** a key someone gave us: { fp, emails } or throws */
export async function readPublic(armored) {
  const k = await pgp.readKey({ armoredKey: armored }); if (k.isPrivate()) throw new Error('that is a private key: only a public key is added here');
  await k.getPrimaryUser();   // throws when expired or revoked
  return { fp: k.getFingerprint(), emails: k.getUserIDs().map((u) => (/<([^>]+)>/.exec(u) || [, u])[1].toLowerCase()), armor: k.armor() };   // regex-ok: key user id
}
const unlock = async (armoredPrivate, passphrase) => pgp.decryptKey({ privateKey: await pgp.readPrivateKey({ armoredKey: armoredPrivate }), passphrase });
export async function encrypt(text, { to = [], password, signWith, passphrase }) {
  const message = await pgp.createMessage({ text });
  return pgp.encrypt({ message, encryptionKeys: await Promise.all(to.map((a) => pgp.readKey({ armoredKey: a }))), passwords: password ? [password] : undefined, signingKeys: signWith ? await unlock(signWith, passphrase) : undefined });
}
export const isEncrypted = (t) => /^\s*-----BEGIN PGP MESSAGE-----/.test(t);   // regex-ok: armor header
/** -> { text, signedBy: fingerprint | null, signatureOk } */
export async function decrypt(armored, { privateKey, passphrase, password, senderKeys = [] }) {
  const message = await pgp.readMessage({ armoredMessage: armored });
  const r = await pgp.decrypt({ message, decryptionKeys: privateKey ? await unlock(privateKey, passphrase) : undefined, passwords: password ? [password] : undefined, verificationKeys: await Promise.all(senderKeys.map((a) => pgp.readKey({ armoredKey: a }))) });
  let signedBy = null, ok = false; for (const s of r.signatures) { try { await s.verified; ok = true; signedBy = s.keyID.toHex(); } catch (e) { signedBy = null; } }
  return { text: r.data, signedBy, signatureOk: ok };
}

/** a file, encrypted the same way, as bytes ready to attach (.pgp) */
export async function encryptBytes(bytes, { to = [], password }) {
  const message = await pgp.createMessage({ binary: bytes });
  return pgp.encrypt({ message, encryptionKeys: await Promise.all(to.map((a) => pgp.readKey({ armoredKey: a }))), passwords: password ? [password] : undefined, format: 'binary' });
}
export async function decryptBytes(bytes, { privateKey, passphrase, password }) {
  const message = await pgp.readMessage({ binaryMessage: bytes });
  const r = await pgp.decrypt({ message, decryptionKeys: privateKey ? await unlock(privateKey, passphrase) : undefined, passwords: password ? [password] : undefined, format: 'binary' });
  return r.data;
}
