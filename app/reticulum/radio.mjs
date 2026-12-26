// radio.mjs: Reticulum (and LoRa through it), turned on by a person. Node only. Used by headless.mjs --radio, serve.mjs --radio and the desktop app.
// Nothing of Reticulum is in this repo or any package. It is fetched only after a yes to its licence, into a folder of its own, exact versions
// checked by sha256 (rns-pins.json), and removed by deleting that folder. Before the yes nothing is fetched, made or run.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tcpChannel } from '../tcp.mjs';
import { parsePiece } from './radio-text.mjs';
export { parsePiece };

const here = path.dirname(fileURLToPath(import.meta.url));
export const PINS = JSON.parse(fs.readFileSync(path.join(here, 'rns-pins.json'), 'utf8'));

/** The two conditions, verbatim from the source below. Shown before anything is fetched. */
export const LICENCE = {
  name: 'Reticulum License',
  source: 'https://github.com/markqvist/Reticulum/blob/master/LICENSE',
  read: '2026-12-25',
  conditions: [
    'The Software shall not be used in any kind of system which includes amongst its functions the ability to purposefully do harm to human beings.',
    'The Software shall not be used, directly or indirectly, in the creation of an artificial intelligence, machine learning or language model training dataset, including but not limited to any use that contributes to the training or development of such a model or algorithm.',
  ],
  ours: 'What comes over Reticulum is never used to make AI training data, and Elinor does not read it.',   // Foldbase's own pages carry <meta name="foldbase-reader" content="never">, which desktop/page-text.cjs honours, so Browse > Interactive never hands them to Elinor
  short: 'Radio uses Reticulum, fetched from pypi.org once you say yes. Its licence: never in anything able to purposely harm people, and never to make AI training data.',
};

export const homeOf = (dir) => path.join(dir, '.foldbase-rns');
const venvPython = (home) => path.join(home, 'venv', process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
const pinsId = (pins) => crypto.createHash('sha256').update(JSON.stringify(pins)).digest('hex').slice(0, 16);

/** the environment Reticulum's Python runs in: none of the person's Python or pip settings, so nothing on PYTHONPATH (or a pip setting) stands in for the
 *  hash-checked copy */
export function cleanEnv(env = process.env) {
  const out = {}; for (const [k, v] of Object.entries(env)) if (!k.toUpperCase().startsWith('PYTHON') && !k.toUpperCase().startsWith('PIP_')) out[k] = v;
  return { ...out, PYTHONNOUSERSITE: '1', PIP_CONFIG_FILE: process.platform === 'win32' ? 'NUL' : '/dev/null' };
}

function run(spawn, cmd, args, { ms = 600_000, env } = {}) {
  return new Promise((ok) => {
    let out = ''; let c;
    try { c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: env || process.env }); } catch (e) { ok({ code: -1, out: String(e.message || e) }); return; }
    const t = setTimeout(() => c.kill('SIGKILL'), ms);
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('error', (e) => { clearTimeout(t); ok({ code: -1, out: String(e.message || e) }); });
    c.on('close', (code) => { clearTimeout(t); ok({ code, out }); });
  });
}

/** a Python 3.11 or newer on this computer, or null. The desktop app may start without the shell's PATH, so the usual places are tried too. */
export async function findPython({ spawn = nodeSpawn, tries = process.platform === 'win32' ? ['py', 'python3', 'python'] : ['python3', '/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'], least = PINS.python } = {}) {
  const [maj, min] = least.split('.').map(Number);
  for (const p of tries) {
    const r = await run(spawn, p, ['-c', 'import sys;print(sys.version_info[0],sys.version_info[1])'], { ms: 30_000 });
    const [a, b] = r.out.trim().split(' ').map(Number);
    if (r.code === 0 && (a > maj || (a === maj && b >= min))) return p;
  }
  return null;
}

/** what is fetched: exact versions, each with every sha256 pypi.org listed. lxmf only when asked. */
export function requirements(pins = PINS, { lxmf = true } = {}) {
  return pins.packages.filter((p) => lxmf || p.only !== 'lxmf').map((p) => `${p.name}==${p.version} ${p.sha256.map((h) => `--hash=sha256:${h}`).join(' ')}`).join('\n') + '\n';
}

