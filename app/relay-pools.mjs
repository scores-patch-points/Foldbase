// relay-pools.mjs: one person, one room. A relay gives room to boxes and cannot tell whose they are, so somebody with ten spaces had ten times the room. A device that belongs to a person proves it holds the
// person's POOL KEY (box.mjs poolSent), and every box it puts into that way is counted together. Devices that are merged hold one key, so merging brings no extra room.
// Once a box is in a pool it stays counted there, whoever puts into it and whether they say so or not. Only the box's keeper moves it to another pool (two devices of one person, merged later).
// WHAT THIS DOES NOT DO: a relay that lets anybody in cannot know that one person made two keys. What stands against that is what a new box costs (relay-work.mjs), `looseBytes` for boxes in no pool, and the owner key.
// WHAT IT TELLS THE RELAY: that these boxes belong to one person. It could not be told who, and sees no more of what is in them.
// Kept like the claims (relay-claims.mjs), one line for each box, `<box> <pool>`; the last line for a box stands.
import fs from 'node:fs';
import path from 'node:path';

const LINE = /^([0-9a-f]{64}) ([0-9a-f]{64})$/;   // regex-ok: two ids
const MOST = 200_000;   // typed gap: hand-set, as in relay-claims.mjs

export function poolBook(file = '', { warn = console.warn } = {}) {
  const of = new Map(), boxes = new Map(); let on = !!file, lines = 0;
  const off = (e) => { on = false; warn(`pools are kept in memory only (${e.message})`); };
  const put = (box, pool) => { const was = of.get(box); if (was) { boxes.get(was).delete(box); if (!boxes.get(was).size) boxes.delete(was); } of.set(box, pool); if (!boxes.has(pool)) boxes.set(pool, new Set()); boxes.get(pool).add(box); };
  if (on) try {
    fs.mkdirSync(path.dirname(file), { recursive: true }); let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    for (const line of text.split('\n')) { const m = LINE.exec(line); if (m) { put(m[1], m[2]); lines++; } }
    if (text && !text.endsWith('\n')) fs.appendFileSync(file, '\n');
  } catch (e) { off(e); }
  return {
    of: (box) => of.get(box) || null,
    boxes: (pool) => [...(boxes.get(pool) || [])],
    set(box, pool) { if (of.get(box) === pool) return; put(box, pool); if (on && lines < MOST) try { fs.appendFileSync(file, `${box} ${pool}\n`, { mode: 0o600 }); lines++; } catch (e) { off(e); } },
  };
}
