// kubo.mjs: IPFS inside the desktop app. Kubo (ipfs/kubo, MIT and Apache-2.0) is fetched once, at exactly the version and bytes named here, and run for this app alone: its own folder (one for each space: desktop/reach.cjs), its controls on
// this computer only, at a file in its own locked folder where no web page and no other login can reach (its debugging pages ask for no word: 31 Dec 2026), and behind a word only this run knows, no web gateway, ports picked free so that another IPFS program on this computer is left alone. 
// IT KNOWS ONLY WHO IT IS TOLD (ipfs-circle.mjs): no directory, no meeting points, no strangers' traffic, no word said on the Wi-Fi, and a connection from anyone not named is dropped as soon as they say who they are. Only the second
// one, for what the person makes public (public-ipfs.mjs, `open`), joins the public network, while something is published.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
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

const WEB = ['/ip4/0.0.0.0/udp/0/quic-v1/webtransport', '/ip4/0.0.0.0/udp/0/webrtc-direct'];   // ways in for web pages
/** the settings that make it this app's own. `sock`: where its controls are. `open`: what it holds is public (public-ipfs.mjs), so it is on the public network, and companies' directories may be told of it and asked.
 *  Otherwise `only`: the identities it may be connected to. `port`: the same one each time, since those who know it remember where it was; `control`: a port for its controls where there is no file for them */
export const settings = (word, { sock = '', open = false, only = [], port = 0, control = 0 } = {}) => [
  ['Addresses.API', sock ? `/unix/${sock.replace(/^\/+/, '')}` : `/ip4/127.0.0.1/tcp/${control}`],   // regex-ok: a file path
  ['Addresses.Gateway', []],
  ['Addresses.Swarm', [...['ip4/0.0.0.0', 'ip6/::'].flatMap((a) => [`/${a}/tcp/${port}`, `/${a}/udp/${port}/quic-v1`]), ...(open ? WEB : [])]],
  ['Routing.Type', open ? 'autoclient' : 'none'],
  ...(open ? [] : [['Bootstrap', []], ['AutoConf.Enabled', false], ['DNS.Resolvers', {}], ['Routing.DelegatedRouters', []], ['Ipns.DelegatedPublishers', []], ['Discovery.MDNS.Enabled', false], ['AutoNAT.ServiceMode', 'disabled'],
    ['Swarm.RelayClient.Enabled', false], ['Swarm.EnableHolePunching', false], ['Peering.Peers', []], ['Swarm.ConnMgr.Type', 'none'], ['Swarm.ResourceMgr.Enabled', true], ['Swarm.ResourceMgr.Allowlist', only.flatMap((p) => ['/ip4/0.0.0.0/ipcidr/0', '/ip6/::/ipcidr/0'].map((a) => `${a}/p2p/${p}`))]]),
  ['AutoTLS.Enabled', false],   // it would write this node's identity, for good, in the public record of certificates
  ['Swarm.ResourceMgr.MaxMemory', '1GB'],   // what strangers' connections may take: by itself it is half of this computer's. typed gap: hand-set
  ['Swarm.RelayService.Enabled', false],   // nobody's traffic passes through here but that of the people chosen (the owner, 31 Dec 2026; the day before it did)
  ['Experimental.Libp2pStreamMounting', true],   // a line between the person's own computers (ipfs-line.mjs)
  ['API.Authorizations', { foldbase: { AuthSecret: `bearer:${word}`, AllowedPaths: ['/api/v0'] } }],
];