/** the Python of the fetched Reticulum, or '' if it has not been fetched (this does not fetch). */
export function rnsPython(dir, pins = PINS, { lxmf = false } = {}) {
  const home = homeOf(dir);
  try { const k = JSON.parse(fs.readFileSync(path.join(home, 'installed.json'), 'utf8')); if (k.pins === pinsId(pins) && (!lxmf || k.lxmf) && fs.existsSync(venvPython(home))) return venvPython(home); } catch { /* not fetched */ }
  return '';
}

/**
 * getRns(dir, { yes }) -> the Python to run Reticulum with. Without yes it refuses (code 'LICENCE') and touches nothing.
 * With yes: a venv in <dir>/.foldbase-rns/venv, pip --require-hashes, binary wheels only. `wheelhouse` installs from a local folder instead of pypi.org.
 */
export async function getRns(dir, { yes = false, python, pins = PINS, wheelhouse = '', lxmf = true, spawn = nodeSpawn, say = () => {} } = {}) {
  if (yes !== true) { const e = new Error(LICENCE.short); e.code = 'LICENCE'; e.licence = LICENCE; throw e; }
  const had = rnsPython(dir, pins, { lxmf }); if (had) return had;
  const py = python || await findPython({ spawn, least: pins.python });
  if (!py) { const e = new Error(`This computer has no Python ${pins.python} or newer. Radio needs it.`); e.code = 'NO_PYTHON'; throw e; }
  const home = homeOf(dir), venv = path.join(home, 'venv');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 }); fs.rmSync(venv, { recursive: true, force: true }); fs.rmSync(path.join(home, 'installed.json'), { force: true });
  fs.writeFileSync(path.join(home, 'licence.json'), JSON.stringify({ yes: true, name: LICENCE.name, source: LICENCE.source, read: LICENCE.read }) + '\n');
  say('making a place for Reticulum');
  let r = await run(spawn, py, ['-m', 'venv', venv], { env: cleanEnv() });
  if (r.code !== 0) { fs.rmSync(venv, { recursive: true, force: true }); throw new Error(`could not make a place for Reticulum: ${r.out.trim().split('\n').slice(-2).join(' ')}`); }
  const req = path.join(home, 'requirements.txt'); fs.writeFileSync(req, requirements(pins, { lxmf }));
  say(wheelhouse ? 'installing Reticulum from the given folder' : 'fetching Reticulum from pypi.org');
  const env = cleanEnv();   // the person's own pip and Python settings do not choose where it comes from, or what runs
  r = await run(spawn, venvPython(home), ['-m', 'pip', 'install', '--no-input', '--disable-pip-version-check', '--no-cache-dir', '--require-hashes', '--only-binary=:all:', '-r', req,
    ...(wheelhouse ? ['--no-index', '--find-links', wheelhouse] : ['--index-url', 'https://pypi.org/simple'])], { env });
  if (r.code !== 0) {
    fs.rmSync(venv, { recursive: true, force: true });
    const hash = /DO NOT MATCH THE HASHES|hash/i.test(r.out);   // regex-ok: pip's own message
    throw new Error(hash ? 'what arrived is not the exact Reticulum expected: it was not kept' : `Reticulum could not be fetched: ${r.out.trim().split('\n').slice(-2).join(' ')}`);
  }
  fs.writeFileSync(path.join(home, 'installed.json'), JSON.stringify({ pins: pinsId(pins), lxmf, packages: pins.packages.filter((p) => lxmf || p.only !== 'lxmf').map((p) => `${p.name}==${p.version}`) }) + '\n');
  return venvPython(home);
}

/** remove what getRns fetched. With `all`, the radio settings and this node's Reticulum address go too. */
export function removeRns(dir, { all = false } = {}) {
  const home = homeOf(dir);
  if (all) fs.rmSync(home, { recursive: true, force: true });
  else for (const f of ['venv', 'installed.json', 'requirements.txt']) fs.rmSync(path.join(home, f), { recursive: true, force: true });
}

