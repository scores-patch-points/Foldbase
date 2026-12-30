// own-share.mjs: the person's own devices share with each other by themselves. Nothing here is a new mechanism: it decides WHEN to use two that exist, lending a
// model (infer.mjs, only to own devices) and asking for a file's bytes (engine.wantFiles), so that it is held in more than one place.
//
// WHOSE DEVICE is engine.ownDevices(): the list only the person's devices can open (keys/con-figure/own-list.mjs), never a name or what a device says of itself. Nothing is shared while any other device holds a grant here,
// or the Foldbase is said to be for other people. On a device that JOINED, the link that brought it is the other side's word, so it must also be established here that the
// Foldbase is the person's: they typed the Foldbase password when it was merged (connect-ui.js cxMove), turned the switch on (and said yes), or signed into their Google account and it came from a way in saved there by their own device.
//
// WHAT IS WRITTEN: no node-res= (no figure of this hardware is ever said by this). A device that lends a model writes infer-node= (the model names), in a Foldbase that
// holds only the person's devices. Keeping files writes nothing. Nothing it writes says whose a device is: a list that all could read would tell any member which devices are one person's.
import { deadSet } from './history.mjs';
import { bigOf } from './bulk-lane.mjs';
import { serveModels, localModels } from './resources.mjs';
import { read, deviceOf, ollama } from './infer.mjs';
import { doer } from './work.mjs';

export const OFF = 'eodb-own-share', GPU = 'eodb-own-gpu', STORAGE = 'eodb-own-storage';
export const ownRootKey = (root) => `eodb-own-root:${root}`;
const GB = 1024 ** 3;
// hand-set, not measured: what a phone or a browser tab leaves free. It takes a file only while this share of its space, and never less than FLOOR, stays free after it.
export const KEEP_FREE = 0.5, FLOOR = GB;

/** did the person switch this off before? Their last word on the Storage screen, or a lending the log shows they took back */
export function earlierOff(space, settings, kind) {
  if (settings.get(kind === 'gpu' ? GPU : STORAGE) === 'off') return true;
  if (kind === 'storage' && space.roleSaid && space.nodeRole() === 'node') return true;
  const me = deviceOf(space.writer); let had = false, now = false;
  for (const e of space.view()) if (e.op === 'node-res=' && e.ok && e.body && deviceOf(e.writer) === me) { now = !e.body.off && (e.body.shares || []).includes(kind); had ||= now; }
  return had && !now;
}

/** the files to ask for: every one not here that may be kept here. A device that is not `full` takes only what leaves its free space generous, smallest first */
export function filesToKeep(space, { full, room }) {
  const L = space.view(), dead = deadSet(L), out = new Map();
  for (const e of L) {
    const b = e.body; if (e.op !== 'file+' || e.ok === false || !b || !b.hash || dead.has(e.id) || bigOf(b) || space.blobs.has(b.hash)) continue;   // a large file's pieces stay in the person's own storage
    const at = space.keptAt(b.hash); if (at && !at.includes(space.nodeId)) continue;   // the person chose where it is stored
    out.set(b.hash, Number(b.size) > 0 ? Number(b.size) : 0);
  }
  if (full) return [...out.keys()];
  if (!room || !(room.total > 0)) return [];   // a device that will not say how much room it has takes nothing
  let free = room.free; const least = Math.max(room.total * KEEP_FREE, FLOOR), take = [];
  for (const [hash, size] of [...out].sort((a, b) => a[1] - b[1])) if (size && free - size >= least) { take.push(hash); free -= size; }
  return take;
}

/**
 * one device's sharing with the person's others.
 *   full      a desktop app or a server: keeps every file, and lends its models. Else (a phone, a browser tab): keeps within its room, and lends nothing
 *   settings  { get(key), set(key, value | null) }: this device's own
 *   room      async () => { free, total } in bytes, of what this device can keep
 *   battery   async () => { charging } or null where it cannot be told
 *   work      other work this device does for the person's own (work.mjs kinds), such as saying what runs here (running-ask.mjs). It is done whether or not a model is lent
 *   lending   () => true while the person lends the model to the whole space by the Storage screen's switch: then that stands, and this does not start a second
 */
