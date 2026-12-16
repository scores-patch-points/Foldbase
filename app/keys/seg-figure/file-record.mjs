// file-record.mjs: a file's content key lives in a small record of its own, so that removing the record is what deletes the file (SEG·Figure).
//
//   at a place   blob/...   the file, or its pieces and the list of them, each sealed under F: 32 random bytes made for this one file
//                key/...    the record: F, sealed under a key made from the file's hash and the space key, or the space's era key once there is one
//
// F is nowhere else at the place. Remove the record and what is left there opens for nobody who did not already hold F, a holder of the space key included, whether or not the place will let the file's own objects
// go. That is why the record is a `key/` name: it is the one kind of object a relay removes when it is asked.
//
// When the space's era changes (keys/rec-pattern/eras.mjs) the record is made again under the new era's key and the old one is removed: the record is rewritten, the file is not touched.
//
// WHAT IT DOES NOT DO, said so it is not assumed. A copy of the record taken before it was removed still gives F to whoever holds the key it was under. Whoever opened the file, or was sent a link to it, has F. A place
// can keep what it was asked to remove. Each place holds a record of its own, so each has to be asked. A file written before this has no record and opens as it always did, and cannot be shredded this way; nor can
// one at a place that cannot remove anything, which is given no record (engine.mjs), or one on its way to a phone or a browser that is connected now.
import { spaceIdOf } from '../rec-pattern/eras.mjs';
import { sha256 } from '../../vendor/pharos/core.mjs';

const te = new TextEncoder();
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from({ length: h.length >> 1 }, (_, i) => parseInt(h.slice(2 * i, 2 * i + 2), 16));

/** the name of the record of file `hash` under space key `keyHex`: as of era `n`, or with none */
export const recordName = (keyHex, hash, n = null) => `key/${hex(sha256(te.encode(`eodb-file-record/1|${keyHex}|${hash}|${n === null ? '' : n}`)))}`;

/**
 *  eras()                       the eras held: [[space id, number, key, when]] (eras.mjs)
 *  fileKeyHex(keyHex, hash)     net.mjs deriveFileKeyHex: what a record is sealed under, and what a file from before records is sealed under
 *  importKey(hex)               net.mjs
 *  sealed(raw, key)             a carrier that seals what is put through it under `key`, as a record
 *  local                        { get(hash), put(hash, hex), drop(hash) }: this device's own memory of F, so that one file has one F on every place it goes to
 */
export function fileRecords({ eras, fileKeyHex, importKey, sealed, local }) {
  /** where a file's record may be, newest first: [{ name, under }], `under` the key it is sealed with */
  const spots = async (keyHex, hash) => {
    const s = spaceIdOf(keyHex), own = eras().filter((e) => e[0] === s).sort((x, y) => y[1] - x[1]);
    return [...await Promise.all(own.map(async (e) => ({ name: recordName(keyHex, hash, e[1]), under: await fileKeyHex(e[2], hash) }))), { name: recordName(keyHex, hash), under: await fileKeyHex(keyHex, hash) }];
  };
  const readAt = async (raw, spot) => {
    const got = await (await sealed(raw, await importKey(spot.under))).get(spot.name);
    return got && got.length === 32 ? hex(got) : null;
  };
  // `listed`, where the caller has the place's listing: a record that is not in it is not asked for
  async function read(raw, keyHex, hash, listed = null) {
    for (const spot of await spots(keyHex, hash)) {
      if (listed && !listed.has(spot.name)) continue;
      const f = await readAt(raw, spot); if (f) return f;
    }
    return null;
  }
  return {
    /** the key to seal a file under as it goes to a place: the one already recorded there, else this device's for the file, else a new one. It is recorded there before anything is sealed under it. */
    async forSending(raw, keyHex, hash, listed = null) {
      let f = await read(raw, keyHex, hash, listed);
      if (!f) {
        f = (await local.get(hash)) || hex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
        const [first] = await spots(keyHex, hash);
        try { await (await sealed(raw, await importKey(first.under))).putNew(first.name, unhex(f)); }
        catch (e) { if (!(e && e.status === 409)) throw e; f = await readAt(raw, first); if (!f) throw e; }   // another device recorded its key first: that is the file's key here
      }
      await local.put(hash, f);
      return importKey(f);
    },
    /** the keys to read a file from a place with: { key, ring }. The recorded one, this device's own, and the one a file from before records is under. */
    async forReading(raw, keyHex, hash, listed = null) {
      let there = null; try { there = await read(raw, keyHex, hash, listed); } catch (e) { /* the place is away, or will not say: what is held here is tried */ }
      const all = [...new Set([there, await local.get(hash), await fileKeyHex(keyHex, hash)].filter(Boolean))];
      const keys = await Promise.all(all.map((h) => importKey(h)));
      return { key: keys[0], ring: keys.slice(1) };
    },
    /** what a link to this one file at one place carries: the key recorded for it there, or the older key where there is no record */
    async forLink(raw, keyHex, hash) {
      return (raw && (await read(raw, keyHex, hash))) || fileKeyHex(keyHex, hash);
    },
    /** every name a file's record may have at a place, under space key `keyHex`: for finding one in a listing */
    names: (keyHex, hash) => { const s = spaceIdOf(keyHex); return [...eras().filter((e) => e[0] === s).map((e) => recordName(keyHex, hash, e[1])), recordName(keyHex, hash)]; },
    /** remove a file's record from a place, under every name it may have */
    async remove(raw, keyHex, hash) {
      for (const spot of await spots(keyHex, hash)) await raw.del(spot.name);
    },
    forget: (hash) => local.drop(hash),
    /** after a change of era: each of these files that has a record under an earlier key gets one under the newest, and then loses the earlier. The new one is put first, so a stop between the two loses nothing. */
    async rewrap(raw, keyHex, hashes, listed) {
      let moved = 0;
      for (const hash of hashes) {
        const [newest, ...older] = await spots(keyHex, hash);
        for (const spot of older) {
          if (!listed.has(spot.name)) continue;
          if (!listed.has(newest.name)) {
            const f = await readAt(raw, spot); if (!f) continue;
            try { await (await sealed(raw, await importKey(newest.under))).putNew(newest.name, unhex(f)); } catch (e) { if (!(e && e.status === 409)) throw e; }
          }
          if (!(await readAt(raw, newest))) continue;
          await raw.del(spot.name); moved++;
        }
      }
      return moved;
    },
  };
}