/** Radio presets. Only where the rules are settled for us. airtime_limit_* are percent; RNode firmware holds to them. */
export const REGIONS = {
  // 869.4-869.65 MHz allows 10% at 500 mW; we keep to 1% and 25 mW, the strictest EU 868 band
  eu868: { words: 'Europe 868 MHz', frequency: 869525000, bandwidth: 125000, spreadingfactor: 9, codingrate: 5, txpower: 14, airtime_limit_long: 1, airtime_limit_short: 10 },
};
const PORT_OK = (p) => typeof p === 'string' && p.length > 0 && p.length < 200 && !/[\r\n\[\]=]/.test(p);   // regex-ok: a config line must stay one line

/** Reticulum's own config text for one RNode. Written only when a person picks a radio. */
export function rnodeConfig({ port, region } = {}) {
  const r = REGIONS[region];
  if (!r) throw new Error(`No radio settings for "${region}" yet${Object.keys(REGIONS).length ? ` (known: ${Object.keys(REGIONS).join(', ')})` : ''}. Write your own in Reticulum's config: reticulum.network/manual/interfaces.html`);
  if (!PORT_OK(port)) throw new Error('Name the radio: its serial port (like /dev/ttyACM0), ble://<name> or tcp://<host>.');
  return ['[reticulum]', '  enable_transport = False', '  share_instance = No', '  respond_to_probes = No', '', '[logging]', '  loglevel = 3', '', '[interfaces]', '  [[Foldbase radio]]', '    type = RNodeInterface', '    enabled = yes',
    `    port = ${port}`, ...['frequency', 'bandwidth', 'txpower', 'spreadingfactor', 'codingrate', 'airtime_limit_long', 'airtime_limit_short'].map((k) => `    ${k} = ${r[k]}`), ''].join('\n');
}
/** write it into <dir>/.foldbase-rns/rns/config (never ~/.reticulum) and return that folder */
export function writeRadioConfig(dir, opts) {
  const text = rnodeConfig(opts), cfg = path.join(homeOf(dir), 'rns');
  fs.mkdirSync(cfg, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(cfg, 'config'), text); return cfg;
}
const HERE = '# Foldbase: no radio named. Only joins Reticulum already running on this computer (rnsd, Sideband, MeshChat).';
/** with no radio named: no interfaces of its own, so it can only join a Reticulum already running here. Never ~/.reticulum, never local discovery. */
export const hereConfig = () => [HERE, '[reticulum]', '  enable_transport = False', '  share_instance = Yes', '  respond_to_probes = No', '', '[logging]', '  loglevel = 3', '', '[interfaces]', ''].join('\n');
/** write the "already running here" config, replacing a named radio */
export function writeHereConfig(dir) {
  const cfg = path.join(homeOf(dir), 'rns'); fs.mkdirSync(cfg, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(cfg, 'config'), hereConfig()); return cfg;
}
/** the config folder in <dir>/.foldbase-rns, or '' if none is written yet */
export const radioConfig = (dir) => (fs.existsSync(path.join(homeOf(dir), 'rns', 'config')) ? path.join(homeOf(dir), 'rns') : '');
/** -> { folder, here }: the config to use, the "already running here" one written if there is none. `here`: it must join a running Reticulum (--require-shared). */
export function ensureConfig(dir) {
  const folder = radioConfig(dir) || writeHereConfig(dir);
  return { folder, here: fs.readFileSync(path.join(folder, 'config'), 'utf8').startsWith(HERE) };
}

/**
 * startRadio({ dir, python }) -> { address, bridge, status(), ask(to, url), stop() }: this node's LXMF daemon (lxmf_bridge.py), run with the fetched Python.
 * `rnsConfig` overrides the config folder. `args` are passed to the daemon.
 */
