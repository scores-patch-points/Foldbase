// Encrypted email: what is encrypted to someone's key opens only with their private key and passphrase; a password-encrypted message opens with the
// password; a signature is checked; nothing readable is left in the armored message. Uses the built bundle the app loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeKey, readPublic, encrypt, decrypt, isEncrypted } from '../vendor/editors/crypto.js';

test('encrypt to a key, read it back, refuse the wrong passphrase and the wrong person', async () => {
  const ada = await makeKey('Ada', 'ada@x.org', 'ada-pass'), grace = await makeKey('Grace', 'grace@x.org', 'grace-pass');
  const pub = await readPublic(ada.publicKey); assert.deepEqual(pub.emails, ['ada@x.org']); assert.equal(pub.fp, ada.fp);
  await assert.rejects(readPublic(ada.privateKey), /private key/);
  const sealed = await encrypt('meet at noon — café', { to: [ada.publicKey], signWith: grace.privateKey, passphrase: 'grace-pass' });
  assert.ok(isEncrypted(sealed)); assert.ok(!sealed.includes('noon'));
  const got = await decrypt(sealed, { privateKey: ada.privateKey, passphrase: 'ada-pass', senderKeys: [grace.publicKey] });
  assert.equal(got.text, 'meet at noon — café'); assert.equal(got.signatureOk, true);
  await assert.rejects(decrypt(sealed, { privateKey: ada.privateKey, passphrase: 'wrong' }));
  await assert.rejects(decrypt(sealed, { privateKey: grace.privateKey, passphrase: 'grace-pass' }), 'a different person cannot read it');
  const unsigned = await decrypt(await encrypt('hi', { to: [ada.publicKey] }), { privateKey: ada.privateKey, passphrase: 'ada-pass', senderKeys: [grace.publicKey] }); assert.equal(unsigned.signatureOk, false);
});

test('a message sealed with only a password opens with it, for someone who has no key', async () => {
  const sealed = await encrypt('the plan', { password: 'correct horse' });
  assert.equal((await decrypt(sealed, { password: 'correct horse' })).text, 'the plan'); await assert.rejects(decrypt(sealed, { password: 'wrong' }));
});

test('a file is encrypted to bytes that hold none of it, and opens again', async () => {
  const { encryptBytes, decryptBytes } = await import('../vendor/editors/crypto.js');
  const ada = await makeKey('Ada', 'ada@x.org', 'ada-pass'); const file = new TextEncoder().encode('the budget: 12345');
  const sealed = await encryptBytes(file, { to: [ada.publicKey] }); assert.ok(sealed instanceof Uint8Array); assert.ok(!Buffer.from(sealed).includes('budget'));
  assert.equal(new TextDecoder().decode(await decryptBytes(sealed, { privateKey: ada.privateKey, passphrase: 'ada-pass' })), 'the budget: 12345');
  assert.equal(new TextDecoder().decode(await decryptBytes(await encryptBytes(file, { password: 'pw one' }), { password: 'pw one' })), 'the budget: 12345');
});
