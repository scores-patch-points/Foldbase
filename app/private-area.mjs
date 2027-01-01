// private-area.mjs: a second locked place beside a Foldbase, for messages and for what a person wants kept apart. It is a store of its own, with keys of its own, sealed under a second
// password or a second passkey. Nothing of it is in the Foldbase: who has that open, a program with a lease, an API key or a backup of it included, holds none of this.
//   what it gives    only what is named in ALLOWED. Whatever is not named is refused, so that something added to the engine later is not open here by accident
//   places           none. It goes from one of the person's own devices straight to another, both of them on, and to nowhere else (`directOnly`, route-policy.mjs). A relay may pass the two the sealed
//                    note that lets them connect, and never holds anything of what is in here. Every call that would add a place, a link, a member or an export is refused
//   another device   is added by holding the two together: a code shown on each (`addDevice`, `join`). The code is not passed through the Foldbase, which would then hold the key to this
//   AI programs      no lease is kept here and the record they read is not reachable
// What it does not do: keep out a program that controls this page or this computer while it is open. Sealing at rest, and two keys, are not a wall inside one running app. And a lost second
// password is lost: nothing here opens without it, so the screen has to offer a recovery key when it is made.
import { openSpace } from './engine.mjs';
import { sealBytes, readPart } from './keys/ins-figure/pim-seal.mjs';
import { readInvite } from './keys/ins-figure/beside.mjs';

export const nameOf = (space) => `${space}~private`;
export const LEAST = 12, RUN = 5, SHARE = 0.6;      // typed gaps: letters in a second password; a stretch in common with the first that is too long; the share of it that has to differ
const SAY = { SHORT: `Use at least ${LEAST} characters.`, SAME: 'Too close to your Foldbase password. Use a different one.', PRIVATE: 'This is private: it stays on your own devices and is not shared.', LOCKED: 'The private area is locked.', CODE: 'That is not a code from your other device.', NEEDS: 'The private area needs a password or passkey of its own.' };
const fail = (code) => Object.assign(new Error(SAY[code]), { code });

/* ---- meaningfully different ---- */
const bare = (s) => [...String(s).normalize('NFKC').toLowerCase()].filter((c) => c.trim());
const common = (a, b) => { let best = 0, row = new Array(b.length + 1).fill(0); for (const x of a) { const next = [0]; b.forEach((y, j) => { next[j + 1] = x === y ? row[j] + 1 : 0; if (next[j + 1] > best) best = next[j + 1]; }); row = next; } return best; };
const steps = (a, b) => { let row = b.map((_, j) => j + 1); row.unshift(0); a.forEach((x, i) => { const next = [i + 1]; b.forEach((y, j) => next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (x === y ? 0 : 1)))); row = next; }); return row[b.length]; };
/** why the second password will not do beside the first, or null. Written again with other capitals, spaces or a few letters changed, backwards, or one inside the other, is the same password */
export function tooClose(first, second) {
  const a = bare(first), b = bare(second); if ([...String(second)].length < LEAST || new Set(b).size < 5) return 'SHORT'; if (!a.length) return null;
  for (const x of [a, [...a].reverse()]) if (common(x, b) >= Math.min(RUN, x.length) || steps(x, b) < SHARE * Math.max(x.length, b.length)) return 'SAME';
  return null;
}

