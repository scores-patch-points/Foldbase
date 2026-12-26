// helper.mjs: a helper node. A device its owner controls (a Linux board, a NAS, a mini PC, an old laptop) that stays on and is a DEAD DROP (NODE-ROLES.md: "Hold locked
// pieces") for that owner's networks. It is app/mailbox/mailbox.mjs, the same store the app already speaks to as a `mailbox:` route, started locked down:
//   - no content keys: it is given no space key, passphrase, identity or join link, and loads no code that opens a space. What it holds was sealed before it arrived.
//     It does have two secrets of its own: the store token (who may list, read, put and remove) and the at-rest key mailbox.mjs adds over the sealed bytes.
//   - nothing without the token but /health and the browser's preflight
//   - answers only addresses on a private network unless started with --public
//   - hard limits on disk, memory and bytes moved a day
//   - writes one line when it starts and nothing about any visitor
//   node helper.mjs --dir <data> [--token-file <f> | HELPER_TOKEN=...] [--port 8792] [--listen 0.0.0.0] [--disk-mb 5000] [--memory-mb 256] [--daily-mb 2000] [--allow <ranges>] [--public]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { serve } from '../mailbox/mailbox.mjs';
import { parseAllow } from '../gate.mjs';

// private and loopback ranges. Not 100.64.0.0/10: an internet provider's own neighbours can be in it (a Tailscale owner adds it with --allow).
export const PRIVATE = '127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, ::1, fc00::/7, fe80::/10';
// typed gaps: every number here is hand-set, none measured
export const DEFAULTS = { port: 8792, listen: '0.0.0.0', diskMb: 5000, memoryMb: 256, dailyMb: 2000 };
export const MAX_OBJECT = 8 * 1024 * 1024, CONNECTIONS = 16;
const MB = 1024 * 1024, BLOCK = 4096, HEADROOM = 4096, WRITE_EVERY = 10_000, WRITE_AFTER = 16 * MB;
/** what an object takes from the disk cap: whole blocks, and one more for its inode and folder, so many tiny objects cannot take many times the cap */
export const diskCost = (size) => (Math.ceil(size / BLOCK) + 1) * BLOCK;

/** bytes moved since midnight UTC, kept in `file` so a restart does not start the day again. A request is admitted only if the most it could move still fits. */
export function meter({ file, cap, now = Date.now }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);
  let day = today(), used = 0, reserved = 0, saved = 0;
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); if (s.day === day && Number.isFinite(s.used)) used = saved = s.used; } catch { /* a new day, or a new device */ }
  const roll = () => { if (today() !== day) { day = today(); used = saved = 0; } };
  const save = () => { roll(); try { fs.writeFileSync(file, JSON.stringify({ day, used }), { mode: 0o600 }); saved = used; } catch { /* a full disk: the count stays in memory */ } };
  const timer = setInterval(() => { if (used !== saved) save(); }, WRITE_EVERY); timer.unref?.();
  return {
    get used() { roll(); return used; },
    spent: () => { roll(); return used >= cap; },
    reserve(most) { roll(); if (used + reserved + most > cap) return false; reserved += most; return true; },
    release(most) { reserved -= most; },
    add(n) { roll(); used += n; if (used - saved > WRITE_AFTER) save(); },
    stop() { clearInterval(timer); save(); },
  };
}

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export async function startHelper({ dir, token, port = DEFAULTS.port, listen = DEFAULTS.listen, diskMb = DEFAULTS.diskMb, dailyMb = DEFAULTS.dailyMb, diskBytes = diskMb * MB, dailyBytes = dailyMb * MB, maxObject = MAX_OBJECT, allow = '', isPublic = false, now } = {}) {
  if (!dir) throw new Error('a helper needs a data folder (--dir)');
  if (!token || token.length < 32) throw new Error('a helper needs a store token of 32 characters or more (--token-file or $HELPER_TOKEN): without one it does not start');
  for (const [k, v] of Object.entries({ diskBytes, dailyBytes, maxObject })) if (!(Number.isFinite(v) && v > 0)) throw new Error(`${k} must be a number above zero: a helper always has its limits`);
  const allowFrom = isPublic ? '' : [PRIVATE, allow].filter(Boolean).join(', ');
  parseAllow(allowFrom);   // a range that does not parse stops the start
  if (!isPublic) delete process.env.MAILBOX_ALLOW_FROM; else if (process.env.MAILBOX_ALLOW_FROM) throw new Error('--public with MAILBOX_ALLOW_FROM set: say one or the other');
  for (const k of ['MAILBOX_TOKEN', 'MAILBOX_KEY']) delete process.env[k];   // only what this helper was given
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const bytes = meter({ file: path.join(dir, 'bandwidth.json'), cap: dailyBytes, now });
  const bearer = `Bearer ${token}`;
  const settle = (socket) => { const n = socket.bytesRead + socket.bytesWritten; bytes.add(n - (socket.counted || 0)); socket.counted = n; };
  const refuse = (req, res, code, why) => { res.shouldKeepAlive = false; res.writeHead(code, { 'content-type': 'text/plain', connection: 'close', 'access-control-allow-origin': '*' }); res.end(why, () => req.socket.destroy()); return false; };

  // the address gate is mailbox.mjs's and runs first; this runs for the addresses it lets in
  const admit = (req, res, oneSpace) => {   // `oneSpace`: a token of one space's, made from this one's (keys/def-ground/box.mjs)
    const url = (req.url || '').split('?')[0], open = req.method === 'OPTIONS' || (req.method === 'GET' && url === '/health');
    if (!open && !oneSpace && !same(req.headers.authorization || '', bearer)) return refuse(req, res, 401, 'token required');
    if (url.startsWith('/v1/objects/') && url.split('/').length > 3 + 6) return refuse(req, res, 400, 'bad object name');   // every folder of a name takes disk
    let most = HEADROOM;
    if (req.method === 'PUT') {
      const n = Number(req.headers['content-length']);
      if (!Number.isSafeInteger(n) || n < 0) return refuse(req, res, 411, 'length required');
      if (n > maxObject) return refuse(req, res, 413, `object over ${maxObject} bytes`);
      most += n;
    } else if (req.method === 'GET' && !open) most += maxObject;   // the size of an answer is not known yet: the largest it can be
    if (!bytes.reserve(most)) return refuse(req, res, 429, 'this device has moved all it may today');
    res.once('close', () => { bytes.release(most); settle(req.socket); });
    return true;
  };
  const onServer = (server) => {
    server.maxConnections = CONNECTIONS; server.headersTimeout = 10_000; server.requestTimeout = 120_000; server.setTimeout(60_000);
    server.on('connection', (s) => { if (bytes.spent()) return s.destroy(); s.once('close', () => settle(s)); });
  };

  const s = await serve({ datadir: dir, token, private: true, cors: true, port, host: listen, allowFrom, quota: diskBytes, maxObject, inFlight: 4 * maxObject, cost: diskCost, fullStatus: 507, admit, onServer });
  return { port: s.port, bytes, close: async () => { await s.close(); bytes.stop(); } };
}

