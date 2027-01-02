#!/usr/bin/env node
// box-phr.mjs: the terminal's box (app/term-box.sh) kept in one .phr file: everything installed in it, every piece of bytes once and packed small, shown to the box as an ordinary folder.
//   node box-phr.mjs <box>     opens <box>/box.phr at <box>/inside and stays; the first time it makes the file, out of what is in <box>/inside already. "ready" is printed once it is open
// term-box.sh starts it, in a sandbox of its own (it reaches <box> and this computer's own ports, no more). It goes away by itself when nothing in the box has run for a while: what is in use, the system does not let it put away.
// <box>/box.key opens the file and lies beside it: it keeps a copy of box.phr alone from being read, not one of the whole folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { backup, show } from './seal-drive.mjs';

const EVERY = Number(process.argv[3]) || 300000;   // typed gap: how often it tries to put the folder away
const box = fs.realpathSync(process.argv[2]), at = path.join(box, 'inside'), file = path.join(box, 'box.phr'), keyAt = path.join(box, 'box.key'), pidAt = path.join(box, 'open.pid');
const say = (l) => console.error(`${new Date().toISOString()} ${l}`);

if (!fs.existsSync(file)) {
  const made = path.join(box, 'new.phr'); for (const f of [made, `${made}.journal`]) fs.rmSync(f, { force: true, recursive: true });
  fs.writeFileSync(keyAt, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); fs.mkdirSync(at, { recursive: true });
  const r = await backup(at, made, fs.readFileSync(keyAt, 'utf8'));
  if (r.errors.length) throw new Error(`not everything could be taken in, so the folder stays as it is: ${r.errors.join('; ')}`);
  fs.renameSync(made, file); fs.rmSync(at, { recursive: true, force: true });   // every piece was read back
}
const d = await show(file, at, fs.readFileSync(keyAt, 'utf8'), { tell: say });
fs.writeFileSync(pidAt, String(process.pid), { mode: 0o600 }); console.log('ready');

let going = false;
const away = async (why) => { if (going) return; going = true; try { await d.close(); } catch (e) { going = false; if (why) say(`still in use: ${e.message}`); return; } fs.rmSync(pidAt, { force: true }); process.exit(0); };
setInterval(() => away(''), EVERY);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => away(s));
