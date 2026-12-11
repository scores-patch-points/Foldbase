// vlc-bridge.mjs: VLC as the player, from the computer's own server. The page cannot hand VLC a file (it holds handles, never a path), and cannot reach VLC at all, so this server does both: the page sends the file once,
// this keeps a copy in a cache folder under ~/.foldbase, starts VLC on that copy, and then passes the page's controls (play, pause, seek, volume, speed, tracks) to VLC and tells the page where the playhead is.
//
// WHY THIS WAY, and what was tried (11 Dec 2026, VLC 3.0.23 on a Mac): VLC's Lua web interface loaded but never listened. Its remote-control interface (oldrc) answers over a UNIX socket, with no network port at all:
//   `VLC --extraintf oldrc --rc-fake-tty --rc-unix <socket>`   (without --rc-fake-tty it refuses to start: "fd 0 is not a TTY").
// The socket is in a folder only this person can enter (mode 0700), so nothing else on the computer can drive VLC, and nothing is open on the network. VLC draws the picture in its own window: all of its own
// functions (subtitles, audio tracks, filters, casting, every format) are there, in VLC, and Foldbase is the remote beside it.
//
// WHAT IT WILL NOT DO. It starts only the program found at VLC's known places (or VLC_PATH, by NAME), with fixed arguments; a file name is made here from an id and a short list of media extensions, never taken from the page;
// no shell is used; it is behind the same bridge key as the others. Installing VLC is not done here: a missing VLC is said, with where to get it. A computer with no server, and a phone, never reach this: the page's own player
// is used there, so the browser-only version is unchanged. Windows has no UNIX socket for it, so it is not supported there yet (a typed gap).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';

