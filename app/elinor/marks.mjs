#!/usr/bin/env node
// marks.mjs: a "That's wrong" mark becomes a kept test. The courier leaves each mark's words in <desk>/marks; this hands each one, once, to a command that keeps tests, and notes that it was taken.
//   node app/elinor/marks.mjs <desk folder> -- <command> [its own arguments]
// The command is run once for each mark with  --said "<what was said to her>"  [--reply "<what she replied>"]  [--right "<what was right>"]  added, and must end with 0 when the test is kept.
// (Elinor's improvement run takes exactly these: its `night.sh mark`.) A mark the command did not keep stays, and is offered again next time. Her reply is left out when it quoted an item of the space.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** exportMarks({ dir, command, run }) → [{ id, kept, said, why }]: every mark not yet taken, in the order the files are named */
export function exportMarks({ dir, command, run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 900000 }) }) {
  const at = path.join(dir, 'marks'), out = [];
  let files = []; try { files = fs.readdirSync(at).filter((f) => f.endsWith('.json')).sort(); } catch { /* no mark yet */ }
  for (const f of files) {
    const done = path.join(at, f.replace(/\.json$/, '.done')); if (fs.existsSync(done)) continue;   // regex-ok: a file's ending
    let m; try { m = JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')); } catch { out.push({ id: f, kept: false, why: 'not a mark I can read' }); continue; }
    if (!m.said) { out.push({ id: m.id, kept: false, why: 'nothing was said in it' }); continue; }
    const r = run(command[0], [...command.slice(1), '--said', m.said, ...(m.reply ? ['--reply', m.reply] : []), ...(m.right ? ['--right', m.right] : [])]);
    const last = String(r.stdout || '').trim().split('\n').filter(Boolean).at(-1) || String(r.stderr || r.error?.message || '').trim().split('\n').at(-1) || '';
    if (r.status === 0) fs.writeFileSync(done, JSON.stringify({ id: m.id, said: last }), { mode: 0o600 });
    out.push({ id: m.id, kept: r.status === 0, said: m.said, why: last });
  }
  return out;
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--'), dir = process.argv[2], command = i > 0 ? process.argv.slice(i + 1) : [];
  if (!dir || dir === '--' || !command.length) { console.error('node app/elinor/marks.mjs <desk folder> -- <command that keeps a test> [its arguments]'); process.exit(2); }
  const res = exportMarks({ dir: path.resolve(dir), command });
  for (const r of res) console.log(`${r.kept ? 'kept' : 'NOT kept'}: ${r.said ?? r.id}${r.why ? ` (${r.why})` : ''}`);
  if (!res.length) console.log('no new marks');
  process.exit(res.some((r) => !r.kept) ? 1 : 0);
}
