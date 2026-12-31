// wire-root.mjs: the program that runs as administrator for the person's own network, and what puts it there to stay (`sudo wireguard.mjs install`). Node only.
// What is installed is a COPY in a folder only the administrator can change: the checkout and the node belong to the person's login, and a program there must not become the administrator's by being edited.
// Typed gap: the Node program itself, and on macOS WireGuard's, are the ones already installed. From Homebrew, the person's own login can change them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { carry, systemHere, teller, runProgram } from './wire-up.mjs';
import { isMain, failed } from '../cli-start.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = '/usr/local/lib/hyphae-wire', UNIT = '/etc/systemd/system/hyphae-wire.service', PLIST = '/Library/LaunchDaemons/org.foldbase.hyphae-wire.plist', LABEL = 'org.foldbase.hyphae-wire';

/** the files this program is made of, found from what each asks for; relative to app/ */
export function parts(first = 'hyphae/wire-root.mjs', root = app) {
  const out = new Set(), go = (f) => { if (out.has(f)) return; out.add(f); for (const m of fs.readFileSync(path.join(root, f), 'utf8').matchAll(/^\s*(?:import|export)\b[^;'"]*?(?:from\s*)?['"](\.{1,2}\/[^'"]+)['"]/gm)) go(path.posix.join(path.posix.dirname(f), m[1])); };   // regex-ok: a module's own imports
  go(first); for (const f of [...out]) for (let d = path.posix.dirname(f); d !== '.'; d = path.posix.dirname(d)) if (fs.existsSync(path.join(root, d, 'package.json'))) out.add(path.posix.join(d, 'package.json'));
  return [...out].sort();
}
const plain = (p) => { if (!path.isAbsolute(p) || !/^[\w./ @+-]+$/.test(p)) throw new Error(`that path cannot be used here: ${p}`); return p; };   // regex-ok: a path with nothing the service files read as their own
export const unitText = (node, plan, home = HOME) => `[Unit]\nDescription=Hyphae: a private network of your own devices\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nExecStart="${plain(node)}" "${plain(home)}/hyphae/wire-root.mjs" "${plain(plan)}"\nRestart=always\nRestartSec=5\nNoNewPrivileges=yes\nPrivateTmp=yes\n\n[Install]\nWantedBy=multi-user.target\n`;
export const plistText = (node, plan, home = HOME) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${LABEL}</string>\n<key>ProgramArguments</key><array>${[plain(node), `${plain(home)}/hyphae/wire-root.mjs`, plain(plan)].map((s) => `<string>${s}</string>`).join('')}</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>ThrottleInterval</key><integer>5</integer>\n</dict></plist>\n`;

const needs = async (platform, run) => { for (const [cmd, args] of [['wg', ['--version']], ...(platform === 'linux' ? [['nft', ['--version']], ['ip', ['-V']]] : [['wireguard-go', ['--version']]])]) await run(cmd, args); };
/** put it there and start it, now and at each start of the computer. `plan`: the file the node leaves (wire-end.mjs planFile) */
export async function install({ plan, node = process.execPath, platform = process.platform, run = runProgram, at = { home: HOME, unit: UNIT, plist: PLIST } }) {
  if (!['linux', 'darwin'].includes(platform)) throw new Error('only on Linux and macOS so far');
  await needs(platform, run); const linux = platform === 'linux', text = linux ? unitText(node, plan, at.home) : plistText(node, plan, at.home);
  await stopIt(platform, run, at); const next = `${at.home}.new`; fs.rmSync(next, { recursive: true, force: true });
  for (const f of parts()) { const to = path.join(next, f); fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o755 }); fs.writeFileSync(to, fs.readFileSync(path.join(app, f)), { mode: 0o644 }); }
  fs.rmSync(at.home, { recursive: true, force: true }); fs.renameSync(next, at.home);
  fs.writeFileSync(linux ? at.unit : at.plist, text, { mode: 0o644 });
  if (linux) { await run('systemctl', ['daemon-reload']); await run('systemctl', ['enable', '--now', 'hyphae-wire.service']); } else await run('launchctl', ['bootstrap', 'system', at.plist]);
}
async function stopIt(platform, run, at) { if (platform === 'linux') { if (fs.existsSync(at.unit)) await run('systemctl', ['disable', '--now', 'hyphae-wire.service'], '', 30_000).catch(() => {}); } else if (fs.existsSync(at.plist)) await run('launchctl', ['bootout', `system/${LABEL}`], '', 30_000).catch(() => {}); }
export async function uninstall({ platform = process.platform, run = runProgram, at = { home: HOME, unit: UNIT, plist: PLIST } } = {}) {
  await stopIt(platform, run, at); fs.rmSync(platform === 'linux' ? at.unit : at.plist, { force: true }); fs.rmSync(at.home, { recursive: true, force: true }); if (platform === 'linux') await run('systemctl', ['daemon-reload']);
}

/** runs until it is told to stop */
export async function upNow(plan, log = (t) => process.stdout.write(`${t}\n`)) {
  const system = systemHere(); if (!system) throw new Error('only on Linux and macOS so far'); if (process.getuid() !== 0) throw new Error('this one needs an administrator: put sudo before it');
  await needs(process.platform, runProgram);
  const say = teller(), it = carry({ file: plan, system, log, tell: (f) => say({ for: plan, ...f }) }), stop = async () => { await it.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); await new Promise(() => {});
}
if (isMain(import.meta.url)) upNow(path.resolve(process.argv[2] || '')).catch(failed('hyphae-wire'));
