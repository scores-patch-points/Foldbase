// vault-desktop.mjs: a made-up Foldbase moved into a made-up vault by the real desktop app, then the whole of the old profile searched for what was in it.
//
//   ELECTRON=<path to Electron> node app/e2e/vault-desktop.mjs
//
// The vault's service runs as this login, so this does NOT show that another login keeps the pieces from it (desktop/vault/owner-test.sh). No Touch ID, no keychain, nothing leaves the computer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startVault } from '../../desktop/vault/service.mjs';
import { connect, setUp } from '../../desktop/vault/client.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), ELECTRON = process.env.ELECTRON || [path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')].find((p) => fs.existsSync(p));
if (!ELECTRON || process.platform !== 'darwin') { console.log('skipped: needs a Mac and Electron (set ELECTRON)'); process.exit(0); }
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbe-'))), dir = (n, mode = 0o700) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true, mode }); return d; }, data = dir('person'), uid = process.getuid();
const port = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const names = ['entry', 'locked', 'setting', 'media', 'key', 'text', 'read', 'login', 'cookie', 'later', 'theme', 'media2', 'login2', 'memory', 'password', 'friend', 'friend2', 'fbpass'], MARKS = Object.fromEntries(names.map((n, i) => [n, `madeup${n}${7300 + i}marker`])), WORDS = 'made-up words for a test';
const config = { v: 1, person: uid, vault: uid, ai: null, edit: null, data: dir('vault/data'), socket: path.join(dir('vault/run', 0o755), 'v.sock'), enclave: null }, file = path.join(root, 'vault', 'config.json');
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };

async function stage(STAGE) {
  const c = spawn(ELECTRON, [path.join(here, 'vault-desktop-app.cjs')], { env: { PATH: process.env.PATH, TMPDIR: dir('person/tmp'), HOME: data, E2E_DATA: data, STAGE, WAIT: process.env.WAIT || "", MARKS: JSON.stringify(MARKS), WORDS, VAULT_CONFIG: file, VAULT_PIECES: path.join(config.data, 'pieces'), FOLDBASE_PORT: String(port), EODB_BRIDGE_TOKEN: 'made-up' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; const take = (d) => { out += d; }; c.stdout.on('data', take); c.stderr.on('data', take); const t = setTimeout(() => c.kill('SIGKILL'), 3_000_000), [code, sig] = await new Promise((r) => c.on('exit', (...a) => r(a))); clearTimeout(t);
  const lines = out.split('\n').filter((l) => /^(PASS|FAIL|SAID)/.test(l)); lines.forEach((l) => console.log(`  ${STAGE}: ${l}`)); const bad = lines.filter((l) => l.startsWith('FAIL')).length; failed += bad;
  if (bad) console.log(out.slice(-1500));
  if (STAGE.startsWith('cut') ? sig !== 'SIGKILL' || !out.includes('KILL') : code !== 0 && !bad) { failed++; console.log(`FAIL ${STAGE} did not finish (${code} ${sig}):\n${out.slice(-1800)}`); }
}
const has = (b, t) => { const w = Buffer.from(t, 'utf16le'); return b.includes(t) || b.includes(w) || b.includes(Buffer.from(w).swap16()); };
/** every file under the person's folder, read whole, for each marker, as bytes and as Chromium keeps text (two bytes a letter) */
function scan() { const found = {}; for (const f of fs.readdirSync(data, { recursive: true })) { const p = path.join(data, f); let b; try { if (!fs.lstatSync(p).isFile()) continue; b = fs.readFileSync(p); } catch { continue; } for (const n of names) if (has(b, MARKS[n]) || f.includes(MARKS[n])) (found[n] ||= []).push(f); if (has(b, 'eodb-log-Kiln') || f.includes('eodb-log-Kiln')) (found['a space’s store'] ||= []).push(f); } return found; }

const only = process.env.STAGES?.split(',');   // for finding out what went wrong: STAGES=old,plain
let v = null; try {
  if (only) { for (const s of only) await stage(s); throw new Error('only these'); }
  await stage('old'); const before = scan(); console.log('  in the old profile, in the clear:', Object.keys(before).join(', '));
  ok('the search finds things where they are (else finding nothing would mean nothing)', ['setting', 'media', 'text', 'read', 'cookie', 'a space’s store'].every((n) => before[n]), Object.keys(before).join());
  fs.writeFileSync(file, JSON.stringify(config), { mode: 0o644 }); v = await startVault({ config, stretch: { N: 1024, r: 8, p: 1 }, screen: async () => true });
  { const c = await connect(config); await setUp(c, config, { passphrase: WORDS, show: async (k) => k }); c.close(); await new Promise((r) => setTimeout(r, 300)); }
  await stage('cut'); ok('killed part way: the vault does not count as the Foldbase', JSON.parse(fs.readFileSync(path.join(config.data, 'lock.json'))).home !== true); ok('and the old copy is whole', ['setting', 'media', 'text', 'cookie'].every((n) => scan()[n]));
  await stage('cutlate'); ok('killed when all was copied, before the switch: the old copy is still the Foldbase', JSON.parse(fs.readFileSync(path.join(config.data, 'lock.json'))).home !== true && ['setting', 'media', 'text', 'cookie'].every((n) => scan()[n]));
  await stage('move'); ok('moved: the vault is the Foldbase', JSON.parse(fs.readFileSync(path.join(config.data, 'lock.json'))).home === true); ok('the old copy is still there', ['setting', 'media', 'text', 'cookie'].every((n) => scan()[n]));
  await stage('use'); ok('what was written since is not in the old profile', !['later', 'theme', 'media2', 'login2', 'memory', 'friend2'].some((n) => scan()[n])); await stage('cutremove'); await stage('remove'); const after = scan(); ok('the whole old profile was searched: nothing of it is left, and nothing written since', !Object.keys(after).length, JSON.stringify(after));
  await stage('again'); const last = scan(); ok('nor after another run', !Object.keys(last).length, JSON.stringify(last)); console.log('  what is in the profile now:', fs.readdirSync(path.join(data, 'foldbase-desktop')).join(', '));
  const inVault = fs.readdirSync(config.data, { recursive: true }).filter((f) => fs.statSync(path.join(config.data, f)).isFile()); ok('the vault’s own files show no marker', !inVault.some((f) => { const b = fs.readFileSync(path.join(config.data, f)); return names.some((n) => b.includes(MARKS[n])); }));
} catch (e) { failed++; console.log('FAIL', e.stack); } finally { if (v) await v.stop(); if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
