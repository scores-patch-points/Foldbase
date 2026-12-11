// enginepin.js: the one rule for the browser Foldbase runs in, the same on every surface. The page, whether it is open in the Chrome extension, in Brave or Chrome on a computer or a phone, or in the desktop app
// (which carries its own Chromium), reads what engine it is running on when it starts and says so if that engine is older than this file asks. Nothing else about the browser is designed here: the browser is
// the browser's own.
//
// TWO NUMBERS, both Chromium milestones, both here and nowhere else:
//   needs  the oldest Chromium the app's own code runs on. It is DERIVED, not chosen: the newest feature the code uses is URL.canParse (Chromium 120). test/engine-pin.test.mjs reads the code, and fails the
//          day the code uses something newer without this number being raised.
//   floor  the oldest Chromium the owner will accept for its security fixes: older than this still runs, and the page says it is out of date. THIS ONE IS CHOSEN, so it is a typed gap: 155 was set on 11 Dec 2026
//          with the stable here at 158 (Brave 158.1.100.62 and Google Chrome 158.0.8127.109 on the owner's Mac), about three releases behind. Change it here when the owner says so.
// An engine that is not Chromium (Firefox, Safari, and so every iPhone, where Apple allows nothing else) is not held to this: it is named, and said to be outside what the rule can pin.
//
// The reading is plain functions of what the browser reports and is tested without a page; the glue reads the page's own names when called.
'use strict';

const ENGINE_PIN = { needs: 120, floor: 155 };

/** what the browser reports about itself: `brands` is navigator.userAgentData.brands when there is one, `ua` the user-agent string, `brave` whether it says it is Brave */
function engineRead({ ua = '', brands = [], brave = false } = {}) {
  const has = (n) => brands.find((b) => b && b.brand === n);
  const chromium = has('Chromium'), uaMajor = /\bChrome\/(\d+)/.exec(ua);   // regex-ok: a user-agent string, not language
  const major = chromium ? parseInt(chromium.version, 10) : uaMajor ? parseInt(uaMajor[1], 10) : null;
  if (major !== null && Number.isFinite(major)) {
    const name = /\bElectron\//.test(ua) ? 'Electron' : brave ? 'Brave' : has('Microsoft Edge') || /\bEdg\//.test(ua) ? 'Edge' : has('Google Chrome') ? 'Chrome' : 'Chromium';   // regex-ok: a user-agent string, not language
    return { engine: 'chromium', name, major };
  }
  if (/\bFirefox\//.test(ua)) return { engine: 'gecko', name: 'Firefox', major: null };   // regex-ok: a user-agent string, not language
  if (/\bAppleWebKit\//.test(ua)) return { engine: 'webkit', name: 'Safari', major: null };   // regex-ok: a user-agent string, not language
  return { engine: 'unknown', name: 'This browser', major: null };
}
/** how the reading stands against the pin: ok, old (runs, out of date), too-old (the app's code does not run on it), other (not Chromium: named, not held to the rule) */
function enginePinCheck(read, pin = ENGINE_PIN) {
  if (read.engine !== 'chromium') return { ...read, state: 'other', text: read.engine === 'unknown' ? 'Foldbase could not tell which browser this is.' : `${read.name} is not Chromium. Foldbase is checked against Chromium, and the browser you use here cannot be held to a version.` };
  const text = `${read.name} on Chromium ${read.major}`;
  if (read.major < pin.needs) return { ...read, state: 'too-old', text: `${text}. Foldbase needs Chromium ${pin.needs} or later and may not work here. Update the browser.` };
  if (read.major < pin.floor) return { ...read, state: 'old', text: `${text}. This is out of date: Chromium ${pin.floor} or later is asked for, for its security fixes. Update the browser.` };
  return { ...read, state: 'ok', text: `${text}. Up to date for Foldbase (Chromium ${pin.floor} or later).` };
}

/* ---- the page ---- */
let ENGINE_NOW = null;
/** read this browser once, remember it, and say so (once) if it is out of date */
async function engineCheckStart() {
  if (typeof navigator === 'undefined') return null;
  let brave = false; try { brave = !!(navigator.brave && await navigator.brave.isBrave()); } catch (e) { /* not Brave, or it will not say */ }
  const uad = navigator.userAgentData;
  ENGINE_NOW = enginePinCheck(engineRead({ ua: navigator.userAgent || '', brands: (uad && uad.brands) || [], brave }));
  if ((ENGINE_NOW.state === 'old' || ENGINE_NOW.state === 'too-old') && typeof snack === 'function') snack(ENGINE_NOW.text, 'Details', () => { U.sel = 'profile'; U.setsec = 'security'; render(); });
  return ENGINE_NOW;
}
/** the card in Settings > Security: which engine this is, and where it stands against the rule */
function engineCardHtml() {
  const s = ENGINE_NOW; if (!s) return '';
  const tone = s.state === 'ok' ? 'c-ok' : s.state === 'other' ? '' : 'c-w', word = { ok: 'Up to date', old: 'Out of date', 'too-old': 'Too old', other: 'Not pinned' }[s.state];
  return '<div class="gt">BROWSER VERSION</div><div class="card"><div class="mrow">' + ic('globe') + '<span><b>' + esc(s.name) + (s.major ? ' · Chromium ' + s.major : '') + '</b><div class="note">' + esc(s.text) + '</div></span><span class="chip ' + tone + '">' + word + '</span></div></div>';
}
