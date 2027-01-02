// box-run.mjs: apps in containers, set up and run by Foldbase on a person's own computer. The page says only WHICH app of which store; everything else is read here, from the store's own files (box-plan.mjs).
//
// SETTING UP. On a Mac Foldbase brings its own Docker (TOOLS below, each checked against its sha256) into its own folder: no administrator, nothing put in the system, a virtual machine of its own, and a Docker the person has is neither used nor changed.
// Elsewhere the Docker that is there is used, and a missing one is said (typed gap: Windows and Linux without Docker).
// ITS FILES are sealed, and made as the app reads them (box-files.mjs). They open with the person's key: without it nothing here runs or is named. What ran when Foldbase stopped is started again once the key is there.
// SHUT IN. No Docker socket, no rights over the computer, one folder of its own. What Foldbase knows of the app (its plan, whether it may use the internet) is kept beside that folder, where neither the app nor its store's scripts (box-setup.mjs) can write. A link in the folder leads nowhere out of it: this computer's own folders are
// not in the mount, and here a link is never followed. Its private network has no way out, so it reaches nothing, until the person lets that app use the internet. In Foldbase's own machine that is the internet alone: this computer's own programs and the home network stay out of reach (fence).
// Typed gap: in a Docker that was here already (Linux, Windows) there is no such fence, and an app given the internet may reach them.
// ITS PAGE. A small relay container (DOOR) is on that network and on one port of this computer alone; the gate here stands before it: it lets in only a page that came with the key Foldbase gave it, and lets the app be shown in
// Foldbase's own window. Each app is at a name of its own (<app>.localhost), so it never shares cookies or storage with Foldbase or another app.
// Typed gaps: another program of the same person on this computer can reach DOOR's port directly; an app's memory is bounded by the virtual machine, not by app.
// From the person's other devices: box-host.mjs (here) and box-far.mjs (there), over a line only their own active devices can open.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import net from 'node:net'; import crypto from 'node:crypto'; import { spawn, execFile } from 'node:child_process'; import { Readable } from 'node:stream'; import { pipeline } from 'node:stream/promises';
import { makeJar } from './box-jar.mjs'; import { makeFiles } from './box-files.mjs';
import { umbrelPlan, umbrelVars, readAbout, ID, SAMPLE, SCRIPTS } from './box-plan.mjs'; import { setter, readEnv, SETTER } from './box-setup.mjs';

const MAC = process.platform === 'darwin', REPO = { umbrel: 'getumbrel/umbrel-apps' };
export const DOOR = 'alpine/socat@sha256:c20bdf9720e300a0bf4995b28f795e45ff76ad1ad154a659e8e5f4e8e91e9ef6';
/** what Foldbase brings to a Mac with no Docker: Docker's own command (Apache-2.0), and Colima (MIT) with Lima (Apache-2.0), which keep the small Linux machine containers need */
const GH = 'https://github.com/'; export const TOOLS = { arm64: [
  { name: 'colima', url: GH + 'abiosoft/colima/releases/download/v0.10.3/colima-Darwin-arm64', sha256: '980ad8bf61a4ca370243f4cb41401a61276dcd2c2502bee7b9b86f9250169f34' },
  { name: 'lima', url: GH + 'lima-vm/lima/releases/download/v2.3.2/lima-2.3.2-Darwin-arm64.tar.gz', sha256: '40fcf4757d218735382c25ac69b82eb6cff87e85f55eb476352372080d92cf51' },
  { name: 'docker', url: 'https://download.docker.com/mac/static/stable/aarch64/docker-29.10.2.tgz', sha256: 'd014808f55a299eb8f61c8c13c47fc673bf8092a92ff87c48b33dc975fe895f6' }], x64: [
  { name: 'colima', url: GH + 'abiosoft/colima/releases/download/v0.10.3/colima-Darwin-x86_64', sha256: '3082737fe8a98afda11cba7d9a20b6e56fe80c6153464beda04bec630758770b' },
  { name: 'lima', url: GH + 'lima-vm/lima/releases/download/v2.3.2/lima-2.3.2-Darwin-x86_64.tar.gz', sha256: 'ee8fdd7001c04ae27056b212cef451a5453fa9533858a2d74773dc8a179f9f6f' },
  { name: 'docker', url: 'https://download.docker.com/mac/static/stable/x86_64/docker-29.10.2.tgz', sha256: '9c6e016313cca6e838e902a8506e3da2aed0ebcbe0f1d40ca483e65e5523a14d' }] };
