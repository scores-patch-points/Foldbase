// relay-claims.mjs: who may remove from each box (box.mjs), kept on disk where a relay has one. A relay holds its objects in memory, so a restart empties it and devices put their copies back. The claim
// must outlive that: otherwise whoever holds a link and arrives first after a restart names themselves the keeper, and can erase what the others put back.
// One line per box, `<box> <public key>`, added when a box is first claimed and never rewritten: the first line for a box wins. It holds a fingerprint of a pass and a public key, nothing else.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LINE = /^([0-9a-f]{64}) ([0-9a-f]{64})$/;   // regex-ok: two ids
const MOST = 200_000;   // typed gap: hand-set. Past this many, new claims are kept in memory only, so that a flood of boxes cannot fill the disk

/** where the claims of a relay started from the command line are kept: <prefix>CLAIMS_FILE, else under the home folder. '' (or 0) keeps none. */
export function claimsFileFrom(env, port) {
  const v = env.EODB_CLAIMS_FILE;
  return v === '0' ? '' : v || path.join(os.homedir(), '.foldbase', `relay-claims-${port}.log`);
}

export function claimBook(file = '', { warn = console.warn } = {}) {
  const claims = new Map();
  let on = !!file;
  const off = (e) => { on = false; warn(`claims are kept in memory only (${e.message}): after a restart the first to claim a box holds it`); };
  if (on) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      for (const line of text.split('\n')) { const m = LINE.exec(line); if (m && !claims.has(m[1])) claims.set(m[1], m[2]); }   // a line cut off by a stop is not a claim
      fs.accessSync(text ? file : path.dirname(file), fs.constants.W_OK);   // can it be written. The file is made with the first claim: a relay nobody claims on leaves nothing behind
      if (text && !text.endsWith('\n')) fs.appendFileSync(file, '\n');
    } catch (e) { off(e); }
  }
  return {
    get: (box) => claims.get(box),
    has: (box) => claims.has(box),
    set(box, pub) {
      if (claims.has(box)) return;
      claims.set(box, pub);
      if (on && claims.size <= MOST) { try { fs.appendFileSync(file, `${box} ${pub}\n`, { mode: 0o600 }); } catch (e) { off(e); } }
    },
  };
}
