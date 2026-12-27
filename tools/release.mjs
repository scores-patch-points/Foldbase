// Signing a release (RELEASING.md). Run by a signer on their own machine; the private key never goes near the repository.
//   node tools/release.mjs keygen <private-key-file>
//   node tools/release.mjs sign <commit> --key <private-key-file> --notes "what changes, in plain words"
//   the same with --mac: the files of the Mac's vault and its app (desktop/vault/update.mjs), a list of its own
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { message, sha256hex } from '../app/release.mjs';

const git = (...a) => execFileSync('git', a, { maxBuffer: 1 << 28 });
const SKIP = ['app/test/', 'app/deploy/', 'app/mailbox/', 'app/reticulum/'];   // as app/versions.mjs
const publicOf = (key) => Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url').toString('base64');
const [cmd, arg, ...rest] = process.argv.slice(2), flag = (n) => rest[rest.indexOf(n) + 1];

if (cmd === 'keygen' && arg) {
  const { privateKey } = generateKeyPairSync('ed25519');
  fs.writeFileSync(arg, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  console.log(`public key: ${publicOf(privateKey)}`);
} else if (cmd === 'sign' && arg && rest.includes('--key')) {
  const commit = String(git('rev-parse', `${arg}^{commit}`)).trim(), files = {}, mac = rest.includes('--mac');
  for (const p of String(git('ls-tree', '-r', '--name-only', '-z', commit, 'app/', ...(mac ? ['desktop/', 'extension/'] : []))).split('\0').filter(Boolean)) {
    if (!(mac ? ['app/test/', 'app/e2e/'] : SKIP).some((s) => p.startsWith(s))) files[p] = await sha256hex(git('cat-file', 'blob', `${commit}:${p}`));
  }
  const out = path.join('releases', `${commit}${mac ? '.mac' : ''}.json`), at = String(git('show', '-s', '--format=%cI', commit)).trim();
  const had = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  const release = { v: 1, ...(mac ? { kind: 'mac' } : {}), commit, at, notes: had ? had.notes : flag('--notes'), files, signatures: had?.signatures || [] };
  if (!rest.includes('--notes') && !had) throw new Error('say what changes with --notes');
  if (had && JSON.stringify(had.files) !== JSON.stringify(files)) throw new Error(`${out} lists other files than that commit holds: do not sign it`);
  const g = sign(null, message(release), createPrivateKey(fs.readFileSync(flag('--key')))).toString('base64');
  if (!release.signatures.includes(g)) release.signatures.push(g);
  fs.mkdirSync('releases', { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(release, null, 1)}\n`);
  console.log(`${out}: ${release.signatures.length} signature(s)`);
} else if (cmd === 'sign-app' && arg && rest.includes('--key')) {
  // the one-file app (app/portable/build.mjs): signed by its own hash, so a person holding two files can tell which was approved
  const hash = await sha256hex(fs.readFileSync(arg)), out = path.join('releases', `app-${hash}.json`);
  const had = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  if (!rest.includes('--notes') && !had) throw new Error('say what changes with --notes');
  const release = had || { v: 1, commit: hash, at: new Date().toISOString(), notes: flag('--notes'), files: { 'foldbase.html': hash }, signatures: [] };
  const g = sign(null, message(release), createPrivateKey(fs.readFileSync(flag('--key')))).toString('base64');
  if (!release.signatures.includes(g)) release.signatures.push(g);
  fs.mkdirSync('releases', { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(release, null, 1)}\n`);
  console.log(`${out}: ${release.signatures.length} signature(s)`);
} else { console.log('usage: node tools/release.mjs keygen <file> | sign-app <html> --key <file> --notes "..." | sign <commit> --key <file> --notes "..."'); process.exit(2); }
