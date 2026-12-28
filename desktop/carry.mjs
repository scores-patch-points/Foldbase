// carry.mjs: programs made to run from a folder of their own, on a Mac that has none of them: each with every library it loads that is not macOS's own, pointed at one another by place, and signed again (ad hoc).
//   carry(['/path/ffmpeg', …], to) -> to/bin/<program>, to/lib/<library>
// Typed gaps: made on and for one processor kind (that of the Mac that packs); what a library opens by name while running (a font, a plug-in) is not found by reading it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const system = (p) => p.startsWith('/usr/lib/') || p.startsWith('/System/');
/** what a Mach-O file loads, as it names them */
const loads = (file) => run('otool', ['-L', file]).split('\n').slice(1).map((l) => l.trim().split(' (')[0]).filter(Boolean);
const rpaths = (file) => { const l = run('otool', ['-l', file]).split('\n'), out = []; l.forEach((x, i) => { if (x.trim() === 'cmd LC_RPATH') { const p = l[i + 2].trim(); out.push(p.slice(5, p.lastIndexOf(' ('))); } }); return out; };

/** where a named library is, seen from the file that names it */
function find(name, from) {
  const here = (p) => p.replace('@loader_path', path.dirname(from)).replace('@executable_path', path.dirname(from));
  const tries = name.startsWith('@rpath/') ? [...rpaths(from), '@loader_path', '@loader_path/../lib', '/opt/homebrew/lib', '/usr/local/lib'].map((r) => here(path.join(r, name.slice(7)))) : [here(name)];
  const at = tries.find((p) => fs.existsSync(p)); if (!at) throw new Error(`${path.basename(from)} loads ${name}, which was not found`);
  return fs.realpathSync(at);
}

export function carry(programs, to) {
  const bin = path.join(to, 'bin'), lib = path.join(to, 'lib'); fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(lib, { recursive: true });
  const done = new Map(), queue = [];   // original -> where it was put
  const put = (from, dir) => { if (done.has(from)) return done.get(from); let name = path.basename(from); while ([...done.values()].some((p) => path.basename(p) === name && path.dirname(p) === dir)) name = `_${name}`; const at = path.join(dir, name); fs.copyFileSync(from, at); fs.chmodSync(at, 0o755); done.set(from, at); queue.push([from, at, dir === bin]); return at; };
  for (const p of programs) put(fs.realpathSync(p), bin);
  while (queue.length) {
    const [from, at, program] = queue.shift(), changes = [];
    for (const name of loads(from)) {
      if (system(name)) continue; const real = find(name, from); if (real === from) continue;   // a library names itself first
      changes.push('-change', name, `@loader_path/${program ? '../lib/' : ''}${path.basename(put(real, lib))}`);
    }
    if (!program) changes.push('-id', `@loader_path/${path.basename(at)}`);
    if (changes.length) run('install_name_tool', [...changes, at]);
    run('codesign', ['--force', '--sign', '-', at]);
  }
  return { programs: programs.length, libraries: done.size - programs.length, bytes: [...done.values()].reduce((n, p) => n + fs.statSync(p).size, 0) };
}
