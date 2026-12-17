'use strict';
// The rules the desktop host applies to what a page does, kept apart from Electron so they can be read and tested on their own (browser-host.cjs is the host that uses them).
// What typed text means in the address bar, and what the screen offers, are Foldbase's own (app/browser-core.mjs); this is only what the host enforces.
const { existsSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The permissions a page may ask about. Anything else (USB, serial, HID, opening other applications) is refused without asking.
const PERMISSIONS = new Set(['media', 'geolocation', 'notifications', 'clipboard-read', 'display-capture', 'pointerLock', 'midi', 'fullscreen', 'clipboard-sanitized-write']);
// Opening a downloaded file runs it when it is a program, so these are shown in their folder instead.
const PROGRAMS = new Set(['.app', '.exe', '.msi', '.bat', '.cmd', '.com', '.scr', '.sh', '.command', '.jar', '.ps1', '.vbs', '.pkg', '.dmg', '.appimage', '.desktop', '.apk', '.js', '.py']);

/** Only web pages are ever loaded or followed: http or https, with no sign-in in the address. */
function isWebUrl(url) { if (typeof url !== 'string' || !URL.canParse(url)) return false; const p = new URL(url); return (p.protocol === 'http:' || p.protocol === 'https:') && !p.username && !p.password; }
/** The origin permissions are kept under; empty for anything that is not a web page. */
const originOf = (url) => (isWebUrl(url) ? new URL(url).origin : '');
/** Electron's name for a permission as the screen knows it, or undefined for one that is refused. */
const permissionName = (name) => (PERMISSIONS.has(name) ? name : undefined);
/** A file name that is only a name, in a folder, that does not replace what is there: `a.zip`, then `a (1).zip`, `a (2).zip`. */
function uniquePath(directory, name, exists = existsSync) {
  const clean = path.basename(String(name)).replaceAll('\0', '') || 'download', ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
  for (let n = 0; ; n++) { const file = path.join(directory, n === 0 ? clean : `${stem} (${n})${ext}`); if (!exists(file)) return file; }
}
/** Whether opening this file would run it. */
const isProgram = (file) => PROGRAMS.has(path.extname(file).toLowerCase());

const COMMANDS = { t: ['newtab', 'reopen'], n: [undefined, 'newprivate'], r: ['reload', 'hardreload'], w: ['closetab', 'closetab'], l: ['address', 'address'], f: ['find', 'find'], d: ['bookmark', 'bookmark'], p: ['print', 'print'], '[': ['back', 'back'], ']': ['forward', 'forward'], '=': ['zoom-in', 'zoom-in'], '+': ['zoom-in', 'zoom-in'], '-': ['zoom-out', 'zoom-out'], 0: ['zoom-reset', 'zoom-reset'] };
/** The browser command a key press means, when a page has the focus (the screen handles the same keys when it has it). */
function shortcutOf(input, mac) {
  if (!input || input.type !== 'keyDown' || input.alt) return undefined;
  if (!(mac ? input.meta : input.control)) return undefined;
  const key = String(input.key).toLowerCase();
  if (key.length === 1 && key >= '1' && key <= '9') return { name: 'select', arg: Number(key) };
  if (key === 'tab') return { name: input.shift ? 'prev' : 'next', arg: undefined };
  const row = Object.prototype.hasOwnProperty.call(COMMANDS, key) ? COMMANDS[key] : null, name = row && row[input.shift ? 1 : 0];
  if (name) return { name, arg: undefined };
  if (key === 'y') return { name: 'panel', arg: 'history' };
  if (key === 'j') return { name: 'panel', arg: 'downloads' };
  return undefined;
}
// Private tabs through Tor, when the person has turned that on. The Tor is one already running on this computer: its own service (9050) or an open
// Tor Browser (9150). There is no "direct" in the list, so with neither running nothing is loaded at all. `<-loopback>`: Chromium would otherwise
// let a page reach this computer's own servers past the proxy.
const TOR_PROXY = Object.freeze({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:9050,socks5://127.0.0.1:9150', proxyBypassRules: '<-loopback>' });
const TOR_DOWN = 'Tor is not running on this computer, so nothing was loaded. Start Tor (or open Tor Browser), then reload.';
/** the words for a load that failed in a Tor tab: -130 is Chromium's "the proxy could not be reached" */
const torError = (code, description) => (code === -130 ? TOR_DOWN : `Tor could not load it: ${description}`);
/** -130 is Chromium's own code for "the proxy could not be reached" — the one failure a person can do something about (start Tor, or go on without it this once), not a broken page. */
const torDown = (code) => code === -130;
/** an icon the screen may show for a private tab: only one that needs no request, since the screen's own window does not go through Tor */
const privateIcon = (icons) => icons.find((i) => i.startsWith('data:image/')) ?? null;

// LANES. A tab that is just reading the web shares one profile with the others, as it always has. The moment a site leaves something there that
// means it knows who you are, that one thing — not the tab, the SITE — gets a profile of its own from then on, so that site can never be shown,
// by a shared cookie or a shared cache, that you are the same person it saw elsewhere. A second, different sign-in asking to land in a lane
// another sign-in already holds is the one case this refuses outright: it gets a lane of its own instead, never the one already taken.
//
// Which lane a site belongs in is the same question app/repack.mjs already answers for a different reason (counting an operator's places as one,
// not one per host it happens to use): `operatorOf` there already knows gmail.com, googleapis.com and accounts.google.com are one company, so a
// Google sign-in in any of them lands in the one "google" lane, not three. Composed from there, not re-derived: a dynamic import, the one this file
// already uses elsewhere (see desktop/claim-run.cjs), since this file stays plain CommonJS and that one is not.
let operatorOf = null;
async function laneKeyFor(urlOrHost) {
  operatorOf ||= (await import(pathToFileURL(path.join(__dirname, '..', 'app', 'repack.mjs')).href)).operatorOf;
  const key = operatorOf(String(urlOrHost || '').replace(/^\./, ''));   // a cookie's own domain often has a leading dot ("this domain and under it"): operatorOf reads past it either way, but strip it for a clean lane name
  return key || '';
}
/** does this cookie mean the site now knows who you are, not just a passing preference? httpOnly (the page cannot even read it, so a server put it there on purpose) or one that
 *  outlives the browsing session (a plain "remembered" cookie) — either is worth a lane of its own. One the page set itself, gone when the tab closes, usually is not. */
function looksLikeSignIn(cookie) { return !!(cookie && (cookie.httpOnly || cookie.session === false)); }
/** may this sign-in use the lane it is asking for? `holds`: the sign-in the lane already belongs to, or '' for one that holds none yet. 'first' claims an empty lane; 'same' is
 *  already this lane's own and changes nothing; 'conflict' is a second, different sign-in asking for a lane that is already somebody else's — refused, and given one of its own instead. */
function laneFit(holds, key) { return !key || holds === key ? 'same' : !holds ? 'first' : 'conflict'; }
/** the partition a lane's own sign-in lives in, named from the lane key alone: the same site always lands in the same lane, restart or not, with
 *  nothing else to remember. `persist:` (Electron's own prefix) because a sign-in is exactly the kind of thing worth keeping past a restart. */
const lanePartition = (key) => `persist:foldbase-lane-${encodeURIComponent(key)}`;

module.exports = { isWebUrl, originOf, permissionName, uniquePath, isProgram, shortcutOf, PERMISSIONS, TOR_PROXY, TOR_DOWN, torError, torDown, privateIcon, laneKeyFor, looksLikeSignIn, laneFit, lanePartition };