async function main(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (!a.startsWith('--')) throw new Error(`not understood: ${a}`); const k = a.slice(2), nxt = argv[i + 1]; if (nxt === undefined || nxt.startsWith('--')) flags[k] = true; else { flags[k] = nxt; i++; } }
  const known = ['dir', 'token-file', 'port', 'listen', 'disk-mb', 'memory-mb', 'daily-mb', 'allow', 'public'];
  for (const k of Object.keys(flags)) if (!known.includes(k)) throw new Error(`not understood: --${k}`);   // a misspelt limit must not be left at its default unsaid
  const number = (k, d, least) => { const v = flags[k] === undefined ? d : Number(flags[k]); if (!Number.isInteger(v) || v < least) throw new Error(`--${k} is a whole number, ${least} or more`); return v; };
  const token = flags['token-file'] ? fs.readFileSync(flags['token-file'], 'utf8').trim() : (process.env.HELPER_TOKEN || '').trim();
  delete process.env.HELPER_TOKEN;
  const opts = { dir: flags.dir, token, port: number('port', DEFAULTS.port, 0), listen: flags.listen || DEFAULTS.listen, diskMb: number('disk-mb', DEFAULTS.diskMb, 1), dailyMb: number('daily-mb', DEFAULTS.dailyMb, 1), allow: typeof flags.allow === 'string' ? flags.allow : '', isPublic: flags.public === true };
  const memory = number('memory-mb', DEFAULTS.memoryMb, 96) * MB;
  const helper = await startHelper(opts);
  // the hard memory limit on Linux is systemd's (MemoryMax); macOS has none for a launch agent, so the helper also watches itself and ends, to be started again
  setInterval(() => { if (process.memoryUsage.rss() > memory) { console.error('over the memory limit: stopping'); process.exit(75); } }, 500).unref();
  console.log(JSON.stringify({ helper: 'listening', port: helper.port, public: opts.isPublic, diskMb: opts.diskMb, memoryMb: memory / MB, dailyMb: opts.dailyMb }));
  const stop = async () => { await helper.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) {
  process.on('uncaughtException', (e) => { console.error(`helper stopped: ${e.code || e.name}`); process.exit(1); });   // the code only: a network error's message can hold an address
  main(process.argv.slice(2)).catch((e) => { console.error(e.code ? `helper could not start: ${e.code}` : e.message); process.exit(2); });
}
