// site-list.mjs: files.txt, the list of every published file with its size and SHA-256, and the commit they came from. The Android app reads it to fetch
// only what changed, and to refuse a half-published site (android/README.md, "How it updates").
//   node tools/site-list.mjs <folder> [--out <file>]      of a folder that is about to be published (its commit is this checkout's HEAD)
//
//   foldbase-files 1
//   commit <id> <how many commits lead to it> <its date>
//   <kind> <sha-256> <bytes> <path>        app: part of the app   large: part of the app, and may wait for Wi-Fi   site: only the website's
//   end <how many files>
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { APP, shell } from './shell.mjs';

const LARGE = 400_000;   // typed gap: hand-set, in bytes. The size over which shell.mjs too treats a file as heavy

export function siteList(dir, { sha, n, at }) {
  const { core, later } = shell(), start = new Set(core), wait = new Set(later);
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/')).filter((p) => p !== 'files.txt').sort();
  const lines = files.map((p) => {
    if (/[\r\n]/.test(p)) throw new Error('a file name with a line break');   // regex-ok: file name
    const bytes = fs.readFileSync(path.join(dir, p));
    const app = p === 'version.json' || (!p.startsWith('test/') && !path.basename(p).startsWith('.') && fs.existsSync(path.join(APP, p)));
    // a file whose name starts with a dot is nothing the app reads, and a host may leave it out
    const kind = !app ? 'site' : wait.has(p) || (bytes.length > LARGE && !start.has(p)) ? 'large' : 'app';
    return `${kind} ${createHash('sha256').update(bytes).digest('hex')} ${bytes.length} ${p}`;
  });
  return `foldbase-files 1\ncommit ${sha} ${n} ${at}\n${lines.join('\n')}\nend ${lines.length}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const dir = process.argv[2], i = process.argv.indexOf('--out'), out = i > 0 ? process.argv[i + 1] : path.join(dir, 'files.txt');
  const git = (...a) => execFileSync('git', ['-C', APP, ...a], { encoding: 'utf8' }).trim();
  if (git('rev-parse', '--is-shallow-repository') === 'true') throw new Error('this checkout has only part of the history, so its commits cannot be counted (fetch-depth: 0)');
  fs.writeFileSync(out, siteList(dir, { sha: git('rev-parse', 'HEAD'), n: git('rev-list', '--count', 'HEAD'), at: git('log', '-1', '--format=%cI') }));
}