export function makeOwnShare(space, { full = false, settings, room = async () => null, battery = async () => null, generate = null, work = [], lending = () => false, serveMs, onError = () => {} } = {}) {
  let stop = null, with_ = '', state = { why: 'alone', compute: false, keeping: false }, running = null;
  const rootKey = () => ownRootKey(space.rootPub);
  /** why nothing is shared, or the person's other devices */
  const who = () => {
    if (space.mirror) return { why: 'mirror' };
    if (settings.get(OFF) === 'off') return { why: 'off' };
    const d = space.ownDevices();
    if (!d.maker && settings.get(rootKey()) !== '1') return { why: 'ask' };
    if (d.others.length || space.audience() === 'others') return { why: 'others' };
    if (!space.onOwnList()) return { why: 'unlisted' };   // the person said yes here, and the device that made the Foldbase has not put this one on the list yet, or never will
    return d.own.length ? { why: 'on', own: d.own } : { why: 'alone' };
  };
  const unlend = async () => {
    const s = stop; stop = null; if (s) await s();
    else if (!lending() && (read(space).nodes.get(deviceOf(space.writer))?.models || []).length && settings.get('eodb-own-lent') === space.rootPub) {   // left standing by a page that was closed
      space.append('infer-node=', { device: deviceOf(space.writer), models: [], def: '' }); await space.settle();
    }
    settings.set('eodb-own-lent', null);
  };
  /** asked again at every request: a device that joined a moment ago stops it at once */
  const from = (q) => { const w = who(); return w.why === 'on' && space.signedByOne(q.entry, w.own); };
  const once = async () => {
    const w = who();
    if (w.why !== 'on') { await unlend(); return (state = { why: w.why, compute: false, keeping: false }); }
    const keeping = !earlierOff(space, settings, 'storage');
    if (keeping) await space.wantFiles(filesToKeep(space, { full, room: full ? null : await room() }));
    let compute = false;
    if (full && !earlierOff(space, settings, 'gpu') && !lending()) {
      const power = await battery(), models = power && power.charging === false ? [] : await localModels(generate || (generate = ollama({})));
      compute = models.length > 0;
    }
    const serving = !lending() && ((full && work.length) || compute) ? `${compute ? 'models' : ''}+${full ? work.length : 0}` : '';
    if (stop && serving && serving !== with_) await unlend();   // a model came or went: said again with what there is now
    if (serving && !stop) { with_ = serving; stop = serveModels(space, { generate: full && work.length ? doer(work, compute ? generate : null) : generate, from, ...(serveMs ? { passMs: serveMs } : {}), onError }); settings.set('eodb-own-lent', space.rootPub); }
    else if (!serving && !lending()) await unlend();
    return (state = { why: 'on', compute, keeping });
  };
  const pass = () => running || (running = once().finally(() => { running = null; }));
  return {
    pass,
    get state() { return state; },
    /** the switch. On a device that joined, turning it on is the person saying this Foldbase is theirs: ask them first */
    async set(on) { settings.set(OFF, on ? null : 'off'); if (on && !space.ownDevices().maker) settings.set(rootKey(), '1'); await running; return pass(); },
    async close() { const s = stop; stop = null; if (s) await s(); },
  };
}

/** the one line that says what is being shared */
export function shareLine({ why, compute, keeping }, full) {
  if (why === 'off') return 'Off';
  if (why === 'ask') return 'Off. Turn on if this Foldbase is yours';
  if (why === 'others') return 'Off: other people are in this Foldbase';
  if (why === 'unlisted') return 'Waiting for the device that made this Foldbase';
  if (why === 'alone') return 'No other device of yours yet';
  if (compute) return keeping ? 'Sharing AI models and keeping files' : 'Sharing AI models';
  return keeping ? (full ? 'Keeping every file' : 'Keeping files, while there is room') : 'Nothing: you turned it off in Storage';
}
