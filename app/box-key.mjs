// box-key.mjs: the key to the files of the apps on one of a person's computers (box-files.mjs). 32 random bytes, made once for each computer, kept in the person's own log and sealed to their own devices: nobody they share with can read it, and
// if the computer is lost, a copy of its folder still opens with it.
// Two windows may both have made one before hearing of each other: then there are two, the computer knows which its apps were made with, and the earliest is used where there are none yet.
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), KEY = /^[0-9a-f]{64}$/;   // regex-ok: a key in hex
/** -> the keys there are for this computer, earliest first. make: make one if there is none */
export async function boxKeys(space, { make = true } = {}) {
  const o = space.owner(), me = space.devicePub, have = () => [...new Set([...space.view()].filter((e) => e.op === 'apps-key=' && e.ok !== false && o.wrote(e) && e.body && e.body.id.startsWith(me + '.') && KEY.test(e.body.k)).map((e) => e.body.k))];
  const was = have(); if (was.length || !make || space.mirror || !o.here) return was;
  const k = hex(crypto.getRandomValues(new Uint8Array(32))); await space.appendSealed('apps-key=', { id: me + '.' + hex(crypto.getRandomValues(new Uint8Array(4))), k }); await space.settle(); return [k];
}
