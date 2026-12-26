// restore.mjs: the Mac is gone. A sealed copy of the vault's folder (recovery.json and pieces/) and the recovery key give the pieces back, on any computer with Node.
//   node desktop/vault/restore.mjs <copy> <new empty folder>       the recovery key is asked for, not given on the command line
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromRecovery, openRecovery } from './lock.mjs';
import { openPieces, readJson } from './pieces.mjs';

export async function openCopy(copy, recoveryKey) {
  const rec = await readJson(path.join(copy, 'recovery.json')), secret = await fromRecovery(recoveryKey), key = rec && secret && await openRecovery(secret, rec);
  if (!key) throw new Error('That recovery key does not open this copy.');
  return openPieces(path.join(copy, 'pieces'), key);
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const [copy, to] = process.argv.slice(2); if (!copy || !to) throw new Error('Say where the copy is, and a new folder to put it in.');
    process.stderr.write('Recovery key: '); const tty = process.stdin.isTTY; if (tty) process.stdin.setRawMode(true);
    let typed = ''; for await (const b of process.stdin) { const s = b.toString('utf8'); if (s.includes('\u0003')) process.exit(1); typed += s; if (/[\r\n\u0004]/.test(s)) break; }   // regex-ok: a line end
    if (tty) process.stdin.setRawMode(false); process.stderr.write('\n');
    const p = await openCopy(copy, typed.trim()); fs.mkdirSync(to, { mode: 0o700 }); let n = 0;
    for (const name of p.names()) if (!name.startsWith('\u0000')) { fs.writeFileSync(path.join(to, `${encodeURIComponent(name).slice(0, 200)}-${++n}`), await p.get(name), { mode: 0o600, flag: 'wx' }); }
    console.log(`${n} opened${p.odd() ? `, ${p.odd()} did not open` : ''}.`); process.exit(0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
