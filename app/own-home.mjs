// own-home.mjs: which of the person's own computers a page may be opened through (home-line.mjs), from the Foldbase's own list of their devices, so that a phone added by a code can use the computer it was added from with nothing else set up.
// "My devices, as one" (the account) is asked first where there is one (index.html homeTick); this is for everybody else.
// WHO IS IN IT: engine.ownDevices(), never a name or what a device says of itself, and only while nobody else is in the Foldbase, it is not said to be for others, and this device is on the sealed list: the rule of running-ask.mjs.
// The kind a device says it is (device-about.mjs) only chooses which of them to ask. Both ends prove their keys on the line.
import { linkedDevices } from './device-about.mjs';

/** -> { acct, me, own: [keys, this one too], home: the computer last heard of, or '' } or null where no device here may be taken for the person's own */
export function ownHome(space, devices = linkedDevices) {
  let d; try { d = space.ownDevices(); if (space.mirror || d.others.length || !d.own.length || space.audience() === 'others' || !space.onOwnList()) return null; } catch { return null; }
  const heard = (x) => Math.max(x.heard || 0, x.last || 0), at = devices(space).filter((x) => d.own.includes(x.pub) && x.about && x.about.kind === 'computer').sort((a, b) => heard(b) - heard(a))[0];
  return { acct: space.rootPub, me: space.devicePub, own: [space.devicePub, ...d.own], home: at ? at.pub : '' };
}
