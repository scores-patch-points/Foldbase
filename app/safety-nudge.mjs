// safety-nudge.mjs: what the quiet note on Home asks for, and nothing more. Two things keep a space safe that the app cannot do for a person:
// a password (without one, the key that opens the space is kept on this device beside it) and a second place for a locked copy (without one,
// losing this device loses the space). The note names only what is missing, and is silent where another notice already speaks (a window that
// cannot save or forgets, a space that is not saved yet, a view-only mirror) or where the person said "not now".

/**
 * @param {object} s
 * @param {string} s.keymode       the space's own store: 'device' (no password) or 'passphrase'
 * @param {string} s.blobKeymode   the store of its files, the same way (a change that stopped halfway leaves one of each)
 * @param {Array<{uri:string, local?:boolean}>} s.routes   where locked copies go (ENGINE.routeList())
 * @param {number} s.devices       other devices that hold the space
 * @returns {{password:boolean, backup:boolean}}
 */
export function nudge({ keymode, blobKeymode, routes = [], devices = 0, unsaved = false, cantSave = false, temporary = false, mirror = false, notNow = false } = {}) {
  if (unsaved || cantSave || temporary || mirror || notNow) return { password: false, backup: false };
  const elsewhere = routes.some((r) => !r.local && !String(r.uri).startsWith('webrtc:'));   // a direct link holds nothing; a bridge on this computer is this computer
  return { password: keymode === 'device' || blobKeymode === 'device', backup: !elsewhere && !(devices > 0) };
}
