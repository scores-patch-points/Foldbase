// box-key.mjs: the key to the files of the apps on one of a person's computers (box-files.mjs). 32 random bytes, made once for each computer and put by in the sealed list that only the person's own devices open (engine.mjs ownSay):
// nobody they share with can read it, and if the computer is lost, a copy of its folder still opens with it.
// A computer that may not write there (it is not known as the person's own yet, or other people are in this Foldbase) keeps it for itself alone, sealed with its own keys: lost with them (typed gap).
// Two windows may both have made one before hearing of each other: each is kept under a name of its own, and the computer knows which its apps were made with.
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), KEY = /^[0-9a-f]{64}$/;   // regex-ok: a key in hex
/** -> the keys there are for this computer. make: make one if there is none */
export async function boxKeys(space, { make = true } = {}) {
  const name = 'apps-key:' + space.devicePub + '.', said = [...space.ownRead()].filter(([k]) => k.startsWith(name)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v), was = [...new Set([...said, await space.heldNote('apps-key')].filter((k) => KEY.test(k || '')))];
  if (was.length || !make) return was; const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n))), k = rand(32);
  try { await space.ownSay(name + rand(4), k); } catch (e) { if (!['OTHERS', 'NOT_OWN', 'READ_ONLY'].includes(e.code)) throw e; await space.holdNote('apps-key', k); } return [k];
}
