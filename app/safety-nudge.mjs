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
 * @param {number|null} s.waysBack how many ways back in were saved: a Google sign-in, a passkey, a recovery key, a copy under a password. null: not known here, so nothing is said
 * @param {boolean} s.copyOld      a saved copy stopped opening this space when its key changed, and only the person can save it again
 * @returns {{password:boolean, backup:boolean, key:boolean, copy:boolean}}
 */
export function nudge({ keymode, blobKeymode, routes = [], devices = 0, unsaved = false, cantSave = false, temporary = false, mirror = false, notNow = false, waysBack = null, copyOld = false } = {}) {
  if (unsaved || cantSave || temporary || mirror || notNow) return { password: false, backup: false, key: false, copy: false };
  const elsewhere = routes.some((r) => !r.local && !String(r.uri).startsWith('webrtc:'));   // a direct link holds nothing; a bridge on this computer is this computer
  return { password: keymode === 'device' || blobKeymode === 'device', backup: !elsewhere && !(devices > 0),
    key: elsewhere && !(devices > 0) && waysBack === 0 && !copyOld, copy: copyOld };   // a locked copy nobody else can open does not bring anything back
}
