// pool.mjs: one pool key for one person (relay-pools.mjs). It is made on a device, kept there for every space of theirs, and written sealed into each Foldbase they own; a device merged into one finds it there.
// Two devices that each had one settle on the same: the lowest stands, on both, without asking. All it does is count: with it somebody could use up this person's room at a relay, and read nothing.
import { newPool } from './keys/def-ground/box.mjs';

const good = (k) => !!k && /^[0-9a-f]{64}$/.test(k.pub) && typeof k.priv === 'string' && k.priv.length > 0;   // regex-ok: key format
/** the keys in the log: what the owner's devices wrote, and only what opens here and is what its entry says */
export async function poolsIn(entries, owns, open) {
  const out = []; for (const e of entries) if (e.op === 'pool=' && owns(e) && e.body && e.body.seal) { let k = null; try { k = JSON.parse(await open(e.body.seal)); } catch { /* sealed to others */ } if (good(k) && k.pub === e.body.pub) out.push(k); }
  return out;
}
/** bring this device and this Foldbase to one key -> the key, or null where this device is not the owner's. `store`: { get(), set(text) }, the device's own, the same for every space on it */
export async function settlePool(space, store) {
  if (space.mirror || !space.owner().here) return null;
  const { owns } = space.owner(), held = await poolsIn(space.view(), owns, (s) => space.openForMe(s));
  let mine = null; try { mine = JSON.parse(store.get() || 'null'); } catch { /* as none */ }
  const key = [...held, ...(good(mine) ? [mine] : [])].sort((a, b) => (a.pub < b.pub ? -1 : 1))[0] || newPool();
  // written again when a key not seen before came after it: whoever wrote that could not read this one (their device was not yet the owner's when it was sealed). Once for each such key, so two that never agree do not go on answering
  const said = space.view().filter((e) => e.op === 'pool=' && owns(e) && e.body).map((e) => e.body.pub);
  if (!held.some((k) => k.pub === key.pub) || said.some((p, i) => p !== key.pub && i > said.lastIndexOf(key.pub) && said.indexOf(p) === i)) space.append('pool=', { pub: key.pub, seal: await space.sealForOwners(JSON.stringify(key)) });
  if (!good(mine) || mine.pub !== key.pub) store.set(JSON.stringify({ pub: key.pub, priv: key.priv }));
  space.setPool(key); return key;
}
