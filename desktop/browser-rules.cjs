'use strict';
// The rules the desktop host applies to what a page does, kept apart from Electron so they can be read and tested on their own (browser-host.cjs is the host that uses them).
// What typed text means in the address bar, and what the screen offers, are Foldbase's own (app/browser-core.mjs); this is only what the host enforces.
const { existsSync } = require('node:fs');
const path = require('node:path');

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
module.exports = { isWebUrl, originOf, permissionName, uniquePath, isProgram, shortcutOf, PERMISSIONS };