export async function startRadio({ dir, python, rnsConfig, args = [], spawn = nodeSpawn, startMs = 120_000, onLog = () => {} } = {}) {
  if (!python) throw new Error('Reticulum has not been fetched (getRns first)');
  const home = homeOf(dir); fs.mkdirSync(path.join(home, 'lxmf'), { recursive: true, mode: 0o700 });
  const cfg = rnsConfig ? { folder: rnsConfig, here: false } : ensureConfig(dir);
  // no name in its announces: a name would tell everyone in range which program this is
  const c = spawn(python, [path.join(here, 'lxmf_bridge.py'), '--storage', path.join(home, 'lxmf'), '--identity', path.join(home, 'identity'), '--listen', '127.0.0.1:0', '--display-name', '', '--rns-config', cfg.folder, ...(cfg.here ? ['--require-shared'] : []), ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv() });
  let tail = ''; c.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); onLog(String(d)); });
  const up = await new Promise((ok, no) => {
    let buf = ''; const t = setTimeout(() => no(new Error('Reticulum did not start in time. ' + tail.trim().split('\n').slice(-2).join(' '))), startMs);
    c.stdout.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { clearTimeout(t); try { ok(JSON.parse(buf.slice(0, i))); } catch (e) { no(e); } } });
    c.on('exit', (code) => { clearTimeout(t); no(new Error(`Reticulum stopped (${code}). ${tail.trim().split('\n').slice(-2).join(' ')}`)); });
  });
  const bridge = `127.0.0.1:${up.port}`;
  const frame = async (first, collect) => { const ch = await tcpChannel('127.0.0.1', up.port); try { return await collect(ch, first); } finally { ch.close(); } };
  return {
    address: up.address, bridge, process: c,
    /** which interfaces, bytes and airtime (an RNode reports it), and when anything was last heard */
    status: () => frame({ t: 'status' }, (ch, f) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('no answer')), 10_000); ch.onMessage((m) => { clearTimeout(t); ok(JSON.parse(m)); }); ch.send(JSON.stringify(f)); })),
    /** ask one's own home node (its LXMF address) to read a page; resolves with its words when every piece is in, or what came by `waitMs` */
    ask: (to, url, { waitMs = 600_000 } = {}) => frame({ t: 'bot' }, (ch) => new Promise((ok) => {
      const id = readId(url), got = new Map(); let n = 0, other = '';
      const done = () => { clearTimeout(t); ok({ text: [...Array(n).keys()].map((i) => got.get(i + 1) ?? '').join(''), pieces: got.size, of: n, said: other }); };
      const t = setTimeout(done, waitMs);
      ch.onMessage((raw) => {
        let m; try { m = JSON.parse(raw); } catch { return; }
        if (m.t === 'up') { ch.send(JSON.stringify({ t: 'send', to, text: `read ${url}` })); return; }
        if (m.t !== 'msg' || m.from !== to) return;
        const p = parsePiece(m.text); if (!p || p.id !== id) return;   // another read, or not an answer to one
        if (p.said !== undefined) { other = p.said; done(); return; }
        if (!n) n = p.of; if (p.of !== n) return;
        got.set(p.i, p.text); if (got.size === n) done();
      });
      ch.send(JSON.stringify({ t: 'bot' }));
    })),
    /** text messages, both ways: `on(from, text)` for each signed one that arrives; resolves to { send(to, text), close() } */
    async listen(on) {
      const ch = await tcpChannel('127.0.0.1', up.port);
      ch.onMessage((raw) => { let m; try { m = JSON.parse(raw); } catch { return; } if (m.t === 'msg' && typeof m.text === 'string') on(String(m.from), m.text); });
      ch.send(JSON.stringify({ t: 'bot' }));
      return { send: (to, text) => ch.send(JSON.stringify({ t: 'send', to, text })), close: () => ch.close() };
    },
    stop: () => new Promise((ok) => { if (c.exitCode !== null || c.signalCode) return ok(); c.once('exit', () => ok()); c.kill(); setTimeout(() => { if (c.exitCode === null) c.kill('SIGKILL'); }, 3000).unref(); }),
  };
}

/** which read a piece answers: the first 8 hex of the address's sha256, so a late piece of another read is never taken for this one */
export const readId = (url) => crypto.createHash('sha256').update(String(url)).digest('hex').slice(0, 8);
/** "[id i/n]" then the text: how a page's pieces are numbered. "[id !]" then words: that read was not done, and why. */
export const piece = (id, i, n, text) => `[${id} ${i}/${n}]${text}`;
export const refusal = (id, text) => `[${id} !]${text}`;

/** what a person is told before reading a page this way (screens and help) */
/** what radio itself shows to people nearby (screens and help) */
export const SIGNAL_WORDS = ['People nearby can tell this device is sending, and roughly from where.', 'It also signals by itself, about every 15 minutes, under an address that stays the same.'];
export const READ_WORDS = ['Your home computer reads the page for you. The site sees your home computer, not this device.', 'Radio shows people nearby that this device is sending, and roughly from where.'];
