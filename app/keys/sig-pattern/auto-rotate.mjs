// auto-rotate.mjs: when the space's key is due to change by itself, and what holds it back. Pure: the engine passes in what it knows and does the changing (engine.mjs maybeRotate).
//
// A change of key limits what a copied key can read from then on. It does NOT protect copies of the data already taken, or what a copied key can still open at places that keep old pieces.
// A device away for a while does not hold it back: it is given the new key in the change itself and follows when it returns. What does hold it back is anything a change would turn away:
//   not-ready     a device that may read but has published no key to be given the new one to (it would be cut off)
//   recent-link   a link was made lately; a link carries the key, so whoever has not opened it yet could not
//   no-place      other devices, and no place that keeps things to leave the change at: a device met only directly could not find this one again
//   saved-link    a way back in was saved somewhere this app cannot write again (a recovery key or account saved before this, or in an account that needs its passphrase)
export const EVERY_MS = 30 * 86400e3, GRACE_MS = 7 * 86400e3;

/** -> { due, held: null | 'not-ready' | 'no-place' | 'recent-link' | 'saved-link', who: [{ pub, name }], nextAt } */
export function judge({ keyAt, linkAt = 0, own = null, waiting = [], stranded = false, now, everyMs = EVERY_MS, graceMs = GRACE_MS }) {
  const nextAt = keyAt + everyMs, due = everyMs > 0 && now >= nextAt;
  const held = waiting.length ? 'not-ready' : stranded ? 'no-place' : linkAt && now - linkAt < graceMs ? 'recent-link' : own && own.loose !== false ? 'saved-link' : null;
  return { due, held, who: waiting, nextAt };
}
