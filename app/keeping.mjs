// keeping.mjs: will what this browser keeps still be here? Asks the browser to keep it, and says what the browser can still do, in plain words.
// Nothing here can promise storage: a person can always clear it, and a device can be lost. The backup file is what survives that.

/** which browser's rules apply. An iPad says it is a Mac, and is told apart by having touch */
export function kind(nav = globalThis.navigator, win = globalThis.window) {
  const ua = String(nav?.userAgent || '');
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1);   // regex-ok: user agent
  const safari = ios || (/Safari\//.test(ua) && !/Chrom(e|ium)\/|Edg\/|OPR\//.test(ua));   // regex-ok: user agent
  const installed = nav?.standalone === true || !!win?.matchMedia?.('(display-mode: standalone)').matches;
  return { ios, safari, installed, firefox: /Firefox\//.test(ua) };   // regex-ok: user agent
}

/** ask the browser not to clear this on its own. Firefox puts the question to the person, so there it is asked only when they press for it (`pressed`)
 *  -> true, false, or null where the browser cannot be asked */
export async function askToKeep({ pressed = false, nav = globalThis.navigator, win = globalThis.window } = {}) {
  const s = nav?.storage; if (!s?.persist) return null;
  try { if (s.persisted && await s.persisted()) return true; if (kind(nav, win).firefox && !pressed) return false; return await s.persist(); } catch (e) { return null; }
}

/** { level: 'kept' | 'may-go' | 'will-go', text } for a space kept in this browser. `persisted` is what askToKeep returned */
export function says({ persisted, temporary = false, cantSave = false, file = false }, where = kind()) {
  if (cantSave) return { level: 'will-go', text: 'This browser cannot save. What is here is gone when this page closes.' };
  if (temporary) return { level: 'will-go', text: 'This is a private window: what is here is erased when the browser closes.' };
  if (file) return { level: 'may-go', text: 'This app was opened from a file. A browser may not keep what such a page stores. Your .phr file is the copy that stays: save it after you make changes.' };
  if (where.safari && !where.installed) return { level: 'may-go', text: `Safari may delete everything this site keeps here if you do not open it for 7 days of using Safari${persisted ? ', even though it has agreed not to clear it to make room' : ''}. ${where.ios ? 'Adding the app to your Home Screen (Share, then Add to Home Screen) gives it its own storage, which that rule does not clear. It starts empty: link it or open a backup there.' : 'Adding it to the Dock (File, then Add to Dock) gives it its own storage.'} Keep a backup.` };
  if (persisted) return { level: 'kept', text: 'The browser has agreed not to clear this to make room. Clearing browsing data, removing the app or losing this device still erases it, so keep a backup.' };
  return { level: 'may-go', text: `${persisted === false ? 'The browser has not agreed to keep this' : 'This browser cannot be asked to keep this'}: it may clear it when the device runs low on room. Keep a backup.` };
}