/** written into its file and never given as words on a command line, which every login here can read */
export function configure(file, list) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [k, v] of list) { const way = k.split('.'), last = way.pop(); let at = c; for (const w of way) at = at[w] ??= {}; at[last] = v; }
  const next = `${file}.next`; fs.rmSync(next, { force: true }); fs.writeFileSync(next, JSON.stringify(c, null, 2), { mode: 0o600 }); fs.renameSync(next, file);
}
/** nobody is let in but those named in `Swarm.ResourceMgr.Allowlist`: everyone else has room for no connection, in or out */
const SHUT = { Conns: 'blockAll', ConnsInbound: 'blockAll', ConnsOutbound: 'blockAll' };
const shut = (repo, open) => { const f = path.join(repo, 'libp2p-resource-limit-overrides.json'); if (open) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, JSON.stringify({ System: SHUT, Transient: SHUT }), { mode: 0o600 }); };
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const isFree = (p) => new Promise((ok) => { const s = net.createServer(); s.once('error', () => ok(false)); s.listen(p, () => s.close(() => ok(true))); });
/** the two ports this folder's program has, kept; others when something else has taken them */
async function ports(dir) {
  const f = path.join(dir, 'ports'); let had = []; try { had = fs.readFileSync(f, 'utf8').split(' ').map(Number); } catch { /* the first time */ }
  const out = []; for (const i of [0, 1]) out.push(had[i] > 1023 && had[i] < 65536 && await isFree(had[i]) ? had[i] : await freePort());
  fs.writeFileSync(f, out.join(' '), { mode: 0o600 }); return out;
}
/** is `pid` the program we left running, and not another that has its number since */
const ours = (pid, bin) => run('ps', ['-p', String(pid), '-o', 'command=']).then((c) => c.trim().startsWith(`${bin} daemon`), () => false);
const SOCK_MOST = 100;   // a socket's path is at most 103 bytes on a Mac, 107 on Linux
const PASSED = ['HOME', 'PATH', 'TMPDIR', 'LANG', 'USER', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];   // of this program's settings, what that one needs: the rest may hold keys

/** start it -> { api, word, stop() }. `bin` as getKubo gives it. `api`: unix:<file>, or an address on this computer where the folder's name is too long for one. `only` and `open`: as in settings. `word`: one it had before, so that those who speak to it can go on. stop() waits until it has ended */
export async function startKubo(dir, bin, { waitMs = 90_000, log = () => {}, open = false, only = [], word = crypto.randomBytes(32).toString('hex') } = {}) {
  const at = path.join(path.resolve(dir), 'api.sock'), sock = Buffer.byteLength(at) <= SOCK_MOST ? at : '';
  const repo = path.join(dir, 'repo'), env = { ...Object.fromEntries(PASSED.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])), IPFS_PATH: repo, IPFS_TELEMETRY: 'off' }, apiFile = path.join(repo, 'api');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700);
  if (!fs.existsSync(path.join(repo, 'config'))) await run(bin, ['init', '--empty-repo'], { env });
  // one left running by a run of the app that ended badly holds the folder: it is asked to stop
  const left = path.join(dir, 'pid');
  try { const pid = Number(fs.readFileSync(left, 'utf8')); if (pid > 1 && await ours(pid, bin)) { process.kill(pid, 'SIGTERM'); await new Promise((r) => setTimeout(r, 3000)); } } catch { /* none running */ }
  fs.rmSync(apiFile, { force: true }); fs.rmSync(at, { force: true });
  const [port, control] = open ? [0, 0] : await ports(dir);
  configure(path.join(repo, 'config'), settings(word, { sock, open, only, port, control })); shut(repo, open);
  const child = spawn(bin, ['daemon', '--migrate=true', '--enable-namesys-pubsub'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '', gone = false, end = null; const ended = new Promise((r) => { end = r; }); child.stderr.on('data', (d) => { said = (said + d).slice(-500); }); child.on('exit', () => { gone = true; end(); }); child.on('error', (e) => { gone = true; said = e.message; end(); });
  if (child.pid) fs.writeFileSync(left, String(child.pid), { mode: 0o600 });
  const stop = () => { if (!gone) { child.kill('SIGTERM'); setTimeout(() => { if (!gone) child.kill('SIGKILL'); }, 15_000).unref(); } fs.rmSync(left, { force: true }); return ended; };
  for (const until = Date.now() + waitMs; Date.now() < until && !gone; await new Promise((r) => setTimeout(r, 250))) {
    let said1 = ''; try { said1 = fs.readFileSync(apiFile, 'utf8').trim(); } catch { continue; }
    if (sock) { if (fs.existsSync(sock)) return { api: `unix:${sock}`, word, stop }; continue; }
    const port = said1.split('/').pop(); if (/^\d+$/.test(port)) return { api: `http://127.0.0.1:${port}`, word, stop };   // regex-ok: a port number
  }
  stop(); log(said); throw new Error(`IPFS did not start: ${said.split('\n').filter(Boolean).pop() || 'no answer'}`);
}
