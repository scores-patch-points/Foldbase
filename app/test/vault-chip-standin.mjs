// A stand-in for the security chip (desktop/vault/enclave.swift), for tests: the same words in and out, with a key in plain software. It is not safe and is used by nothing else.
// STANDIN_LOG (a file) keeps each secret it makes, so a test can try to use one twice. STANDIN_SAY makes it refuse with that word.
import crypto from 'node:crypto';
import fs from 'node:fs';
const [what, log, say] = process.argv.slice(2), out = (o) => fs.writeSync(1, JSON.stringify(o));
if (say) { out({ error: say }); process.exit(1); }
const k = crypto.createECDH('prime256v1');
if (what === 'make') { const pub = k.generateKeys(); out({ blob: k.getPrivateKey('base64'), pub: pub.toString('base64') }); } else {
  const j = JSON.parse(fs.readFileSync(0, 'utf8')); k.setPrivateKey(j.blob, 'base64');
  const shared = k.computeSecret(Buffer.from(j.eph, 'base64')); fs.appendFileSync(log, `${shared.toString('hex')}\n`);
  const mine = crypto.createECDH('prime256v1'), pub = mine.generateKeys(), key = Buffer.from(crypto.hkdfSync('sha256', mine.computeSecret(Buffer.from(j.to, 'base64')), pub, 'foldbase-vault/answer/1', 32));
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(j.id));
  out({ eph: pub.toString('base64'), box: Buffer.concat([iv, c.update(shared), c.final(), c.getAuthTag()]).toString('base64') });
}
