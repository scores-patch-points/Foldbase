#!/usr/bin/env node
// rclone-bridge.mjs: keep a space's sealed objects on any cloud that rclone can reach (Google Drive, Dropbox, OneDrive, S3 and its clones, Backblaze B2, Azure, SFTP, WebDAV, and the rest).
//
// rclone does the signing in to each service, from its own config (`rclone config`, once). This program is a small server on THIS computer that speaks the mailbox calls the app
// already knows (list / get / create-only put / delete, as app/mailbox/mailbox.mjs does) and answers each one with an rclone command. So nothing in the app changes: the route is
//
//     mailbox:http://127.0.0.1:8853#<token>
//
// and a space synced to it ends up as sealed files in the folder you named. The app seals everything before it arrives: the cloud sees file names, sizes and times, never contents.
//
//   node app/rclone-bridge.mjs --remote gdrive:foldbase                   a folder `foldbase` on the remote `gdrive`
//   node app/rclone-bridge.mjs --remote b2:my-bucket/foldbase --port 8853 --cors https://eodb.prometheoid.workers.dev
//   RCLONE_BRIDGE_TOKEN=<secret> node app/rclone-bridge.mjs --remote ...   (else a token is made and printed once)
//   options: --host 127.0.0.1  --rclone /path/to/rclone  --max-object 67108864  --cors <origin>[,<origin>]
//
// What it does NOT do: it is not for mail (rclone has no mailbox backend: Gmail, Microsoft 365 and Fastmail have their own routes), and it runs only where rclone is installed, so
// it is for a computer, not a phone. A page on https can reach 127.0.0.1 in Chrome and Firefox; Safari may refuse (mixed content): there, run the app itself from this computer
// (`node app/serve.mjs`).
//
// Verified against rclone v1.76.0 with its local backend (app/test/rclone-bridge.test.mjs). NOT yet run against a real cloud: each service has its own limits, and Drive and others
// do not list at once what was just written. Typed gaps (hand-set, not measured): the object cap, the time one rclone call may take, and how many run at once.
import { serveCarrier, validName, MAX_OBJECT } from './carrier-http.mjs';
export { validName };   // as before: the app's object-name rule
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CALL_MS = 120_000;               // typed gap: one rclone call is stopped after this long
const PARALLEL = 4;                    // typed gap: rclone calls at once
const FIXED_MTIME = 946684800;         // staged files all carry this time, so the same bytes put twice compare as the same file

// a named remote and a path (`gdrive:foldbase`). Never an inline backend (`:sftp,host=...:`), which could carry options or credentials in the string
export const validRemote = (r) => typeof r === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]*:[^\0\r\n]*$/.test(r);   // regex-ok: a remote's address, not language
const joinRemote = (remote, name) => (remote.endsWith(':') || remote.endsWith('/') ? remote + name : `${remote}/${name}`);

/** run rclone with these arguments (never through a shell). Resolves { code, out, err }; code is null if it was stopped. */
function run(bin, args, { input, env, ms = CALL_MS, maxOut = MAX_OBJECT + 4096 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, ['--ask-password=false', ...args], { env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = []; let size = 0, err = '', done = false, over = false;
    const finish = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code: over ? null : code, out: Buffer.concat(out), err }); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(null); }, ms);
    child.stdout.on('data', (d) => { size += d.length; if (size > maxOut) { over = true; child.kill('SIGKILL'); return; } out.push(d); });
    child.stderr.on('data', (d) => { if (err.length < 4096) err += d.toString('utf8'); });
    child.on('error', (e) => { err += String(e.message || e); finish(null); });
    child.on('close', (code) => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input || undefined);
  });
}
// rclone's own exit codes: 3 directory not found, 4 file not found (and the immutable refusal is 6, with its own words)
const missing = (r) => r.code === 3 || r.code === 4;

