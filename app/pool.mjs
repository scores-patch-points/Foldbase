// pool.mjs: one pool key for one person (relay-pools.mjs). It is made on a device, kept there for every space of theirs, and written sealed into each Foldbase they own; a device merged into one finds it there.
// Two devices that each had one settle on the same: the lowest stands, on both, without asking. All it does is count: with it somebody could use up this person's room at a relay, and read nothing.
import { newPool } from './keys/def-ground/box.mjs';

const good = (k) => !!k && /^[0-9a-f]{64}$/.test(k.pub) && typeof k.priv === 'string' && k.priv.length > 0;   // regex-ok: key format
/** of what the owner's devices said, the keys that open here and are what their entry says */
export async function poolsIn(said, open) {
  const out = []; for (const e of said) { let k = null; try { k = JSON.parse(await open(e.body.seal)); } catch { /* sealed to others */ } if (good(k) && k.pub === e.body.pub) out.push(k); }
  return out;
}
/** bring this device and this Foldbase to one key -> the key, or null where this device is not the owner's. `store`: { get(), set(text) }, the device's own, the same for every space on it */
export async function settlePool(space, store) {
  if (space.mirror || !space.owner().here) return null;
  const { owns } = space.owner(), said = space.view().filter((e) => e.op === 'pool=' && owns(e) && e.body && e.body.seal), held = await poolsIn(said, (s) => space.openForMe(s));   // picked before anything is waited for: `owns` is how things stood when it was asked, and signing goes on meanwhile
  let mine = null; try { mine = JSON.parse(store.get() || 'null'); } catch { /* as none */ }
  const key = [...held, ...(good(mine) ? [mine] : [])].sort((a, b) => (a.pub < b.pub ? -1 : 1))[0] || newPool();
  // written again when one of the owner's devices cannot read it (it was not yet the owner's when this was sealed): once, since everyone who is one now is among the readers after that. What came first in the log is not asked: clocks differ
  const readers = new Set(); for (const e of said) if (e.body.pub === key.pub) for (const d of await space.sealReaders(e.body.seal)) readers.add(d);
  if (!held.some((k) => k.pub === key.pub) || space.ownerReaders().some((d) => !readers.has(d))) space.append('pool=', { pub: key.pub, seal: await space.sealForOwners(JSON.stringify(key)) });
  if (!good(mine) || mine.pub !== key.pub) store.set(JSON.stringify({ pub: key.pub, priv: key.priv }));
  space.setPool(key); return key;
}