const PLACES = ['/usr/local/bin', '/usr/bin'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** the line of a failed command that says why: Docker ends with a pointer to its help */
export const whyOf = (t) => { const L = String(t).split('\n').map((l) => l.trim()).filter(Boolean); return (L.filter((l) => !l.startsWith("Run 'docker")).pop() || L.pop() || 'it failed').replace(/^docker: /, ''); };   // regex-ok: Docker's own first word

export function makeBox({ dir = path.join(os.homedir(), '.foldbase', 'apps'), get = fetch, bin = null, context = null } = {}) {
  const at = (...p) => path.join(dir, ...p), own = at('.tools'), jobs = new Map(), gates = new Map(), jars = new Map(), held = new Set(), ours = { COLIMA_HOME: path.join(own, 'colima'), LIMA_HOME: path.join(own, 'lima-home'), DOCKER_CONFIG: path.join(own, 'docker-home') }; const mine = MAC && !bin; let docker = bin ? { bin, context } : null, starting = null;
  const env = () => ({ ...process.env, ...(mine ? ours : {}), PATH: [path.join(own, 'bin'), ...(mine ? [] : PLACES), process.env.PATH || ''].join(':') });
  const sh = (cmd, args, { ms = 60_000, onLine, most = 16 << 20, killSignal = 'SIGTERM' } = {}) => new Promise((res, rej) => {
    if (!onLine) return execFile(cmd, args, { env: env(), timeout: ms, maxBuffer: most, killSignal }, (e, out, err) => (e ? rej(new Error(whyOf(err || e.message))) : res(most < 16 << 20 ? out : out.trim())));
    const p = spawn(cmd, args, { env: env(), stdio: ['ignore', 'pipe', 'pipe'] }); let last = '', rest = ''; const t = setTimeout(() => p.kill(), ms);
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { rest += d; const L = rest.split(/[\r\n]+/); rest = L.pop(); for (const l of L) if (l.trim()) { last = l.trim(); onLine(last); } });   // regex-ok: ends of lines
    p.on('error', (e) => { clearTimeout(t); rej(e); }); p.on('exit', (c) => { clearTimeout(t); c ? rej(new Error(last || 'it stopped (' + c + ')')) : res(''); });
  });
  const d = (args, o) => sh(docker.bin, [...(docker.host ? ['--host', docker.host] : docker.context ? ['--context', docker.context] : []), ...args], o);
  const which = (n) => env().PATH.split(':').filter(Boolean).map((x) => path.join(x, n)).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });

  /** a Docker that answers, or null */
  async function awake() {
    if (docker) { try { await d(['version', '--format', '{{.Server.Version}}'], { ms: 15_000 }); return docker; } catch { if (bin) return null; docker = null; } }
    if (mine) return fs.existsSync(oursBin('docker')) && await sh(oursBin('docker'), ['--host', oursSock(), 'version', '--format', 'x'], { ms: 15_000 }).then(() => true, () => false) ? (docker = { bin: oursBin('docker'), host: oursSock() }) : null;
    const b = which('docker'); if (!b) return null; let names = ['']; try { names = (await sh(b, ['context', 'ls', '--format', '{{.Name}}'])).split('\n').map((x) => x.trim()).filter(Boolean); } catch { /* the usual one */ }
    const ok = await Promise.all(names.map((c) => sh(b, [...(c ? ['--context', c] : []), 'version', '--format', '{{.Server.Version}}'], { ms: 15_000 }).then(() => c, () => null))), c = ok.find((x) => x !== null); return c === undefined ? null : (docker = { bin: b, context: c });
  }
  /** Docker, awake */
  const ready = (say) => (starting ||= (async () => {
    if (await awake()) return; if (mine) { if (!fs.existsSync(oursBin('colima'))) await bringTools(say); await wakeOurs(say); }
    else throw new Error(which('docker') ? 'Docker is here but not running. Start it, then try again.' : 'This computer has no Docker. Install it, then try again.');
    for (let i = 0; i < 120; i++) { if (await awake()) return; await sleep(1000); } throw new Error('Docker did not start.');
  })().catch((e) => { if (/^(Docker is here|This computer has|Docker did not)/.test(e.message)) throw e; /* regex-ok: our own words just above */ console.error('apps: ' + e.message); throw new Error('Docker could not start there.'); }).finally(() => { starting = null; }));
  /** its files, open here. Another Foldbase on this computer that has them keeps the app: nothing of it is touched from here */
  const opened = (id) => files.open(id).catch((e) => { if (/already in use/.test(e.message)) throw new Error('Another Foldbase on that computer is running it.'); throw e; });   // regex-ok: our own words, seal-drive.mjs
  /** Docker, and the app's files where it can read them. What a Foldbase that ended suddenly left running is taken away first: it holds files as they were then. They are opened before that, so that it is answered and can let go */
  async function hold(id, say) {
    await ready(say); await bring(DOOR, (_, p) => say('Downloading', p)); if (held.has(id)) return; await opened(id); await clear(id, true); await files.mount(id, DOOR); held.add(id);
  }
  const oursBin = (n) => path.join(own, 'bin', n), oursSock = () => 'unix://' + path.join(ours.COLIMA_HOME, 'default', 'docker.sock');
  async function wakeOurs(say) { say('Starting Docker'); for (const f of Object.values(ours)) fs.mkdirSync(f, { recursive: true, mode: 0o700 }); /* Colima passes over a home that is not there, and would write in the person's own */ await new Promise((res, rej) => { let last = ''; const p = spawn(oursBin('colima'), ['start', '--activate=false', '--ssh-config=false', '--memory', String(Math.min(8, Math.max(2, Math.floor(os.totalmem() / 2 ** 32))))], { env: { ...env(), ...ours }, stdio: ['ignore', 'pipe', 'pipe'] }); for (const s of [p.stdout, p.stderr]) s.on('data', (x) => { last = String(x).trim().split('\n').pop() || last; }); p.on('error', rej); p.on('exit', (c) => (c ? rej(new Error('Docker did not start: ' + last)) : res())); }); await fence(); }
  /** the networks that are not the internet, shut to every app. Said again at each start, since the machine forgets it; not said twice. It fails rather than leave them open */
  const HOME_NETS = ['10.0.0.0/8', '100.64.0.0/10', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16'];
  const fence = () => new Promise((res, rej) => execFile(oursBin('colima'), ['ssh', '--', 'sudo', 'sh', '-c', HOME_NETS.map((n) => `{ iptables -C DOCKER-USER -o eth0 -d ${n} -j DROP 2>/dev/null || iptables -I DOCKER-USER -o eth0 -d ${n} -j DROP; }`).join(' && ')], { env: { ...env(), ...ours }, timeout: 60_000 }, (e, _, err) => { if (!e) return res(); console.error('apps: ' + whyOf(err || e.message)); rej(new Error('The home network could not be shut to apps, so the internet stays off.')); }));
  /** brought into a folder beside, checked, and only then put in its place whole */
  async function bringTools(say) {
    const list = TOOLS[process.arch]; if (!list) throw new Error('This computer has no Docker. Install it, then try again.'); const to = own + '~', put = path.join(to, 'bin'); fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(put, { recursive: true, mode: 0o700 });
    for (const [i, t] of list.entries()) {
      say('Setting up Docker', i / list.length); const b = await ask(t.url); if (crypto.createHash('sha256').update(b).digest('hex') !== t.sha256) throw new Error('A download came changed. Nothing was set up.'); const f = path.join(to, t.name + '.part'); fs.writeFileSync(f, b);
      if (t.name === 'colima') { fs.renameSync(f, path.join(put, 'colima')); fs.chmodSync(path.join(put, 'colima'), 0o755); continue; } await sh('/usr/bin/tar', ['-xzf', f, '-C', t.name === 'docker' ? put : to, ...(t.name === 'docker' ? ['--strip-components', '1'] : [])]); fs.rmSync(f);
    }
    fs.rmSync(path.join(own, 'bin'), { recursive: true, force: true }); fs.mkdirSync(own, { recursive: true, mode: 0o700 }); for (const x of fs.readdirSync(to)) { fs.rmSync(path.join(own, x), { recursive: true, force: true }); fs.renameSync(path.join(to, x), path.join(own, x)); } fs.rmSync(to, { recursive: true, force: true });
  }

  // ---- the store's files, at one commit ----
  const ask = async (u, as) => { const r = await get(u, { headers: { 'user-agent': 'foldbase' } }); if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is busy. Try again later.' : 'The store did not answer (' + r.status + ').'); return as === 'json' ? r.json() : Buffer.from(await r.arrayBuffer()); };
  let tree = null;
  async function storeFiles(store, id) {
    if (!REPO[store]) throw new Error('not a store that can be run here'); if (!ID.test(id)) throw new Error('not an app'); const api = 'https://api.github.com/repos/' + REPO[store];
    if (!tree || Date.now() - tree.t > 3600_000) { const c = await ask(api + '/commits/HEAD', 'json'), t = await ask(api + '/git/trees/' + c.commit.tree.sha + '?recursive=1', 'json'); if (t.truncated) throw new Error('The store\u2019s list came cut short.'); tree = { t: Date.now(), commit: c.sha, list: t.tree }; }
    const L = tree.list.filter((x) => x.path.startsWith(id + '/')), files = L.filter((x) => x.type === 'blob' && !/(^|\/)\.gitkeep$/.test(x.path)).map((x) => ({ name: x.path.slice(id.length + 1), sha: x.sha, mode: x.mode === '100755' ? 0o755 : 0o644 })); if (!files.length) throw new Error('The store has no such app.');
    // .gitkeep only holds an empty folder's place in the store; the folder itself is made. A database will not begin in a folder with anything in it   regex-ok: a file's name
    const one = async (f) => { const b = await ask('https://raw.githubusercontent.com/' + REPO[store] + '/' + tree.commit + '/' + id + '/' + f.name.split('/').map(encodeURIComponent).join('/')); if (crypto.createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex') !== f.sha) throw new Error('A file of the store came changed.'); return b; };
    return { commit: tree.commit, files, folders: L.filter((x) => x.type === 'tree').map((x) => x.path.slice(id.length + 1)), one, beside: files.map((f) => f.name) };
  }
  const files = makeFiles({ dir, d: (a, o) => d(a, o) });
  const varsOf = (id) => { const s = (what) => files.secret(id, what); return { ...SAMPLE, APP_DATA_DIR: '/app', APP_SEED: s('seed'), APP_PASSWORD: s('password').slice(0, 24), DEVICE_DOMAIN_NAME: id + '.localhost', DEVICE_HOSTNAME: id }; };
  const LEADS = 'Something in its folder leads out of it.', read = (id, n) => JSON.parse(files.get(id, n));
  const set = setter((a, o) => d(a, o)), seedOf = (id) => files.secret(id, 'entropy');
  const hook = (id, plan, name) => (plan.hooks || []).includes(name) ? set({ id, mount: files.arg, vars: { ...plan.vars, ...varsOf(id) }, hook: name }) : null;

  /** first time: its files are put in its folder, and its store's scripts, if it has any, make the rest. Later: the same plan as then, so nothing changes under the person */
  async function planOf(store, id, say = () => {}) {
    if (files.has(id, 'plan')) return read(id, 'plan');
    const S = await storeFiles(store, id), text = async (n) => (await S.one(S.files.find((f) => f.name === n) || (() => { throw new Error('A file of the store is missing.'); })())).toString('utf8');
    const have = S.files.filter((f) => SCRIPTS.includes(f.name)), [c, a, ...T] = await Promise.all([text('docker-compose.yml'), text('umbrel-app.yml'), ...have.map((f) => text(f.name))]), scripts = Object.fromEntries(have.map((f, i) => [f.name, { text: T[i], sha: f.sha }]));
    const plans = (made) => ({ ...umbrelPlan(id, c, a, { beside: S.beside, scripts, made, vars: varsOf(id) }), commit: S.commit }); let plan = plans(null);
    await opened(id); await files.fill(id, [], S.folders.filter((x) => x.split('/')[0] === 'data'));
    for (const f of S.files.filter((x) => have.length || x.name.includes('/') || plan.services.some((s) => s.mounts.some((m) => m.from === x.name)))) if (!await files.kind(id, f.name)) await files.fill(id, [{ name: f.name, mode: f.mode, bytes: await S.one(f) }]);
    if (have.length) {   // as Umbrel does it: the names, the first files, and the names again, since some are read from those files
      await hold(id, say); await bring(SETTER, (_, p) => say('Downloading', p)); say('Setting up the app'); const vars = umbrelVars(readAbout(a), varsOf(id)), names = () => (scripts['exports.sh'] ? set({ id, mount: files.arg, vars, seed: seedOf(id) }) : {}), hooks = have.map((f) => f.name.split('/')[1]).filter(Boolean); let made = await names();
      for (const h of ['pre-install', 'pre-start']) if (hooks.includes(h)) { await hook(id, { hooks, vars: { ...made, ...vars } }, h); made = await names(); } plan = { ...plans(made), hooks, vars: { ...made, ...vars }, fresh: true };
    }
    files.put(id, 'plan', JSON.stringify(plan)); return plan;
  }

  // ---- running ----
  const box = (id, part) => 'foldbase-' + id + '--' + part, wire = (id) => 'foldbase-' + id, state = (n) => d(['inspect', '--format', '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}} {{.State.ExitCode}}', n]).then((s) => { const [st, h, c] = s.split(' '); return { st, h, code: Number(c || h) }; }, () => null);
  const netOn = (id) => files.has(id, 'internet');
  /** the names and values in the files its settings are also read from */
  async function envIn(id, f) { const k = await files.kind(id, f.from); if (!k && !f.need) return []; if (!k) throw new Error('Its settings file is missing.'); if (k !== 'f' || await files.size(id, f.from) > 65536) throw new Error('Its settings file cannot be read.'); const B = []; for await (const b of files.bytes(id, f.from)) B.push(b); return readEnv(Buffer.concat(B).toString('utf8')); }
  async function runArgs(plan, s) {
    const set = []; for (const f of s.envFiles || []) set.push(...await envIn(plan.id, f));
    const a = ['run', '--detach', '--name', box(plan.id, s.name), '--label', 'foldbase.app=' + plan.id, '--network', wire(plan.id), ...s.aliases.flatMap((x) => ['--network-alias', x]), '--restart', 'on-failure:12', '--security-opt', 'no-new-privileges', '--pull', 'never', '--log-opt', 'max-size=5m'];
    for (const e of [...set, ...s.env]) a.push('--env', e); for (const m of s.mounts) a.push('--mount', files.arg(plan.id, m.from, m.to, m.ro)); for (const t of s.tmpfs) a.push('--tmpfs', t); for (const c of s.drop) a.push('--cap-drop', c);
    if (s.user) a.push('--user', s.user); if (s.dir) a.push('--workdir', s.dir); if (s.hostname) a.push('--hostname', s.hostname); if (s.init) a.push('--init'); if (s.shm) a.push('--shm-size', s.shm); if (s.readOnly) a.push('--read-only'); if (s.signal) a.push('--stop-signal', s.signal); a.push('--stop-timeout', String(s.grace));
    const h = s.health; if (h && h.test[0] !== 'NONE') { a.push('--health-cmd', h.test[0] === 'CMD-SHELL' ? h.test[1] : (h.test[0] === 'CMD' ? h.test.slice(1) : h.test).map((w) => "'" + w.replaceAll("'", "'\\''") + "'").join(' ')); for (const [k, v] of [['interval', h.interval], ['timeout', h.timeout], ['start-period', h.start]]) if (v) a.push('--health-' + k, v + 's'); if (h.retries) a.push('--health-retries', String(h.retries)); }
    const entry = s.entry && s.entry.length ? s.entry : null; if (entry) a.push('--entrypoint', entry[0]); return [...a, s.image, ...(entry ? entry.slice(1) : []), ...(s.cmd || [])];
  }
  /** downloads go without the person's own Docker sign-ins: what the stores name is public, and a sign-in helper left behind by a Docker that was taken away would stop every download */
  async function bare() {
    const host = docker.host || await d(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}', ...(docker.context ? [docker.context] : [])]).catch(() => ''); if (!host.startsWith('unix://') && !host.startsWith('npipe://')) return null;   // another computer's Docker may need the keys its context holds
    const c = at('.docker'); fs.mkdirSync(c, { recursive: true, mode: 0o700 }); return ['--config', c, '--host', host];
  }
  async function bring(image, say) { try { await d(['image', 'inspect', image, '--format', 'x']); return; } catch { /* not here */ } const layers = new Map(), B = await bare(); await (B ? (a, o) => sh(docker.bin, [...B, ...a], o) : d)(['pull', image], { ms: 3600_000, onLine: (l) => { const [k, v = ''] = l.split(': '); if (/^[0-9a-f]{12}$/.test(k)) { layers.set(k, /^(Pull complete|Already exists)/.test(v)); say(null, [...layers.values()].filter(Boolean).length / layers.size); } } }); }   // regex-ok: docker's own progress lines
  async function up(store, id, say) {
    say('Reading the app'); const plan = await planOf(store, id, say); await hold(id, say); const images = [...new Set(plan.services.map((s) => s.image))]; for (const [i, im] of images.entries()) { say('Downloading', i / images.length); await bring(im, (_, p) => say('Downloading', (i + p) / images.length)); }
    if (plan.hooks) { const now = await Promise.all(plan.services.map((s) => state(box(id, s.name)))); if (plan.fresh) { delete plan.fresh; files.put(id, 'plan', JSON.stringify(plan)); } else if (plan.hooks.includes('pre-start') && !now.some((x) => x && x.st === 'running')) { await bring(SETTER, (_, p) => say('Downloading', p)); say('Setting up the app'); await hook(id, plan, 'pre-start'); } }
    say('Starting'); await d(['network', 'inspect', wire(id)]).catch(() => d(['network', 'create', '--internal', '--label', 'foldbase.app=' + id, wire(id)])); if (netOn(id)) await outNet(id);
    for (const s of plan.services) {
      for (const w of s.after) for (;;) { const x = await state(box(id, w.name)); if (!x) throw new Error('A part of it did not start.'); if (w.done) { if (x.st === 'exited') { if (x.code) throw new Error('A part of it stopped.'); break; } } else if (!w.healthy || x.h === 'healthy' || !x.h) break; else if (x.st === 'exited' || x.h === 'unhealthy') throw new Error('A part of it did not start.'); await sleep(1000); }
      const n = box(id, s.name), was = await state(n); if (was && was.st === 'running') continue; if (was) await d(['rm', '--force', n]);
      for (const m of s.mounts) { const k = await files.kind(id, m.from); if (k === 'l') throw new Error(LEADS); if (!k) await files.fill(id, [], [m.from]); }
      await d(await runArgs(plan, s), { ms: 120_000 }); if (netOn(id)) await d(['network', 'connect', wire(id) + '-out', n]).catch(() => {});
    }
    const dn = box(id, 'foldbase-door'), ds = await state(dn); if (!ds || ds.st !== 'running') { if (ds) await d(['rm', '--force', dn]); await d(['create', '--name', dn, '--label', 'foldbase.app=' + id, '--publish', '127.0.0.1::8080', '--restart', 'on-failure:5', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only', '--pull', 'never', DOOR, 'tcp-listen:8080,fork,reuseaddr', 'tcp:' + plan.door.host + ':' + plan.door.port]); await d(['network', 'connect', wire(id), dn]); await d(['start', dn]); }
    const port = Number((await d(['port', dn, '8080/tcp'])).split('\n')[0].split(':').pop()); const g = await gate(plan, port); files.put(id, 'ran', ''); files.put(id, 'on', '');
    for (let i = 0; ; i++) { if (await answers(port)) break; const all = await Promise.all(plan.services.map((s) => state(box(id, s.name)))); if (all.some((x, k) => !x || (x.st === 'exited' && !plan.services.some((o) => o.after.some((w) => w.done && w.name === plan.services[k].name))))) throw new Error('It started and then stopped.'); if (i > 300) throw new Error('It did not answer.'); await sleep(1000); }
    if ((plan.hooks || []).includes('post-install') && !files.has(id, 'installed')) { await hook(id, plan, 'post-install'); files.put(id, 'installed', ''); }
    return { url: g.url, path: plan.path, name: plan.name, login: plan.login.user || plan.login.password || plan.login.made ? { user: plan.login.user, password: plan.login.made ? varsOf(id).APP_PASSWORD : plan.login.password } : null };
  }
  const outNet = async (id) => { if (docker.host === oursSock()) await fence(); const n = wire(id) + '-out'; await d(['network', 'inspect', n]).catch(() => d(['network', 'create', '--label', 'foldbase.app=' + id, n])); return n; };
  const answers = (port) => new Promise((res) => { const r = http.get({ host: '127.0.0.1', port, path: '/', timeout: 5000 }, (m) => { m.resume(); res(true); }); r.on('error', () => res(false)); r.on('timeout', () => { r.destroy(); res(false); }); });

  // ---- the gate before an app's page ----
  const KEY = 'foldbase_door';
  async function gate(plan, port) {
    const had = gates.get(plan.id); if (had) { had.port = port; return had; } const key = crypto.randomBytes(24).toString('base64url'), g = { port, server: null, url: '' }, host = plan.id + '.localhost';
    const may = (req) => { const name = String(req.headers.host || '').split(':')[0]; return name === host && String(req.headers.cookie || '').split(/; */).some((c) => c === KEY + '=' + key); };   // regex-ok: a cookie header
    const pass = (req) => { const h = { ...req.headers }; const J = api.jar(plan.id), mine = String(h.cookie || '').split(/; */).filter((x) => x && !x.startsWith(KEY + '=') && !J.old(x.split('=')[0], x.slice(x.indexOf('=') + 1))), kept = J.for(req.url).split('; ').filter(Boolean), names = new Set(mine.map((x) => x.split('=')[0])), hid = new Set(J.hidden(req.url)), c = [...mine.filter((x) => !hid.has(x.split('=')[0])), ...kept.filter((x) => hid.has(x.split('=')[0]) || !names.has(x.split('=')[0]))].join('; '); for (const x of mine) J.said(x); if (c) h.cookie = c; else delete h.cookie; return h; };   // regex-ok: a cookie header
    g.server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x'); if (u.pathname === '/__foldbase' && u.searchParams.get('k') === key) { res.writeHead(302, { 'set-cookie': KEY + '=' + key + '; Path=/; HttpOnly; Secure; SameSite=None; Partitioned', location: plan.path, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return res.end(); }
      if (!may(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Open this app from Foldbase.'); }
      const r = http.request({ host: '127.0.0.1', port: g.port, method: req.method, path: req.url, headers: pass(req) }, (m) => { const h = { ...m.headers }; delete h['x-frame-options']; if (h['content-security-policy']) h['content-security-policy'] = [].concat(h['content-security-policy']).map((x) => x.split(';').filter((y) => !y.trim().toLowerCase().startsWith('frame-ancestors')).join(';'));
        for (const c of h['set-cookie'] || []) api.jar(plan.id).took(c, req.url); if (h['set-cookie']) h['set-cookie'] = h['set-cookie'].map((c) => c.split(';').filter((x, i) => !i || !['samesite', 'secure', 'partitioned', 'domain'].includes(x.trim().split('=')[0].toLowerCase())).join(';') + '; Secure; SameSite=None; Partitioned'); res.writeHead(m.statusCode, h); m.pipe(res); });   // shown inside Foldbase's page, the app is another site to the browser, and its sign-in would be dropped
      r.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); res.on('close', () => r.destroy()); req.pipe(r);
    });
    g.server.on('upgrade', (req, sock, head) => { if (!may(req)) return sock.destroy(); const s = net.connect(g.port, '127.0.0.1', () => { s.write(req.method + ' ' + req.url + ' HTTP/1.1\r\n' + Object.entries(pass(req)).map(([k, v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n'); if (head.length) s.write(head); s.pipe(sock).pipe(s); }); s.on('error', () => sock.destroy()); sock.on('error', () => s.destroy()); });
    const listen = (p) => new Promise((res, rej) => { g.server.once('error', rej); g.server.listen(p, '127.0.0.1', () => { g.server.off('error', rej); res(); }); }); await listen(plan.port || 0).catch(() => listen(0));
    g.url = 'http://' + host + ':' + g.server.address().port + '/__foldbase?k=' + key; gates.set(plan.id, g); return g;
  }
  const shut = (id) => { const g = gates.get(id); if (g) { gates.delete(id); g.server.close(); g.server.closeAllConnections(); } };
  const boxesOf = async (id) => (await d(['ps', '--all', '--quiet', '--filter', 'label=foldbase.app=' + id])).split('\n').filter(Boolean);

  const known = (mark) => { try { return fs.readdirSync(dir).filter((x) => ID.test(x) && files.has(x, 'plan') && files.has(x, mark)); } catch { return []; } };
  /** its containers and networks, gone. What an image keeps outside the app's folder goes too: it is not sealed */
  async function clear(id, left = false) {   // `left`: by a Foldbase that ended suddenly. A program that was writing then cannot end until its files answer again, and Linux asks again ever more seldom, at most five minutes apart
    let L = await boxesOf(id); if (L.length && !left) await d(['stop', ...L], { ms: 180_000 }).catch(() => {});
    for (const end = Date.now() + 360_000; L.length; L = await boxesOf(id)) { try { await d(['rm', '--force', '--volumes', ...L]); break; } catch (e) { if (Date.now() > end) throw e; await sleep(2000); } }
    for (const n of [wire(id), wire(id) + '-out']) await d(['network', 'rm', n]).catch(() => {}); }
  async function down(id) { if (!files.opened().includes(id)) { if (!files.has(id, 'plan')) return; await opened(id); } shut(id); if (await awake()) { await clear(id); await files.unmount(id); } held.delete(id); await files.close(id); }

  const api = {
    files,
    /** the person's keys, from their own page or node: one opens the apps here. What was on is started again */
    unlock(keys) {
      let why = new Error('not a key'), first = false, ok = false; for (const k of [].concat(keys)) { try { first = files.unlock(k); ok = true; break; } catch (e) { why = e; } } if (!ok) throw why;
      if (first) { const L = known('on'), next = async () => { for (let id; (id = L.shift());) { try { const j = this.run(read(id, 'plan').store, id); await j.end; if (j.error) throw new Error(j.error); } catch (e) { console.error('apps: ' + id + ': ' + e.message); } } }; for (let i = 0; i < 3; i++) next(); } return true;   // three at a time: a slow one does not hold up the rest, and the computer is not swamped (typed gap: hand-set)
    },
    /** Foldbase stops: so do the apps, each told to, and their files are closed. They are still to be on */
    async rest() { jobs.forEach((j) => { j.off = true; }); await Promise.all([...held].map((id) => down(id).catch((e) => console.error('apps: ' + id + ': ' + e.message)))); await files.closeAll(); },
    /** what runs and what is being set up. Docker is not woken to answer this */
    async list() { if (files.locked) return []; const have = known('ran'), run = new Set(); if (have.length && await awake()) for (const l of (await d(['ps', '--filter', 'label=foldbase.app', '--format', '{{.Label "foldbase.app"}}'])).split('\n')) if (l) run.add(l);
      return have.map((id) => { const p = read(id, 'plan'); return { id, store: p.store, name: p.name, version: p.version, running: run.has(id) && held.has(id), internet: netOn(id) }; }); },
    /** begun here and looked at again with job(): setting up takes longer than a request should */
    run(store, id) { if (files.locked) throw new Error('Open Foldbase on that computer first.'); const had = jobs.get(id); if (had && !had.done) return had; const j = { id, say: 'Starting', part: null, done: false, error: '', out: null }; jobs.set(id, j); j.end = up(store, id, (t, p = null) => { if (t) j.say = t; j.part = p; }).then((o) => { j.out = o; }, (e) => { j.error = e.message; }).finally(async () => { if (j.off) await down(id).catch(() => {}); j.done = true; }); return j; },
    job: (id) => jobs.get(id) || null,
    async stop(id) { if (!ID.test(id)) throw new Error('not an app'); const j = jobs.get(id); if (j) j.off = true; jobs.delete(id); await down(id); files.drop(id, 'on'); },
    /** may this app use the internet. What it reaches then is not seen here (typed gap) */
    async internet(id, on) { if (!ID.test(id) || files.locked || !files.has(id, 'plan')) throw new Error('not an app'); const up = await awake(); if (on && up) await outNet(id); if (on) files.put(id, 'internet', ''); else files.drop(id, 'internet'); if (!up) return; const p = read(id, 'plan'); for (const s of p.services) await d(['network', on ? 'connect' : 'disconnect', wire(id) + '-out', box(id, s.name)]).catch(() => {}); },
    /** what this device says to this person's others. How free it is: processors nobody is using (Windows does not say: then all of them) */
    async facts() { return { locked: files.locked, has: fs.existsSync(at('.whose')), can: await this.can(), ready: !!(await awake().catch(() => false)), room: Math.round((os.cpus().length - os.loadavg()[0]) * 10) / 10, apps: await this.list() }; },
    /** could an app be run here: Docker is here, or Foldbase can bring it */
    async can() { return mine || !!(await awake().catch(() => false)); },
    portOf: (id) => gates.get(id)?.port || 0, jar: (id) => { if (!ID.test(id)) throw new Error('not an app'); let j = jars.get(id); if (!j) jars.set(id, j = makeJar({ get: () => files.get(id, 'cookies'), put: (t) => files.put(id, 'cookies', t) })); return j; },
    ready, awake, close() { for (const id of [...gates.keys()]) shut(id); }, _plan: planOf, _args: runArgs,
  };
  return api;
}
/** /box/*: behind the same key as the other bridges (serve.mjs) */
export async function boxRoute(req, res, u, one, say) {
  const p = u.pathname.slice(5), id = u.searchParams.get('id') || '', store = u.searchParams.get('store') || 'umbrel', job = (j) => say(res, 200, j ? { say: j.say, part: j.part, done: j.done, error: j.error, ...(j.out || {}) } : { done: true, error: 'nothing is being set up' });
  try {
    if (req.method === 'GET' && p === 'facts') { say(res, 200, await one.facts()); return true; } if (req.method === 'GET' && p === 'list') { say(res, 200, { apps: await one.list() }); return true; } if (req.method === 'GET' && p === 'job') { job(one.job(id)); return true; } 
    if (req.method === 'GET' && p === 'files') { say(res, 200, { files: await one.files.list(id, u.searchParams.get('path') || '') }); return true; }
    if (req.method === 'GET' && p === 'file') {
      const at = u.searchParams.get('path') || '', size = await one.files.size(id, at); if (size < 0) throw new Error('There is no such file.');
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(at.split('/').pop()).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)) });   // regex-ok: a header's own escapes
      await pipeline(Readable.from(one.files.bytes(id, at)), res).catch(() => res.destroy()); return true;
    }
    if (req.method !== 'POST') return false;
    if (p === 'key') { const B = []; let n = 0; for await (const b of req) { if ((n += b.length) > 16384) throw new Error('too long'); B.push(b); } one.unlock(JSON.parse(Buffer.concat(B).toString('utf8')).keys); say(res, 200, { ok: true }); return true; }
    if (p === 'run') { job(one.run(store, id)); return true; } if (p === 'stop') { await one.stop(id); say(res, 200, { ok: true }); return true; } if (p === 'internet') { await one.internet(id, u.searchParams.get('on') === '1'); say(res, 200, { ok: true }); return true; }
  } catch (e) { say(res, 400, { error: e.message }); return true; } return false;
}