export function startBridge({ remote, rclone = 'rclone', token = '', port = 0, host = '127.0.0.1', cors = [], maxObject = MAX_OBJECT, env = null, log = () => {} } = {}) {
  if (!validRemote(remote)) throw new Error('--remote must name a remote in your rclone config, like gdrive:foldbase');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-bridge-')); fs.chmodSync(stage, 0o700);
  let running = 0; const waiting = [];
  const slot = async (fn) => { if (running >= PARALLEL) await new Promise((r) => waiting.push(r)); running++; try { return await fn(); } finally { running--; waiting.shift()?.(); } };
  const rc = (args, o) => slot(() => run(rclone, args, { env, ...o }));
  const failed = (what, r) => new Error(`rclone ${what} failed (${r.code})`);

  // the token, the browser's permission checks, the size cap and one change to a name at a time are carrier-http.mjs's; this is the part that is rclone's:
  // each of the app's calls, answered with an rclone command
  const carrier = {
    async list() {
      const r = await rc(['lsjson', '-R', '--files-only', '--no-modtime', '--no-mimetype', remote], { maxOut: 64 * 1024 * 1024 });
      if (missing(r)) return [];   // nothing has been put yet
      if (r.code !== 0) throw failed('lsjson', r);
      let list; try { list = JSON.parse(r.out.toString('utf8')); } catch (e) { throw Object.assign(new Error('rclone lsjson answered something that is not a list'), { say: 'storage answered something else' }); }
      return list.filter((x) => x && !x.IsDir).map((x) => ({ name: x.Path, size: x.Size }));
    },
    async get(name) {
      const r = await rc(['--retries', '1', 'cat', joinRemote(remote, name)], { maxOut: maxObject + 4096 });
      if (missing(r)) return null;
      if (r.code !== 0) throw failed('cat', r);
      return r.out;
    },
    async put(name, body) {
      const file = path.join(stage, crypto.randomBytes(12).toString('hex'));
      try {
        fs.writeFileSync(file, body, { mode: 0o600 }); fs.utimesSync(file, FIXED_MTIME, FIXED_MTIME);
        // create-only: --immutable refuses to change a file that is already there, and --checksum makes the same bytes put again count as the same file
        const r = await rc(['--retries', '1', 'copyto', '--immutable', '--checksum', '--no-traverse', file, joinRemote(remote, name)]);
        if (r.code === 0) return 'created';
        if (/immutable file modified/.test(r.err)) return 'exists';   // regex-ok: a command's error text, not language
        throw failed('copyto', r);
      } finally { fs.rmSync(file, { force: true }); }
    },
    async del(name) {
      const r = await rc(['--retries', '1', 'deletefile', joinRemote(remote, name)]);
      if (r.code === 0) return true;
      if (missing(r)) return false;
      throw failed('deletefile', r);
    },
  };
  return serveCarrier({ carrier, name: 'rclone', token, port, host, cors, maxObject, log, onClose: () => fs.rmSync(stage, { recursive: true, force: true }) });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  if (!opt('--remote') || a.includes('--help')) { console.error('usage: node app/rclone-bridge.mjs --remote <remote>:<folder> [--port 8853] [--host 127.0.0.1] [--cors <origin>[,<origin>]] [--rclone <path>] [--max-object <bytes>]'); process.exit(opt('--remote') ? 0 : 1); }
  const made = !(opt('--token') || process.env.RCLONE_BRIDGE_TOKEN);
  const b = await startBridge({ remote: opt('--remote'), rclone: opt('--rclone') || 'rclone', token: opt('--token') || process.env.RCLONE_BRIDGE_TOKEN || '', port: Number(opt('--port') || 8853), host: opt('--host') || '127.0.0.1', cors: (opt('--cors') || '').split(','), maxObject: Number(opt('--max-object')) || MAX_OBJECT, log: (m) => console.error(m) });
  console.log(`rclone bridge on ${b.url} for ${opt('--remote')}`);
  console.log(made ? `route (keep it private; shown once): ${b.route}` : 'route: mailbox:' + b.url + '#<your token>');
  const stop = () => b.close().then(() => process.exit(0)); process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
