// space-file.mjs: a space as ONE sealed file, passed by hand: a USB stick, AirDrop, email (the route `file:`). It holds what a blind relay would
// hold for the space, sealed objects by name, written end to end. As on a relay, names and sizes can be seen and nothing else. The engine seals,
// and checks what comes out exactly as it checks what comes off a relay; this file only packs and unpacks.
//
// Layout:  "FOLDBASE-SEALED/1\n"   then each object [u16 name length][name][u32 length][bytes]   then [u16 0][u32 how many objects]
// Two names are not objects of the space:
//   @list   what is in the file, sealed under the space key, so that a part taken out is noticed
//   @link   only if a password was given: a share link locked with it (link.mjs), so a device that is not linked yet can open the file
import { PharosError } from './vendor/pharos/core.mjs';
import { sealedCarrier } from './net.mjs';
import { sealLink, openSealed } from './keys/ins-figure/link.mjs';

export const EXTENSION = '.foldbase';
const MAGIC = 'FOLDBASE-SEALED/1\n', LIST = 'eodb-hand-list/1';
const te = new TextEncoder(), td = new TextDecoder();
const bad = (why) => new PharosError('BAD_FILE', why);
const CUT = 'this file is cut off or damaged: copy it again';
const u16 = (n) => new Uint8Array([n >>> 8, n & 255]);
const u32 = (n) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const num = (b) => b.reduce((n, x) => n * 256 + x, 0);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// A file comes from outside, and nothing in it is known to be good until it is opened. So there are ceilings on what its layout may ask this device
// to hold (typed gap: hand-set). No file is written that would be refused here.
export const FILE_LIMITS = { objects: 200000, name: 200, object: 256 * 1024 * 1024, list: 32 * 1024 * 1024, link: 64 * 1024 };
const roomFor = (name) => (name === '@link' ? FILE_LIMITS.link : name === '@list' ? FILE_LIMITS.list : FILE_LIMITS.object);
const TOO_MUCH = 'this file holds more than can be opened here';

/** the three route calls over objects held in memory: what a file being made is written into */
export function memoryObjects(objects = new Map()) {
  return {
    objects,
    list: async () => [...objects.keys()].filter((n) => !n.startsWith('@')),
    get: async (name) => objects.get(name) || null,
    async putNew(name, bytes) {
      const had = objects.get(name);
      if (had) { if (same(had, bytes)) return; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); }
      objects.set(name, bytes);
    },
  };
}

/** the objects (Map name -> bytes) as one file */
export function writeSpaceFile(objects) {
  if (objects.size > FILE_LIMITS.objects) throw bad('this space is too large to move by file');
  const parts = [te.encode(MAGIC)];
  for (const [name, bytes] of objects) { const n = te.encode(name); if (bytes.length > roomFor(name)) throw bad('this space holds something too large to move by file'); parts.push(u16(n.length), n, u32(bytes.length), bytes); }
  parts.push(u16(0), u32(objects.size));
  return new Blob(parts, { type: 'application/octet-stream' });
}

/** open a file (a Blob, a File or bytes). Its whole layout is checked before anything is taken from it; contents are read only when asked for,
 *  so a large file is never held twice. -> { names, locked, carrier } */
export async function readSpaceFile(source) {
  const blob = source instanceof Blob ? source : new Blob([source]);
  const read = async (at, n) => { if (at + n > blob.size) throw bad(CUT); return new Uint8Array(await blob.slice(at, at + n).arrayBuffer()); };
  if (blob.size < MAGIC.length || td.decode(await read(0, MAGIC.length)) !== MAGIC) throw bad('this is not a Foldbase file');
  const where = new Map(); let o = MAGIC.length;
  for (;;) {
    const n = num(await read(o, 2)); o += 2; if (!n) break;
    if (n > FILE_LIMITS.name || where.size >= FILE_LIMITS.objects) throw bad(TOO_MUCH);
    const name = td.decode(await read(o, n)); o += n;
    const length = num(await read(o, 4)); o += 4;
    if (o + length > blob.size || where.has(name)) throw bad(CUT);
    if (length > roomFor(name)) throw bad(TOO_MUCH);
    where.set(name, [o, length]); o += length;
  }
  if (num(await read(o, 4)) !== where.size || o + 4 !== blob.size) throw bad(CUT);
  const names = [...where.keys()].filter((n) => !n.startsWith('@'));
  return {
    names, locked: where.has('@link'),
    carrier: {
      list: async () => names,
      get: async (name) => (where.has(name) ? read(...where.get(name)) : null),
      putNew: async () => { throw bad('a file passed by hand is not written into'); },
    },
  };
}

/** write what the file holds, sealed. `aside` names the parts sealed under an earlier key, which a device that never held it cannot open. */
export async function sealList(objects, key, aside = []) {
  const names = [...objects.keys()].filter((n) => !n.startsWith('@'));
  await sealedCarrier(memoryObjects(objects), key, { aad: LIST }).putNew('@list', te.encode(JSON.stringify({ names, aside })));
}
/** -> { names, aside }, or null if there is none that this key opens */
export async function openList(carrier, key) {
  const bytes = await sealedCarrier(carrier, key, { aad: LIST }).get('@list'); if (!bytes) return null;
  try { const l = JSON.parse(td.decode(bytes)); return Array.isArray(l.names) && Array.isArray(l.aside) ? l : null; } catch (e) { return null; }
}

export const linkOf = async (bytes, password) => openSealed(td.decode(bytes), password);
export const lockLink = async (link, password) => te.encode(await sealLink(link, password));
/** the share link a file carries for a device not linked yet; needs the password it was given */
export async function openFileLink(source, password) {
  const f = await readSpaceFile(source);
  if (!f.locked) throw new PharosError('NOT_FOR_NEW', 'this file opens only on a device already linked to the space');
  return openSealed(td.decode(await f.carrier.get('@link')), password);
}
