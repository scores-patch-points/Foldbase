// desk-apps.mjs: desktop apps, run on one of a person's own computers and used from any of their devices.
//
// WHERE IT RUNS is picked, not asked: this device if it can, else the person's own computer that can and is quickest to answer. A phone or a browser tab cannot run one, only show it.
// HOW IT IS SHUT IN: a container with no network at all, no rights over the computer, a limit on memory and processors, and one folder of its own. No port is opened: its window comes out through
// `docker exec` to the program that started it, and from there over the sealed line between the person's devices (home-line.mjs).
// Typed gaps: the figures in ROOM are set by hand; sound does not travel yet; an app that needs the internet cannot run until Heimdall has a way out to give it.
import { spawn, execFile } from 'node:child_process';
import { Duplex } from 'node:stream';

/** each app is pinned by what its image is, not by a name that can change: no `digest`, no run */
export const DESK_APPS = [{ id: 'audacity', name: 'Audacity', line: 'Record and edit sound', image: 'jlesage/audacity', digest: null, port: 5800, home: '/config', files: '/storage', needsMb: 900 }];
export const ROOM = { cpus: 2, pids: 400 };

/** can this device run it: what it said of itself (resources.mjs), never a guess. `docker` is only ever said by a node that asked its own Docker */
export const canRun = (d, app) => !!(d && d.own && d.docker === true && d.freeMb >= app.needsMb && (app.arch ? app.arch.includes(d.arch) : true));
/** devices: [{ id, own, here, online, docker, freeMb, arch, ms }] -> the one to run on, or { why } when none can */
export function pick(devices, app) {
  const can = devices.filter((d) => canRun(d, app)), up = can.filter((d) => d.here || d.online); if (up.length) return up.sort((a, b) => (b.here ? 1 : 0) - (a.here ? 1 : 0) || (a.ms ?? Infinity) - (b.ms ?? Infinity))[0];
  if (can.length) return { why: 'asleep', device: can[0].id }; const own = devices.filter((d) => d.own && d.docker === true); return { why: own.length ? 'full' : 'none' };
}
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/, DIGEST = /^sha256:[0-9a-f]{64}$/;   // regex-ok: a name and a digest, formats
export const nameOf = (app) => { if (!NAME.test(app.id)) throw new Error('not an app'); return 'foldbase-' + app.id; };
export function runArgs(app, dir) {
  if (!DIGEST.test(app.digest || '')) throw new Error('This app is not pinned.'); if (!dir || !dir.startsWith('/') || dir.includes(':') || dir.includes(',')) throw new Error('not a folder');
  return ['run', '--detach', '--rm', '--name', nameOf(app), '--network', 'none', '--security-opt', 'no-new-privileges', '--memory', app.needsMb + 'm', '--memory-swap', app.needsMb + 'm', '--cpus', String(ROOM.cpus), '--pids-limit', String(ROOM.pids),
    '--volume', dir + '/settings:' + app.home, '--volume', dir + '/files:' + app.files, '--pull', 'never', app.image + '@' + app.digest];
}
/** docker, by its own program: words are arguments, never a shell line */
export const docker = (args, { bin = 'docker', context = '' } = {}) => new Promise((res, rej) => execFile(bin, [...(context ? ['--context', context] : []), ...args], { maxBuffer: 1 << 20, timeout: 60_000 }, (e, out, err) => (e ? rej(new Error((err || e.message).trim().split('\n').pop())) : res(out.trim()))));
export async function start(app, dir, o) { const up = await docker(['ps', '--quiet', '--filter', 'name=^' + nameOf(app) + '$'], o); if (!up) await docker(runArgs(app, dir), o); return nameOf(app); }
export const stop = (app, o) => docker(['stop', '--time', '10', nameOf(app)], o).catch((e) => { if (!e.message.includes('No such container')) throw e; });
/** one connection to the app's window, as a stream: nothing listens on this computer */
export function door(app, { bin = 'docker', context = '' } = {}) {
  const c = spawn(bin, [...(context ? ['--context', context] : []), 'exec', '-i', nameOf(app), 'nc', '127.0.0.1', String(app.port)], { stdio: ['pipe', 'pipe', 'ignore'] }), s = Duplex.from({ writable: c.stdin, readable: c.stdout });
  c.on('error', (e) => s.destroy(e)); s.on('close', () => c.kill()); return s;
}
/** what it tried to reach: with no network every try fails, and the container's own kernel counts them */
export async function tried(app, o) {
  const L = (await docker(['exec', nameOf(app), 'cat', '/proc/net/snmp'], o)).split('\n').map((l) => l.split(' ')), of = (p, k) => { const [h, v] = L.filter((l) => l[0] === p + ':'); return h && v ? Number(v[h.indexOf(k)]) || 0 : 0; }; return { noRoute: of('Ip', 'OutNoRoutes') };
}
