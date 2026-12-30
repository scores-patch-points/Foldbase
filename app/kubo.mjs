// kubo.mjs: IPFS inside the desktop app. Kubo (ipfs/kubo, MIT and Apache-2.0) is fetched once, at exactly the version and bytes named here, and run for this app alone: its own folder, its controls on
// this computer only and behind a word only this run knows, no web gateway, ports picked free so that another IPFS program on this computer is left alone. It joins the public IPFS network while it runs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';

/** pinned: sha512 of each archive as the release page of v0.43.2 gave them on 2026-12-30 */
export const KUBO = { version: 'v0.43.2', files: {
  'darwin-arm64': { name: 'darwin-arm64', sha512: 'ff132000696e70395c5075ab5d6ffbbbde34fe9f9f19f2b57b6f0d571fa7535bbc001c6ec5d541bfa2a8a8c02c646d8bc0e8ab39eb84aaff134dda3e338f7d7f' },
  'darwin-x64': { name: 'darwin-amd64', sha512: 'e9ebba690262a242fde4c9fd11dae3231120822633f3cf3d28f58ffa102ba9e048ff7c2503132be8a30b5d0481683ace24790c9cd80dd367b9d8439e149bd276' },
  'linux-x64': { name: 'linux-amd64', sha512: 'ff9c6ad1220d1eab0eb77b891c02ef986199a730f4ee0b801fc71713c47a799fa98f25d591f628d79427abc26cf7391d78e38ac5424df031b58833436c7eae94' },
  'linux-arm64': { name: 'linux-arm64', sha512: '786fb5d0b81f1cefa5c29bd20d773b1b0352aa35d33c98dc24daac956246c14398b97be3f3510c0578e5d14334a4f9e39f6ecee8b778db072bca98ea7cc938fd' },
} };
const run = (bin, args, opts = {}) => new Promise((ok, no) => execFile(bin, args, { timeout: 120_000, ...opts }, (e, out, err) => (e ? no(new Error(String(err || e.message).trim().slice(0, 200))) : ok(out))));
const hash = (b) => crypto.createHash('sha512').update(b).digest('hex');

/** the pinned program, from this folder or fetched into it once. What is not exactly the pinned archive is never unpacked */
export async function getKubo(dir, { fetcher = fetch, at = `${process.platform}-${process.arch}`, pinned = KUBO } = {}) {
  const f = pinned.files[at]; if (!f) throw new Error(`no IPFS program is known for this computer (${at})`);
  const home = path.join(dir, `kubo-${pinned.version}`), bin = path.join(home, 'ipfs'), sum = `${bin}.sha512`;
  try { if (fs.readFileSync(sum, 'utf8') === hash(fs.readFileSync(bin))) return bin; } catch { /* not here yet */ }
  const r = await fetcher(`https://github.com/ipfs/kubo/releases/download/${pinned.version}/kubo_${pinned.version}_${f.name}.tar.gz`, { signal: AbortSignal.timeout(600_000) }); if (!r.ok) throw new Error(`IPFS could not be fetched (${r.status})`);
  const bytes = Buffer.from(await r.arrayBuffer()); if (hash(bytes) !== f.sha512) throw new Error('the IPFS program that arrived is not the one expected: it was not kept');
  fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const tgz = path.join(home, 'get.tgz'); fs.writeFileSync(tgz, bytes);
  await run('tar', ['-xzf', tgz, '-C', home, '--strip-components=1', 'kubo/ipfs']); fs.rmSync(tgz);
  fs.chmodSync(bin, 0o700); fs.writeFileSync(sum, hash(fs.readFileSync(bin)), { mode: 0o600 }); return bin;
}

/** the settings that make it this app's own */
export const settings = (word) => [
  ['Addresses.API', '/ip4/127.0.0.1/tcp/0'],
  ['Addresses.Gateway', []],
  ['Addresses.Swarm', ['/ip4/0.0.0.0/tcp/0', '/ip6/::/tcp/0', '/ip4/0.0.0.0/udp/0/quic-v1', '/ip6/::/udp/0/quic-v1', '/ip4/0.0.0.0/udp/0/quic-v1/webtransport', '/ip4/0.0.0.0/udp/0/webrtc-direct']],
  ['Routing.Type', 'autoclient'],   // looks things up and says what it holds; keeps no directory for strangers
  ['Swarm.RelayService.Enabled', true],   // offers a way through to any node that asks, within libp2p's small limits (the owner, 30 Dec 2026)
  ['Experimental.Libp2pStreamMounting', true],   // a line between the person's own computers (ipfs-line.mjs)
  ['API.Authorizations', { foldbase: { AuthSecret: `bearer:${word}`, AllowedPaths: ['/api/v0'] } }],
];

/** start it -> { api, word, stop() }. `bin` as getKubo gives it */
export async function startKubo(dir, bin, { waitMs = 90_000, log = () => {} } = {}) {
  const repo = path.join(dir, 'repo'), env = { ...process.env, IPFS_PATH: repo, IPFS_TELEMETRY: 'off' }, apiFile = path.join(repo, 'api'), word = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(path.join(repo, 'config'))) await run(bin, ['init', '--empty-repo'], { env });
  // one left running by a run of the app that ended badly holds the folder: it is asked to stop
  const left = path.join(dir, 'pid');
  try { const pid = Number(fs.readFileSync(left, 'utf8')); if (fs.existsSync(apiFile) && pid > 1) { process.kill(pid, 'SIGTERM'); await new Promise((r) => setTimeout(r, 3000)); } } catch { /* none running */ }
  fs.rmSync(apiFile, { force: true });
  for (const [k, v] of settings(word)) await run(bin, ['config', '--json', k, JSON.stringify(v)], { env });
  const child = spawn(bin, ['daemon', '--migrate=true', '--enable-namesys-pubsub'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '', gone = false; child.stderr.on('data', (d) => { said = (said + d).slice(-500); }); child.on('exit', () => { gone = true; }); child.on('error', (e) => { gone = true; said = e.message; });
  if (child.pid) fs.writeFileSync(left, String(child.pid), { mode: 0o600 });
  const stop = () => { if (!gone) child.kill('SIGTERM'); fs.rmSync(left, { force: true }); };
  for (const end = Date.now() + waitMs; Date.now() < end && !gone; await new Promise((r) => setTimeout(r, 250))) {
    let at = ''; try { at = fs.readFileSync(apiFile, 'utf8').trim(); } catch { continue; }
    const port = at.split('/').pop(); if (/^\d+$/.test(port)) return { api: `http://127.0.0.1:${port}`, word, stop };   // regex-ok: a port number
  }
  stop(); log(said); throw new Error(`IPFS did not start: ${said.split('\n').filter(Boolean).pop() || 'no answer'}`);
}
