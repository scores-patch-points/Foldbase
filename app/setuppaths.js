// setuppaths.js: putting Foldbase on a device, dead simple. A person does one of two things, and each has one place:
//   this device    one row here: a button that installs it as an app of its own (the browser's own install, which the page holds until the button is pressed), or, where the browser gives no button, one plain sentence
//                  saying where its own install is. Where it is already an app, it says so.
//   another device the "Add a device" card just above it in Settings > Devices, which shows a code to scan. It is not repeated here.
// Everything else (a server, the Mac launcher, the extension, the Android build, an always-on node) happens behind the scenes or is for the people who build it: it is in app/INSTALL.md, generated from app/installs.mjs and
// held to the code by test, and the page shows none of it here: no commands, no statuses, no lists. Shown in Settings > Devices. It asks nothing of anyone: it reads what the page can read of itself.
'use strict';

let SU_PROMPT = null;   // the browser's own install prompt, held until the button is pressed
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); SU_PROMPT = e; if (typeof suRedraw === 'function') suRedraw(); });
  window.addEventListener('appinstalled', () => { SU_PROMPT = null; if (typeof suRedraw === 'function') suRedraw(); });
}
function suRedraw() { try { if (typeof U !== 'undefined' && (U.sel === 'profile' || (U.sel === 'home' && suAndroid())) && typeof render === 'function') render(); } catch (e) { /* the next draw shows it */ } }

/** what this device can do about it, from what the page can read of itself: { kind, text, button? }
 *  kind: app (it is the desktop or Android app) | installed (an app window of the browser's) | prompt (the browser gave a button) | ios (Share, then Add to Home Screen) | menu (the browser's own menu) */
function setupHere(w = (typeof window !== 'undefined' ? window : {}), prompt = SU_PROMPT) {
  if (w.foldbaseHost) return { kind: 'app', text: 'You are using the Foldbase app.' };
  if (w.EODB_SHELL) return { kind: 'app', text: 'You are using the Foldbase app.' };
  let standalone = false; try { standalone = !!((w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) || (w.navigator && w.navigator.standalone === true)); } catch (e) { /* a browser that will not say is a browser window */ }
  if (standalone) return { kind: 'installed', text: 'Foldbase is installed on this device.' };
  if (prompt) return { kind: 'prompt', text: 'Open Foldbase in a window of its own, like any app.', button: 'Install on this device' };
  const ua = String((w.navigator && w.navigator.userAgent) || '');
  if (/iPhone|iPad|iPod/.test(ua)) return { kind: 'ios', text: 'Tap Share, then Add to Home Screen, and Foldbase opens like any app.' };   // regex-ok: a user-agent string, not language
  return { kind: 'menu', text: 'In your browser’s menu, choose Install, and Foldbase opens in a window of its own.' };
}

// the Android app itself (android/build.sh --release), a file on the repo's releases page: for phone to phone sync with no internet, or a phone whose browser gives no install
const SU_APK = 'https://github.com/scores-patch-points/Foldbase/releases/latest/download/foldbase.apk';
const suAndroid = (w = (typeof window !== 'undefined' ? window : {})) => !w.EODB_SHELL && /Android/.test(String((w.navigator && w.navigator.userAgent) || ''));   // regex-ok: a user-agent string, not language
/** Home, on an Android browser: one line, until it is installed or put away */
function suHomeHtml(w) {
  const here = setupHere(w); if (!suAndroid(w) || here.kind === 'installed' || here.kind === 'app') return '';
  try { if (localStorage.getItem('eodb-app-later') === '1') return ''; } catch (e) { /* asked again next time */ }
  return '<div class="card u-mt12" id="getapp"><div class="mrow">' + suIc('download-simple') + '<span><b>Get the Android app</b></span>' + suGet(here) + '<button type="button" class="b g" aria-label="Not now" onclick="localStorage.setItem(\'eodb-app-later\',\'1\');render()">' + suIc('x') + '</button></div></div>';
}
const suGet = (here) => (here.button ? '<button type="button" class="b p" onclick="suInstall()">Install</button>' : '<a class="b p" href="' + SU_APK + '">Download</a>');
const suEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const suIc = (n) => (typeof ic === 'function' ? ic(n) : '');
/** the card: one row, and a line that says where the rest is */
function setupHtml(w, prompt) {
  const here = setupHere(w, prompt);
  return '<div class="gt">FOLDBASE AS AN APP</div><div class="card"><div class="mrow">' + suIc('download-simple') + '<span><b>On this device</b><div class="note">' + suEsc(here.text) + '</div></span>'
    + (here.button ? '<button type="button" class="b p" onclick="suInstall()">' + suEsc(here.button) + '</button>' : '') + '</div>'
    + (suAndroid(w) && here.kind !== 'app' ? '<div class="acts u-mt10"><a class="b' + (here.button ? '' : ' p') + '" href="' + SU_APK + '">' + suIc('download-simple') + ' Download the Android app</a></div>' : '')
    + (window.EODB_SHELL ? '' : '<div class="note u-mt10">Servers, the extension and the other ways to run it are for the people who build it: <a href="https://github.com/scores-patch-points/Foldbase/blob/main/app/INSTALL.md" target="_blank" rel="noopener noreferrer">the list</a>.</div>') + '</div>';
}
/** the install button: the browser's own prompt, once, and the card draws again whatever was answered */
async function suInstall() {
  const p = SU_PROMPT; if (!p) return;
  SU_PROMPT = null;
  try { await p.prompt(); if (p.userChoice) await p.userChoice; } catch (e) { /* the prompt was dismissed or could not be shown: the card says where the browser's own menu is */ }
  suRedraw();
}
