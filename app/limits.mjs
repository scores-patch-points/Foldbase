// limits.mjs: how much a blind relay will hold, so that nobody can fill one by starting boxes and putting junk in them. Used by relay.mjs (and serve.mjs, which uses it).
//
// A relay holds sealed bytes and cannot tell a real space from junk. So it limits what any ONE box can take (bytes and objects), how many boxes there can be, how much the whole relay
// holds, and how many pairing drops wait at once. It can also let a box that nobody has touched for a long time go: a device that still has the space puts it back on its next sync (the
// engine repairs a route that fell behind), so nothing is lost that a device still holds.
//
// A refusal is 507, never 413. The route client reads 413 as "that piece is too big, send smaller ones", and a full box would then be fed ever smaller pieces.
//
// TYPED GAP: the defaults are our guesses, not measured against real use. An operator sets them from their own disk and traffic (see fromVars for the names); 0 turns a limit off.
// On their own these do not stop a relay that anyone may start boxes on from being filled to them. Two things do more: a price in work for new boxes and large puts (relay-work.mjs), and the owner key
// (box.mjs: only its holder starts a box), which stops it completely.
export const MB = 1024 * 1024, DAY = 24 * 60 * 60 * 1000;
export const DEFAULTS = { boxBytes: 512 * MB, boxObjects: 50_000, boxes: 1000, totalBytes: 0, pairs: 10_000, idleMs: 0,
  poolBytes: 0,    // what all the boxes of one person may hold together (relay-pools.mjs). 0: no limit but each box's own
  looseBytes: 0 };   // what a box in nobody's pool may hold. 0: as any box, which is what an app from before pools needs

/**
 * THE TWO LANES (bulk-lane.mjs), and every number of theirs. Small things go everywhere. Large file pieces go only to storage the person owns, with no limit on how much. What the shared places take of files is bounded
 * where it is sent (engine.mjs sendBlobs) and where it arrives (mayPut below, in relay.mjs, the Worker and the mailbox server), because a changed app can ignore the first.
 * The bound is on what a space has there in all, so a million small pieces meet it as one large file does.
 */
export const LANES = Object.freeze({
  sharedFile: 25 * MB,       // hand-set: a file over this asks where it should live
  sharedSpace: 256 * MB,     // derived: half of what a relay gives one space (DEFAULTS.boxBytes * fileShare). Past it, every further file is big, whatever its size
  fileShare: 0.5,            // hand-set: the part of a space's room, and of a whole shared place, that files may take. The rest is always there for records
  piece: 4 * MB,             // from Google's documentation (a file sent in one request is 5 MB or less), not measured: one size for every place, so a copy moves between places as it is
  mostPieces: 8_000_000,     // hand-set: 32 TB in one file. An index entry that claims more is not believed
  ownKey: 64 * MB,           // hand-set: a file this large has a key of its own; smaller ones share one
  filesPerKey: 500,          // hand-set: so 400,000 photos need 800 key objects at the shared places and not 400,000
  journalEvery: 8,           // hand-set: pieces sent again at most, after a break
  viewWhole: 64 * MB,        // hand-set: a picture up to this size is shown from where it lives when it is opened
  saveInMemory: 512 * MB,    // hand-set: the largest file a browser that cannot write to a chosen file is asked to put together in memory
  addAtOnce: 16,             // hand-set: files of one batch that are in the queue at a time (the rest wait on the person's disk)
  heldPieces: 4,             // hand-set: pieces of an open file kept in memory (16 MB)
  quietWait: 30_000,         // hand-set: the longest a piece waits for the small lane to finish, so that a place that hangs does not stop large files for good
  worthStopping: 2_000,      // hand-set: a piece with more than this left to go is stopped when a small change is made; a shorter one is let finish
  slowPiece: 8_000,          // hand-set: a piece slower than this (about 4 Mbit/s) means a slow connection
  share: 0.8, slowShare: 0.5,   // hand-set: the part of the time large files use the connection, and on a slow one
  // BIG FOLDERS (big-folder.mjs): a file on its own is an entry of the shared log, about 3.5 KB of memory on EVERY device of the space (measured, tools/big-data/scale.mjs); a big folder is one entry whatever is in it
  looseFiles: 5_000,         // guess: past this many files on their own (about 18 MB on each device), more are offered a big folder. What a small phone can spare is not measured
  folderBatch: 1_000,        // guess: this many added at once are offered a big folder
  pageFiles: 1_000,          // guess: files in one part of a folder's list. A part is what is fetched to show a screen of it (about 100 KB)
  heldPages: 8,              // guess: parts of a list kept in memory
  commitFiles: 500, commitMs: 60_000,   // guess: a list is written after this many new files, or this long; what a break can cost
  shownFiles: 200,           // guess: rows drawn at once
  volume: 4_096,             // guess: pieces under one name at a place (16 GB), so that asking what is there is never one endless list
  reserve: 64,               // guess: numbers set aside before they are used, so that a break never uses one twice
  padIndex: 32 * 1024,       // guess: parts of a list are filled up to a multiple of this, so their size says little
  mostFolderFiles: 5_000_000,   // guess: files in one big folder from one device; past it, start another. The table of parts is then about 600 KB
  folderSay: 60 * 60 * 1000,    // guess: the shared entry says how much is in the folder at most this often
  mostShelves: 64,           // guess: devices that write in one big folder. More in the log are not believed
  retry: [2_000, 10_000, 60_000, 600_000],   // hand-set: waits after a place did not answer
  keepFree: 5 * 1024 * MB,   // hand-set: what a home server or a kept-on-this-device copy leaves free on the disk
});
/** what anyone who is not the box's keeper may fill of it: a view-only link opens the box for adding too, and the rest stays for the device that made the space (keys/def-ground/box.mjs). Hand-set. */
export const OTHERS_SHARE = 0.8;
/** is this the name of a file's object? (`blob/`, or `b1/` where the place has an account: net.mjs) */
export const isFileObject = (name) => typeof name === 'string' && (name.startsWith('blob/') || name.startsWith('b1/'));