const EXT = new Set(['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ogv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'mp3', 'm4a', 'aac', 'wav', 'aiff', 'flac', 'ogg', 'oga', 'opus', 'wma', 'mka']);   // media only: what the cache holds and VLC is given
const ID = /^[A-Za-z0-9_-]{6,80}$/;   // regex-ok: an id the page made
const MAX_BYTES = 64 * 2 ** 30;       // typed gap: a hand-set size above which a file is not copied
const KEEP_DAYS = 7;                  // typed gap: a hand-set number of days a copy is kept after it was last written, so the cache cannot grow without end
const RC_START_MS = 15000;            // typed gap: a hand-set time VLC is given to open its socket (it is slow when the computer is busy)
const RC_QUIET_MS = 200;              // typed gap: a hand-set pause in VLC's reply after which the reply is taken as complete
const RC_ASK_MS = 3000;               // typed gap: a hand-set time a question to VLC may take
const RC_FIRST_MS = 2500;             // typed gap: a hand-set time to wait for VLC's FIRST word of a reply (a busy computer is slow to begin); the quiet pause above counts only once it has begun

const STREAM = /^(https?|rtsps?|rtmps?|rtp|udp|mmsh?|mms):\/\/[^\s\u0000-\u001f\u007f]{1,2000}$/i;   // regex-ok: a network address: a scheme from a short list (never file:, dvd: or a capture device), and nothing that could start a second command
/** a stream address VLC may be given, as it is, or null */
export const streamUrl = (u) => (typeof u === 'string' && STREAM.test(u) ? u : null);

/** where VLC is: VLC_PATH when it is named and there, else its usual places; null when it is not found */
export function vlcPath({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  if (env.VLC_PATH) return exists(env.VLC_PATH) ? env.VLC_PATH : null;
  const home = os.homedir(), at = platform === 'darwin' ? ['/Applications/VLC.app/Contents/MacOS/VLC', path.join(home, 'Applications/VLC.app/Contents/MacOS/VLC')] : platform === 'linux' ? ['/usr/bin/vlc', '/usr/local/bin/vlc', '/snap/bin/vlc'] : [];
  return at.find((p) => exists(p)) || null;
}

/** ask VLC's remote control: send lines, take what comes back until it goes quiet. Rejects when the socket cannot be reached. */
export function rcAsk(sock, lines, { quiet = RC_QUIET_MS, wait = RC_ASK_MS, first = RC_FIRST_MS } = {}) {
  return new Promise((resolve, reject) => {
    const c = net.connect(sock); let out = '', t = null, done = false, began = false;
    const fin = (e) => { if (done) return; done = true; clearTimeout(t); clearTimeout(cap); clearTimeout(f1); c.destroy(); e ? reject(e) : resolve(out); };
    const cap = setTimeout(() => fin(null), wait), f1 = setTimeout(() => { if (!began) fin(null); }, first);   // the reply is taken as complete once it has begun and then gone quiet, not before it has begun
    const bump = () => { clearTimeout(t); t = setTimeout(() => fin(null), quiet); };
    c.on('connect', () => { c.write(lines.join('\n') + '\n'); });
    c.on('data', (d) => { began = true; out += d.toString('utf8'); bump(); });
    c.on('error', fin); c.on('close', () => fin(null));
  });
}
/** what VLC says, as lines without its prompts and its "status change" notices */
const rcLines = (text) => String(text).split('\n').map((l) => l.replace(/^[> ]+/, '').trim()).filter((l) => l && !l.startsWith('status change:') && !/^Press pause|^Type 'pause'/.test(l));   // regex-ok: VLC's own prompt text

const WORDS = { play: 'play', pause: 'pause', stop: 'stop', fullscreen: 'f', faster: 'faster', slower: 'slower', normal: 'normal', next: 'next', prev: 'prev' };   // what a person can ask, and the word VLC knows it by
/** the command line for a request, or null: only these, and numbers only as whole numbers inside a range */
export function rcCommand(name, value) {
  if (Object.prototype.hasOwnProperty.call(WORDS, name)) return WORDS[name];   // an own entry only: not what every object inherits (__proto__, constructor)
  const n = Number(value);
  if (name === 'seek' && Number.isInteger(n) && n >= 0 && n <= 864000) return 'seek ' + n;
  if (name === 'volume' && Number.isInteger(n) && n >= 0 && n <= 512) return 'volume ' + n;
  if ((name === 'atrack' || name === 'strack' || name === 'vtrack') && Number.isInteger(n) && n >= -1 && n <= 64) return name + ' ' + n;
  return null;
}

/** the bridge. `dir` is where the cache and the socket live (made private); `spawnVlc` starts the program (the real one unless a test hands in another). */
export function makeVlc({ env = process.env, platform = process.platform, dir = env.FOLDBASE_VLC_DIR || path.join(os.homedir(), '.foldbase', 'vlc'), exists = fs.existsSync, spawnVlc = (bin, args) => spawn(bin, args, { detached: true, stdio: 'ignore' }).unref(), now = () => Date.now(), extraArgs = String(env.FOLDBASE_VLC_ARGS || '').split(/\s+/).filter(Boolean) } = {}) {   // extraArgs: from FOLDBASE_VLC_ARGS (by NAME, set by the person who runs the server: a computer with no screen runs VLC with `-I dummy --vout dummy --aout dummy`), or from a test; regex-ok: white space between arguments
  const sock = path.join(dir, 'rc.sock'), cache = path.join(dir, 'cache'), supported = platform !== 'win32';
  const bin = () => vlcPath({ env, platform, exists });
  const priv = () => { fs.mkdirSync(cache, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); };
  const alive = async () => { try { await rcAsk(sock, ['is_playing'], { quiet: 120, wait: 1500 }); return true; } catch (e) { return false; } };
  async function ensure() {
    if (await alive()) return;
    const b = bin(); if (!b) throw Object.assign(new Error('VLC was not found on this computer'), { code: 'NO_VLC' });
    priv(); try { fs.unlinkSync(sock); } catch (e) { /* none to remove */ }
    spawnVlc(b, [...extraArgs, '--extraintf', 'oldrc', '--rc-fake-tty', '--rc-unix', sock]);
    const until = now() + RC_START_MS; while (now() < until) { await new Promise((r) => setTimeout(r, 200)); if (fs.existsSync(sock) && await alive()) return; }
    throw Object.assign(new Error('VLC did not answer in time'), { code: 'NOT_UP' });
  }
  const prune = () => { const old = now() - KEEP_DAYS * 86400000; try { for (const f of fs.readdirSync(cache)) { const p = path.join(cache, f); if (fs.statSync(p).mtimeMs < old) fs.rmSync(p, { force: true }); } } catch (e) { /* nothing to prune */ } };
  return {
    cache, sock,
    /** what the page needs to decide how to play: nothing about this computer's folders */
    async state() { if (!supported) return { supported: false, installed: false, running: false, why: 'not on Windows yet' }; const installed = !!bin(); return { supported: true, installed, running: installed && await alive() }; },
    /** start playing `id`: from the copy in the cache, which `body` (a readable stream) fills when it is not there yet. */
    async play({ id, ext, size, start = 0, body = null }) {
      if (!supported) throw Object.assign(new Error('VLC is not supported on this computer yet'), { code: 'UNSUPPORTED' });
      if (!ID.test(String(id || ''))) throw Object.assign(new Error('that is not a media id'), { code: 'BAD' });
      const e = String(ext || '').toLowerCase(); if (!EXT.has(e)) throw Object.assign(new Error('that is not a kind of media VLC is given'), { code: 'BAD' });
      const n = Number(size); if (!Number.isSafeInteger(n) || n < 1 || n > MAX_BYTES) throw Object.assign(new Error('that size cannot be copied'), { code: 'BAD' });
      const s = Number(start) || 0; if (!(s >= 0 && s <= 864000)) throw Object.assign(new Error('that start is not a time'), { code: 'BAD' });
      if (!bin()) throw Object.assign(new Error('VLC was not found on this computer'), { code: 'NO_VLC' });
      priv(); prune();
      const file = path.join(cache, `${id}-${n}.${e}`);
      if (!(exists(file) && fs.statSync(file).size === n)) {
        if (!body) throw Object.assign(new Error('the file is not here yet'), { code: 'NEED_BYTES' });
        const tmp = file + '.part'; await pipeline(body, fs.createWriteStream(tmp, { mode: 0o600 }));
        if (fs.statSync(tmp).size !== n) { fs.rmSync(tmp, { force: true }); throw Object.assign(new Error('the file arrived with a different size than it said'), { code: 'BAD' }); }
        fs.renameSync(tmp, file);
      }
      await ensure();
      await rcAsk(sock, ['clear', 'add ' + file], { quiet: 300 });
      if (s > 3) { await new Promise((r) => setTimeout(r, 900)); await rcAsk(sock, ['seek ' + Math.floor(s)], { quiet: 150 }); }
      return { playing: true, name: path.basename(file) };
    },
    /** play a network stream (live or not) in VLC: the address only, from the short list of schemes */
    async stream({ url }) {
      if (!supported) throw Object.assign(new Error('VLC is not supported on this computer yet'), { code: 'UNSUPPORTED' });
      const u = streamUrl(url); if (!u) throw Object.assign(new Error('that is not a stream address VLC is given'), { code: 'BAD' });
      if (!bin()) throw Object.assign(new Error('VLC was not found on this computer'), { code: 'NO_VLC' });
      await ensure(); await rcAsk(sock, ['clear', 'add ' + u], { quiet: 300 }); return { playing: true };
    },
    /** where VLC is: playing or not, the time and length in seconds, the volume */
    async now() {
      try {
        const raw = await rcAsk(sock, ['is_playing', 'get_time', 'get_length', 'volume']), l = rcLines(raw), nums = l.filter((x) => /^\d+$/.test(x)).map(Number), vol = /audio volume:\s*(\d+)/i.exec(raw);   // regex-ok: VLC's numeric replies (the real one answers `volume` with a "status change" line, which rcLines leaves out)
        return { running: true, playing: nums[0] === 1, time: nums[1] ?? 0, length: nums[2] ?? 0, volume: vol ? Number(vol[1]) : null };
      } catch (e) { return { running: false, playing: false, time: 0, length: 0, volume: null }; }
    },
    /** one of the controls; the answer is where VLC is afterwards */
    async command(name, value) {
      const line = rcCommand(name, value); if (!line) throw Object.assign(new Error('that is not a control'), { code: 'BAD' });
      try { await rcAsk(sock, [line], { quiet: 200 }); } catch (e) { throw Object.assign(new Error('VLC is not running'), { code: 'NOT_UP' }); }
      return this.now();
    },
  };
}

/** /vlc/state, /vlc/now, POST /vlc/play, POST /vlc/stream and POST /vlc/cmd: `say(res, code, body)` is the server's own JSON writer. True when the address was this bridge's. */
export async function vlcRoute(req, res, u, vlc, say) {
  const q = u.searchParams, fail = (e) => say(res, { NO_VLC: 501, UNSUPPORTED: 501, BAD: 400, NEED_BYTES: 409, NOT_UP: 502 }[e.code] || 500, { error: String(e.message), ...(e.code ? { code: e.code } : {}) });
  if (u.pathname === '/vlc/state' && req.method === 'GET') { say(res, 200, await vlc.state()); return true; }
  if (u.pathname === '/vlc/now' && req.method === 'GET') { say(res, 200, await vlc.now()); return true; }
  if (u.pathname === '/vlc/play') {
    if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
    const empty = req.headers['content-length'] === '0' || (req.headers['content-length'] === undefined && !req.headers['transfer-encoding']);
    try { say(res, 200, await vlc.play({ id: q.get('id'), ext: q.get('ext'), size: q.get('size'), start: q.get('start') || 0, body: empty ? null : req })); } catch (e) { fail(e); }
    return true;
  }
  if (u.pathname === '/vlc/stream') {
    if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
    try { say(res, 200, await vlc.stream({ url: q.get('url') })); } catch (e) { fail(e); }
    return true;
  }
  if (u.pathname === '/vlc/cmd') {
    if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
    try { say(res, 200, await vlc.command(q.get('c'), q.get('v'))); } catch (e) { fail(e); }
    return true;
  }
  return false;
}
