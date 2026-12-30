#!/usr/bin/env node
// remote.mjs: log in to your own computers from each other, by SSH or by their screen, wherever they are (remote-end.mjs says how and who can). Each needs its node running with --remote
// (`node app/headless.mjs --dir … --remote`), or the desktop app open, and to be one of your devices.
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WAYS, settings, turnOn, turnOff, inNow, history, askNode } from './remote-end.mjs';

const HELP = `remote: log in to your own computers from each other.

At the computer to be controlled:
  remote on ssh [screen] [term]    let your other devices ask to log in. Its own user name and password (or key) are still needed
  remote off                       stop, and end every session now
  remote status                    what is on, and who is in now
  remote log                       who was in, and when

From another of your computers:
  remote devices                   your devices
  remote ssh DEVICE [USER] [-- …]  log in by SSH. What follows -- goes to ssh as it is
  remote screen DEVICE             see and use its screen

  --port N                         with on: where this computer's SSH server is, if not 22
  --dir FOLDER                     the node's folder (or EODB_DIR). Not named: the desktop app's`;

const quoted = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;   // for the shell ssh starts its ProxyCommand with
const plainUser = (u) => /^[A-Za-z0-9_][A-Za-z0-9_.@\\-]*$/.test(u);   // regex-ok: a login name; never the start of an option
/** the ordinary ssh program, with this computer's node as its way there. A host key is kept under the device's own key, so another computer can never pass for it later */
export function sshArgs({ dir, device, user, more = [], self = fileURLToPath(import.meta.url), node = process.execPath }) {
  if (user !== undefined && !plainUser(user)) throw new Error('that is not a user name');
  const via = [node, self, 'line', device, '--dir', path.resolve(dir)].map((a) => quoted(a).replaceAll('%', '%%')).join(' '), host = `foldbase-${device.slice(0, 16)}`;
  return ['-o', `ProxyCommand=${via}`, '-o', `HostKeyAlias=${host}`, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', ...(user ? ['-l', user] : []), host, ...more];
}

export async function run(argv, out = (s) => process.stdout.write(`${s}\n`)) {
  const cut = argv.indexOf('--'), more = cut < 0 ? [] : argv.slice(cut + 1), words = cut < 0 ? [...argv] : argv.slice(0, cut), d = words.indexOf('--dir');
  const dir = d < 0 ? process.env.EODB_DIR || path.join(os.homedir(), '.foldbase', 'remote') : words.splice(d, 2)[1], [what = 'help', a, b] = words; if (!dir) throw new Error('--dir needs a folder');
  const pt = words.indexOf('--port'), sshPort = pt < 0 ? undefined : Number(words.splice(pt, 2)[1]);
  const who = (s) => `${s.name} (${s.device.slice(0, 8)}) by ${s.way}, since ${s.since}`;
  if (what === 'on') {
    turnOn(dir, words.slice(1), { sshPort }); out(`On: ${settings(dir).ways.join(', ')}. Only your own devices can ask, and this computer's own login is still needed.`);
    for (const w of settings(dir).ways) if (!await new Promise((r) => { const s = net.connect(w !== 'screen' && sshPort || WAYS[w], '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); })) out(`${w}: ${w === 'screen' ? 'screen sharing' : 'the SSH server'} is off on this computer, so nobody can log in that way yet.${process.platform === 'darwin' ? ` System Settings, General, Sharing: ${w === 'screen' ? 'Screen Sharing' : 'Remote Login'}.` : ''}`);
  } else if (what === 'off') { turnOff(dir); out('Off. Anyone who was in is out.'); }
  else if (what === 'status') {
    const s = settings(dir), now = inNow(dir); out(s.on ? `On: ${s.ways.join(', ')}.` : 'Off.'); out(now.length ? `In now: ${now.map(who).join('; ')}` : 'Nobody is in.');
    if (s.ways.includes('ssh')) for (const list of Object.values(os.networkInterfaces())) for (const i of list) if (i.family === 'IPv4' && !i.internal) out(`On the same network, plain ssh works too: ssh ${os.userInfo().username}@${i.address}`);
  } else if (what === 'log') { const h = history(dir); out(h.length ? h.map((s) => `${who(s)}, until ${s.until}${s.ended ? ` (${s.ended})` : ''}`).join('\n') : 'Nobody has been in.'); }
  else if (what === 'devices') { const { answer } = await askNode(dir, { list: true }); for (const x of answer.devices) out(`${x.pub.slice(0, 8)}  ${x.name || '(no name)'}${x.self ? '  this one' : ''}${x.status === 'active' ? '' : '  removed'}`); }
  else if (what === 'line') { const { socket } = await askNode(dir, { device: a, way: 'ssh' }); process.stdin.pipe(socket); socket.pipe(process.stdout); await new Promise((r) => socket.on('close', r)); process.exit(0); }
  else if (what === 'ssh') {
    const { answer } = await askNode(dir, { list: true }), { whichDevice } = await import('./remote-end.mjs'), to = whichDevice(answer.devices, a);
    const c = spawn('ssh', sshArgs({ dir, device: to.pub, user: b, more }), { stdio: 'inherit' }); process.exitCode = await new Promise((r) => { c.on('error', () => { out('ssh is not installed here.'); r(127); }); c.on('close', (code) => r(code ?? 1)); });
  } else if (what === 'screen') {
    const first = await askNode(dir, { device: a, way: 'screen' }); let spare = first.socket;   // asked once now, so that a refusal is said here and not by the viewer
    const door = net.createServer(async (c) => { c.on('error', () => {}); try { const s = spare || (await askNode(dir, { device: a, way: 'screen' })).socket; spare = null; c.pipe(s); s.pipe(c); s.on('close', () => c.destroy()); c.on('close', () => s.destroy()); } catch { c.destroy(); } });
    await new Promise((r) => door.listen(0, '127.0.0.1', r)); const at = `vnc://127.0.0.1:${door.address().port}`;
    out(`Its screen is at ${at} while this runs. It asks for that computer's own login. Ctrl-C to stop.`); if (process.platform === 'darwin') spawn('/usr/bin/open', [at], { stdio: 'ignore' }).on('error', () => {});
    await new Promise(() => {});
  } else out(HELP);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:fs')).realpathSync(process.argv[1])) run(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