export const FULL_BOX = 'this space has used all the room this relay gives one space';
export const FULL_POOL = 'you have used all your shared space here. Connect storage of your own for more';
export const FULL_LOOSE = 'this space is in nobody\u2019s pool, and has used what such a space is given here';
export const FULL_RELAY = 'this relay is full';

const num = (v, d) => { if (v === undefined || v === null || v === '') return d; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
/** the limits to use: what was given, over the defaults. Anything that is not a number of zero or more is ignored, so a typo never switches a limit off. */
export const limits = (given = {}, defaults = DEFAULTS) => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, num(given[k], num(defaults[k], DEFAULTS[k]))]));

/** the limits named in environment variables or Worker variables: <prefix>BOX_MB, MAX_BOXES, RELAY_MB, BOX_OBJECTS, MAX_PAIRS, IDLE_DAYS, POOL_MB, LOOSE_MB (EODB_ for relay.mjs and serve.mjs, none for the Worker) */
export function fromVars(vars = {}, prefix = '') {
  const get = (k) => vars[prefix + k], scale = (v, unit) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v) * unit);
  return { boxBytes: scale(get('BOX_MB'), MB), boxes: get('MAX_BOXES'), totalBytes: scale(get('RELAY_MB'), MB), boxObjects: get('BOX_OBJECTS'), pairs: get('MAX_PAIRS'), idleMs: scale(get('IDLE_DAYS'), DAY), poolBytes: scale(get('POOL_MB'), MB), looseBytes: scale(get('LOOSE_MB'), MB) };
}

/**
 * may this put go in? `use` is what the box holds now ({ bytes, objects }), `isNew` whether the box has nothing yet, `boxes` and `total` what the whole relay holds.
 * `file`: it is a file's object, and files stop at their share of the box and of the relay, so that they never crowd out records. A box that calls its files records is still held to the box's own limits.
 * `others`: the box has a keeper, and this put does not carry its claim.
 * `pool`: what all the boxes of this person hold together, or null for a box in nobody's pool.
 * Null when it may, else the refusal. Putting the same object again is no put: ask only for objects that are not there.
 */
export function mayPut(L, { size, use, isNew, boxes, total, file = false, others = false, pool = null }) {
  const part = file ? LANES.fileShare : 1, own = others ? Math.min(part, OTHERS_SHARE) : part;
  if (isNew && L.boxes && boxes >= L.boxes) return { status: 507, why: FULL_RELAY };
  if (L.totalBytes && total + size > L.totalBytes * part) return { status: 507, why: FULL_RELAY };
  if (L.boxBytes && use.bytes + size > L.boxBytes * own) return { status: 507, why: FULL_BOX };
  if (pool !== null && L.poolBytes && pool + size > L.poolBytes * part) return { status: 507, why: FULL_POOL };
  if (pool === null && L.looseBytes && use.bytes + size > L.looseBytes) return { status: 507, why: FULL_LOOSE };
  if (L.boxObjects && use.objects + 1 > L.boxObjects * own) return { status: 507, why: FULL_BOX };
  return null;
}
/** may one more pairing drop wait? */
export const mayPair = (L, waiting) => !(L.pairs && waiting >= L.pairs) ? null : { status: 507, why: FULL_RELAY };
/** has a box gone untouched for longer than the relay keeps one? */
export const expired = (L, last, now) => L.idleMs > 0 && now - last > L.idleMs;
