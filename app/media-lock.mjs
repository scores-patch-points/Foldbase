// media-lock.mjs: a video or recording kept on this device, locked. It is sealed a piece at a time under a key of its own (keys/seg-figure/sealed.mjs), and the key is kept with the Foldbase's other secrets, so a password on the
// Foldbase is a password on its videos. Only the pieces that are watched are opened. media.mjs says where the pieces are put.
//   the head: { sealed: 1, n, box }     `box` is its name, type, size and the length of a piece, sealed too      the pieces: 0 to n - 1, each bound to its video and its place in it
// What somebody with the disk can still tell: how many pieces there are and how long the last is, so how large the video is.
import * as SEAL from './keys/seg-figure/sealed.mjs';
const te = new TextEncoder(), td = new TextDecoder();
export const PART = 1024 * 1024;   // typed gap: hand-set. What one request of a player asks for at most (media.mjs PIECE)
const HELD = 3;   // typed gap: pieces kept open, so that two requests in one piece open it once
const bound = (id, i) => `media|${id}|${i}`;
export const isLocked = (x) => !!x && x.sealed === 1;
/** what piece `i` is called in the browser's database, beside the head, which has the video's own id */
export const pieceAt = (id, i) => `${id}#${i}`;
/** the videos among the names of that database, without their pieces */
export const idsOf = (names) => names.filter((k) => !/#\d+$/.test(String(k)));   // regex-ok: this store's own names

/** seal `blob` with `key`, handing each piece to `put(i, bytes)`. -> the head, to be saved last: without it there is no video */
export async function lockUp(id, blob, key, put) {
  const n = Math.ceil(blob.size / PART);
  for (let i = 0; i < n; i++) await put(i, await SEAL.seal(new Uint8Array(await blob.slice(i * PART, (i + 1) * PART).arrayBuffer()), key, bound(id, i)));
  return { sealed: 1, n, box: await SEAL.seal(te.encode(JSON.stringify({ type: blob.type || '', name: blob.name || '', size: blob.size, step: PART })), key, bound(id, 'head')) };
}

/** the video, read as a file is (`size`, `type`, `name`, `slice(a, b)`, `arrayBuffer()`, `text()`), opening only what is asked for. `get(i)` -> a sealed piece. `whole()` -> an ordinary Blob, all of it opened */
export async function openLocked(id, head, key, get) {
  const gone = () => Object.assign(new Error('The key to this video is not on this device.'), { code: 'NO_KEY' }); if (!SEAL.isLive(key)) throw gone();
  const box = await SEAL.open(head.box, key, bound(id, 'head')); if (!box) throw gone();
  const { type, name, size, step } = JSON.parse(td.decode(box)), held = new Map();
  const piece = (i) => {
    let p = held.get(i); if (p) { held.delete(i); held.set(i, p); return p; }
    p = (async () => { const b = await get(i), open = b && await SEAL.open(b, key, bound(id, i)); if (!open || open.length !== Math.min(step, size - i * step)) throw new Error('A part of that video is missing.'); return open; })();
    held.set(i, p); p.catch(() => held.delete(i)); if (held.size > HELD) held.delete(held.keys().next().value); return p;
  };
  const read = async (a, b) => { const out = new Uint8Array(Math.max(0, b - a)); for (let i = Math.floor(a / step); i * step < b; i++) { const x = await piece(i), at = i * step; out.set(x.subarray(Math.max(0, a - at), Math.min(x.length, b - at)), Math.max(0, at - a)); } return out; };
  const at = (x, d) => (x === undefined ? d : x < 0 ? Math.max(0, size + x) : Math.min(size, x));   // as Blob.slice reads them
  const part = (a, b) => ({ size: Math.max(0, b - a), type, arrayBuffer: async () => (await read(a, b)).buffer, text: async () => td.decode(await read(a, b)) });
  return { ...part(0, size), name, locked: true, slice: (a, b) => part(at(a, 0), at(b, size)), whole: async () => { const parts = []; for (let i = 0; i * step < size; i++) parts.push(new Blob([await piece(i)])); return name ? new File(parts, name, { type }) : new Blob(parts, { type }); } };
}