/* ---- the place ---- */
/** what may be asked of it. Each was read for what it lets out: these read, write, and keep a file here */
export const ALLOWED = ['append', 'appendSealed', 'settle', 'view', 'viewAll', 'outOfView', 'owner', 'keepSecret', 'keptSecret', 'putSealed', 'readSealed', 'close'];
/* Closing the engine's store leaves what it had read in memory, and it goes on answering. So closing lets go of it here: after that nothing is given, whoever still holds the area */
function only(space) {
  const close = () => { const s = space; space = null; if (s) s.close(); }, allow = new Set(ALLOWED), here = (f) => (...x) => { if (!space) throw fail('LOCKED'); return f(...x); };
  const own = { close, private: true,
    /** show a code to another device of the person's: { code, sas, reply(text, { expect }), done, cancel } (engine.mjs, besideStart). No place is named in it */
    addDevice: here((name = '') => space.besideStart({ name })),
    /** the other devices it is on: [{ id, pub, name, here }]. `here`: connected now */
    devices: here(() => { const near = new Set(space.directPeers()); return space.devices().filter((d) => d.pub !== space.devicePub).map((d) => ({ id: d.pub.slice(0, 8), pub: d.pub, name: d.name || '', here: near.has(d.pub.slice(0, 8)) })); }),
    /** take a device off it: a new key, which that device does not get. What it has already stays on it */
    removeDevice: here((pub) => space.removeDevices([pub])), sync: here(() => space.syncOnce()),
    /** a file, sealed under a key that the entry naming it holds ({ h, k }, its h in the entry's `blobs`), so that it goes where the entry goes */
    putFile: here(async (bytes) => { const { box, k, h } = await sealBytes(bytes); space.blobs.put(h, box, 'application/x-foldbase-sealed'); await space.blobs.settled(); return { h, k, n: bytes.length }; }),
    readFile: here((f) => readPart(space, f)), mirror: false, audience: () => 'me', logName: space.logName };
  return new Proxy(Object.freeze(Object.create(null)), {
    get(_, k) { if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined; if (Object.hasOwn(own, k)) return own[k]; if (allow.has(k)) return (...x) => { if (!space) throw fail('LOCKED'); return space[k](...x); }; return () => { throw fail('PRIVATE'); }; },
    set() { throw fail('PRIVATE'); }, defineProperty() { throw fail('PRIVATE'); }, has: (_, k) => Object.hasOwn(own, k) || allow.has(k), ownKeys: () => [], getPrototypeOf: () => null,
  });
}
/** is there one beside this Foldbase? backend: of its log */
export const made = async (backend) => (await backend.getMeta('keymode')) !== undefined;
/** make it. first: the Foldbase's password, typed again and checked by the caller, or '' where it has none; second: the new one. With a passkey the second is a random key that the passkey keeps (passkey.mjs, `only`) */
export async function make({ space, first, second, ...at }) { if (await made(at.backend)) throw Object.assign(new Error('There is a private area already.'), { code: 'THERE' }); const why = tooClose(first, second); if (why) throw fail(why); return unlock({ space, second, ...at }); }
/* `rtc`: the browser's connections, as the Foldbase has them; `introduce`: () -> relays where two devices may leave each other the note to connect */
const at = ({ space, second, backend, blobBackend, cells, iterations, rtc, introduce, autosync = true }) => ({ name: nameOf(space), backend, blobBackend, cells, passphrase: second, iterations, rtc, autosync, push: false, quick: false, commons: false, redundancy: false, holdEverything: true, adapters: {}, reach: { directOnly: true, introduce } });
/** open it. The wrong password, the Foldbase's own among them, opens nothing: WRONG_PASSPHRASE */
export async function unlock(o) {
  if (typeof o.second !== 'string' || !o.second) throw fail('NEEDS'); const mode = await o.backend.getMeta('keymode'); if (mode !== undefined && mode !== 'passphrase') throw fail('NEEDS');
  return only(await openSpace(at(o)));
}
/** the same area on another device. code: what the first device shows; shown(text): what this one has to show back. This device has a password of its own for it, as different from its Foldbase's */
export async function join({ first, second, code, shown, tries, ...o }) {
  if (await made(o.backend)) throw Object.assign(new Error('There is a private area already.'), { code: 'THERE' }); const why = tooClose(first, second), i = readInvite(code); if (why) throw fail(why); if (!i) throw fail('CODE');
  return only(await openSpace({ ...at({ ...o, second }), join: i.link, beside: { text: code, shown, ...(tries ? { tries } : {}) } }));
}
/** lock it by itself when nothing was asked of it for `ms`. touch(): it was used */
export function locksAfter(area, ms, { onLock = () => {}, set = setTimeout, clear = clearTimeout } = {}) { let t = null, shut = false; const lock = () => { if (shut) return; shut = true; clear(t); area.close(); onLock(); }, touch = () => { if (shut) return; clear(t); t = set(lock, ms); if (t && t.unref) t.unref(); }; touch(); return { touch, lock, get locked() { return shut; } }; }
