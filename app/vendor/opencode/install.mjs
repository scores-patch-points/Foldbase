#!/usr/bin/env node
// install.mjs: put a copy of the OpenCode server where the app looks for one when nothing is running (app/vendor/opencode/bin/opencode).
//
//   node app/vendor/opencode/install.mjs --from /path/to/opencode     copy one you already have
//   node app/vendor/opencode/install.mjs --from https://…/opencode    download one
//   node app/vendor/opencode/install.mjs --check                      is there a usable one, and which version
//
// It is not in git on purpose: about 200 MB, per platform, and a stale copy is worse than none. Nothing here checks a signature, so
// take the binary from a source you trust. What it does check is that the copy runs and prints a version — that is the one thing a
// fallback has to be able to do.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT = path.join(HERE, 'bin', 'opencode');

const args = process.argv.slice(2);
/** --name value, the last one wins */
const opt = (name, fallback = '') => {
  const at = args.lastIndexOf('--' + name);
  if (at < 0) return fallback;
  const v = args[at + 1];
  return v && !v.startsWith('--') ? v : '';
};
const has = (name) => args.includes('--' + name);

const say = (s) => console.log(s);
const fail = (s) => { console.error(s); process.exit(1); };

/** what a binary says about itself: its version line, or why it will not run */
function versionOf(file) {
  const r = spawnSync(file, ['--version'], { encoding: 'utf8', timeout: 20000 });
  if (r.error) return { ok: false, why: r.error.message };
  if (r.status !== 0) return { ok: false, why: (r.stderr || r.stdout || '').trim().split('\n').pop() || 'exit ' + r.status };
  const line = (r.stdout || '').trim().split('\n').pop().trim();
  return line ? { ok: true, version: line } : { ok: false, why: 'it printed no version' };
}

const target = path.resolve(opt('to', DEFAULT));

if (has('check')) {
  if (!fs.existsSync(target)) fail(`no copy at ${target}: serve.mjs will find a server already running here, else say there is none.\nPut one there with: node app/vendor/opencode/install.mjs --from <path or url>`);
  const v = versionOf(target);
  if (!v.ok) fail(`the copy at ${target} will not run: ${v.why}`);
  say(`${target} — ${v.version}`);
  process.exit(0);
}

const from = opt('from') || (args[0] && !args[0].startsWith('--') ? args[0] : '');
if (!from) fail('name the copy to install: --from <path or https url>. Nothing is fetched by itself: a binary this large is worth choosing.');

fs.mkdirSync(path.dirname(target), { recursive: true });
const tmp = path.join(os.tmpdir(), `opencode-install-${process.pid}`);

if (/^https?:\/\//i.test(from)) {
  if (!/^https:/i.test(from)) fail(`${from} is not https: a binary is not worth fetching in the clear`);
  say(`fetching ${from}`);
  const r = await fetch(from);
  if (!r.ok) fail(`${from} answered ${r.status}`);
  const total = Number(r.headers.get('content-length') || 0);
  const parts = [];
  let got = 0, last = 0;
  for await (const chunk of r.body) {
    parts.push(chunk); got += chunk.length;
    if (total && got - last > 20 * 1024 * 1024) { last = got; say(`  ${Math.round((got / total) * 100)}%`); }
  }
  fs.writeFileSync(tmp, Buffer.concat(parts), { mode: 0o755 });
  if (total && got !== total) fail(`${from} stopped at ${got} of ${total} bytes`);
} else {
  const src = path.resolve(from);
  if (!fs.existsSync(src)) fail(`there is nothing at ${src}`);
  say(`copying ${src}`);
  fs.copyFileSync(src, tmp);
}
fs.chmodSync(tmp, 0o755);

const v = versionOf(tmp);
if (!v.ok) { fs.rmSync(tmp, { force: true }); fail(`what was given does not run as an OpenCode server: ${v.why}`); }

try {
  if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  fs.renameSync(tmp, target);                                  // same folder as its home: a rename, so nothing is half-written
} catch (e) {
  try { fs.copyFileSync(tmp, target); fs.chmodSync(target, 0o755); fs.rmSync(tmp, { force: true }); }
  catch (e2) { fs.rmSync(tmp, { force: true }); fail(`could not put it at ${target}: ${e2.message}`); }
}
say(`${target} — ${v.version}`);
say('serve.mjs will start it when nothing else answers on this computer. Set EODB_OPENCODE_BIN to use a copy somewhere else.');
