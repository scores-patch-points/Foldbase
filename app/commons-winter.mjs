// commons-winter.mjs: how much a winter store takes. A node holds sealed pieces for accounts it does not belong to (mailbox.mjs --winter), and how many follows
// from what its own disk does, not from a typed limit per sender.
//   reserve  the most this computer's own use has taken from the free space between two looks, over the DMD window of those falls (commons-dmd.mjs). What the
//            store itself writes is not counted as the computer's use. While no window reproduces the whole (the use changed), the largest fall seen.
//   room     the free space beyond the reserve. Never more than the ceiling its owner gave: that is their consent, not a level to be measured.
// Until there are enough looks to know the computer's own use, nothing is taken. As it fills, the mailbox asks each stranger for more work (relay-work.mjs),
// which is the trace every sender reads.
// TYPED GAPS: a look a minute; a single write larger than the reserve between two looks is not foreseen; looks are kept on this computer only.
import fs from 'node:fs';
import path from 'node:path';
import { dmdValue } from './commons-dmd.mjs';

export const LOOK_MS = 60_000, LOOKS = 4096;   // the second bounds memory
const most = (xs) => xs.reduce((a, b) => Math.max(a, b), 0);

/** the falls in free space that were the computer's own: looks are [{ free, held }], oldest first */
export const fallsOf = (looks) => looks.slice(1).map((l, i) => Math.max(0, looks[i].free - l.free - (l.held - looks[i].held)));

/** what these looks leave for others: { state: 'unknown' | 'measured' | 'changed', reserve, room } in bytes */
export function roomOf(looks, ceiling) {
  const falls = fallsOf(looks), w = dmdValue(falls, most, { frame: 'how much this computer takes between looks' });
  if (w.gap === 'insufficient_history') return { state: 'unknown', reserve: null, room: 0 };
  const reserve = w.window ? w.value : most(falls), { free, held } = looks[looks.length - 1];
  return { state: w.window ? 'measured' : 'changed', reserve, room: Math.max(0, Math.min(ceiling, held + free - reserve)) };
}

/** a winter store's quota: look() once a minute, quota() for the mailbox. `held` is what the store holds now */
export function winter({ datadir, ceiling, held, everyMs = LOOK_MS, statfs = fs.statfsSync }) {
  const file = path.join(datadir, 'looks.json');
  let looks = [];
  try { looks = JSON.parse(fs.readFileSync(file, 'utf8')).filter((l) => Number.isFinite(l.free) && Number.isFinite(l.held)); } catch { /* none yet, or unreadable: learn again */ }
  const look = () => {
    try {
      const s = statfs(datadir);
      looks.push({ free: Number(s.bavail) * Number(s.bsize), held: held() }); looks = looks.slice(-LOOKS);
      fs.writeFileSync(file, JSON.stringify(looks), { mode: 0o600 });
    } catch { looks = []; }   // a disk that cannot be read: take nothing
    return state();
  };
  const state = () => (looks.length ? roomOf(looks, ceiling) : { state: 'unknown', reserve: null, room: 0 });
  look();
  const timer = setInterval(look, everyMs); timer.unref?.();
  return { look, state, quota: () => state().room, stop: () => clearInterval(timer) };
}
