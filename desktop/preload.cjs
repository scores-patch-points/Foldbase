'use strict';
// What Foldbase's Browser screen is given to show pages with, in this app: the Chromium inside it, one native view per tab. Each call is a message to the main
// process (browser-host.cjs); what happens to a page comes back as events through `subscribe`. The page finds this as window.foldbaseHost.browser, exactly where
// it looks for it (app/index.html: openBrowser), so Browse is a real browser here and a framed one anywhere else.
const { contextBridge, ipcRenderer } = require('electron');
const CH = 'foldbase:browser:';
const PH = 'foldbase:passwords:';
const XH = 'foldbase:extensions:';
/** Electron puts "Error invoking remote method '<channel>': Error: " before what the main process said: the screen shows only what was said */
const plain = (message) => { const m = String(message || ''), head = "Error invoking remote method '"; if (!m.startsWith(head)) return m; const rest = m.slice(m.indexOf("': ", head.length) + 3); const at = rest.indexOf(': '); return at > 0 && rest.slice(0, at).endsWith('Error') && !rest.slice(0, at).includes(' ') ? rest.slice(at + 2) : rest; };
const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args).catch((e) => { throw new Error(plain(e && e.message)); });
const call = (name, ...args) => invoke(CH + name, ...args);
const pcall = (name, ...args) => invoke(PH + name, ...args);
const xcall = (name, ...args) => invoke(XH + name, ...args);
const chromium = (navigator.userAgent.split('Chrome/')[1] || '').split(' ')[0];

const browser = {
  features: ['tabs', 'private', 'tor', 'find', 'zoom', 'downloads', 'permissions', 'print', 'bookmarks', 'clear', 'send', 'signins', 'watch', 'pageText'],
  surface: true,
  about: [
    'Pages are drawn by Chromium, the engine this app is built on: one sandboxed view for each tab.',
    'Camera, microphone, location, notifications and the like are asked for site by site, and refused when you say no. Nothing else a page may reach for (USB, serial, HID) is offered to it.',
    'Every tab keeps its cookies and storage to itself, in memory, and they go when it closes. Pages opened from a tab share with it. A sign-in you keep is held apart, and used in a tab only when you say so.',
    'This does not make you a stranger from one tab to the next: every tab has this computer\u2019s address and this browser\u2019s look, and a site can know you by those.',
    'Private tabs keep nothing, and are never offered a sign-in you kept.',
    'What this page is doing (in the menu) watches one tab, only while it is open. It takes names and counts, never what you type or what a page says, and keeps none of it.',
    'Logins you save live on this computer, sealed with its own key: the Logins panel fills them into the site they belong to.',
    'Extensions are unpacked folders you point at: they load on every start, into Foldbase\u2019s own window and not into the pages in tabs. A restart applies a change.',
    'Not done here: blocking third-party cookies.',
  ],
  open: (tab) => call('open', tab),
  close: (id) => call('close', id),
  show: (id) => call('show', id || ''),
  bounds: (box) => call('bounds', box),
  navigate: (id, url) => call('navigate', id, url),
  action: (id, action) => call('action', id, action),
  find: (id, text, options) => call('find', id, text, !!(options && options.forward), !!(options && options.next)),
  findStop: (id) => call('action', id, 'findStop'),
  zoom: (id, _direction, factor) => call('zoom', id, factor),
  /** your sign-in on the site a tab is on: 'use' the kept one here, 'always' or only 'sometimes', 'keep' the one just made or 'no', 'leave' it in this tab */
  signin: (id, what) => call('signin', id, what),
  signins: () => call('signins'),
  /** "What this page is doing": watch a tab's page while the panel is open, and what was seen so far (names, addresses, counts) */
  watch: (id, on) => call('watch', id, !!on),
  doing: (id) => call('doing', id),
  /** the words of the page in a tab, for a reader on this computer: never a private tab's, and where a sign-in is in use only after the person said yes (`asked`) */
  pageText: (id, asked) => call('pageText', id, asked === true),
  keptSignin: (site, what) => call('keptSignin', site, what),
  continueWithoutTor: (id) => call('continueWithoutTor', id),
  /** a tab goes through the person's other computer, or stops doing so */
  throughHome: (id, on) => call('throughHome', id, on === true),
  print: (id) => call('action', id, 'print'),
  answer: (request, allow) => call('answer', request, !!allow),
  download: (id, action) => call('download', id, action),
  clear: (what) => call('clear', !!(what && what.cookies), !!(what && what.cache)),
  configure: (settings) => call('configure', !!(settings && settings.keep), !!(settings && settings.tor)),
  /** top strip: in/out traffic that touches Foldbase data + firewall/VPN/proxy facts */
  net: () => call('net'),
  traffic: (n) => call('traffic', n),
  subscribe(listener) { const f = (_event, ev) => listener(ev); ipcRenderer.on(CH + 'event', f); return () => ipcRenderer.removeListener(CH + 'event', f); },
  dispose: () => call('dispose'),
};
/** the logins this computer keeps: sealed with the operating system's own key, filled into the tab showing that site */
const passwords = {
  available: () => pcall('available'),
  list: () => pcall('list'),
  remove: (origin) => pcall('remove', origin),
  scrape: (tabId) => pcall('scrape', tabId),
  fill: (tabId) => pcall('fill', tabId),
  save: (origin, username, password) => pcall('save', origin, username, password),
};
/** unpacked extensions, loaded on every start */
const extensions = {
  list: () => xcall('list'),
  add: () => xcall('add'),
  remove: (folder) => xcall('remove', folder),
  restart: () => xcall('restart'),
};
/** what this computer has to lend: processor, memory, disk */
const system = () => invoke('foldbase:system');
/** what is running on this computer, and stopping it (app/running.mjs) */
const running = (q) => invoke('foldbase:running', q);
const update = () => invoke('foldbase:update');   // the page met something from a newer Foldbase: look now. Takes nothing from the page
/** setting up the person's own Cloudflare server and claiming it, done by the app itself (claim-run.cjs). One channel; what it answers is listed there. */
const ask = (what, arg) => invoke('foldbase:cloud', what, arg);
const cloud = {
  start: (options) => ask('start', options),
  state: () => ask('state'),
  place: (box) => ask('place', box),
  show: (view) => ask('show', view),
  go: (address) => ask('go', address),
  answer: (yes) => ask('answer', yes),
  claimed: () => ask('claimed'),
  ownMail: () => ask('ownMail'),
  stop: () => ask('stop'),
  subscribe(listener) { const f = (_event, now) => listener(now); ipcRenderer.on('foldbase:cloud:event', f); return () => ipcRenderer.removeListener('foldbase:cloud:event', f); },
};
/** the person's own Google (gmail-signin.cjs): reading their Gmail, and keeping a space in their Drive. The sign-in happens in their own browser and the tokens stay in the main process. The page gets mail, or a file's locked bytes, never a token. */
const gask = (what, arg) => invoke('foldbase:gmail', what, arg);
const drive = { status: () => gask('drivestatus'), signIn: () => gask('drivesignin'), forget: () => gask('driveforget'), call: (ask) => gask('drive', ask) };
const gmail = { status: () => gask('status'), setup: (client) => gask('setup', client), signIn: () => gask('signin'), cancel: () => gask('cancel'), signOut: () => gask('signout'), get: (path) => gask('get', path), contacts: (page) => gask('contacts', page), unread: () => gask('unread'), pickup: (ask) => gask('pickup', ask), ownStatus: () => gask('ownstatus'), ownMake: (ask) => gask('ownmake', ask), copy: (ask) => gask('copy', ask), signInFull: (ask) => gask('signinfull', ask), outside: () => gask('outside'), key: (ask) => gask('key', ask), box: (ask) => gask('box', ask), html: (ask) => gask('html', ask), view: (url) => gask('view', url), place: (box) => gask('place', box), hide: () => gask('hide'), drive };
/** this computer as a public place, and places only a program can reach (reach.cjs) */
const rask = (what, ...a) => invoke(`foldbase:reach:${what}`, ...a);
const reach = { status: () => rask('status'), start: () => rask('start'), stop: () => rask('stop'), allow: (boxes, space) => rask('allow', boxes, space), subscribe(listener) { const f = (_event, now) => listener(now); ipcRenderer.on('foldbase:reach:event', f); return () => ipcRenderer.removeListener('foldbase:reach:event', f); } };
const places = { add: (kind, secret) => rask('add', kind, secret), find: () => rask('find'), drop: (route) => rask('drop', route), open: (host, kind) => rask('open', host, kind), site: (secret, files) => rask('site', secret, files), siteEnd: (secret) => rask('siteEnd', secret), judge: (texts) => rask('judge', texts), checker: () => rask('checker'), wayback: (name, html) => rask('wayback', name, html), saved: (stop) => rask('saved', stop), carry: (url, o) => rask('carry', url, o), archiveKeys: () => rask('archiveKeys'),
  /** which of the person's own computers browsing may go through, and whether theirs may come through here (own-way.cjs). `sign` signs in the page: no key leaves it */
  way: (c, sign) => { signer = sign; return rask('way', c); } };
let signer = null; ipcRenderer.on('foldbase:reach:sign', async (_e, id, text) => { let sig = ''; try { sig = await signer(text); } catch { /* it will not sign that */ } rask('signed', id, sig).catch(() => {}); });
/** Radio (LoRa) through Reticulum, run by the main process (radio.cjs): the page gets status and switches, never a serial port */
const dask = (what, ...a) => invoke(`foldbase:radio:${what}`, ...a);
const radio = { status: () => dask('status'), start: (o) => dask('start', o), stop: () => dask('stop'), remove: () => dask('remove'), ask: (to, url) => dask('ask', to, url), send: (to, text) => dask('send', to, text), take: (seen) => dask('take', seen) };
/** a project as a sealed disk on this computer (disk.cjs): opened only after Touch ID, asked by the main process */
const zask = (what, ...a) => invoke(`foldbase:disk:${what}`, ...a);
const disk = { status: () => zask('status'), open: (o) => zask('open', o), close: (id) => zask('close', id), drop: (id) => zask('drop', id), list: (id) => zask('list', id), manifest: (id, m) => zask('manifest', id, m), put: (id, rel, at, bytes) => zask('put', id, rel, at, bytes), read: (id, rel, from, to) => zask('read', id, rel, from, to), remove: (id, rel) => zask('remove', id, rel) };
/** Foldbase kept in the Mac's vault (vault/start.cjs): this window's storage is memory only. What was there is put back before the page runs; what is written goes to the vault (accounts.js, vault-page.mjs) */
const kept = process.argv.includes('--foldbase-vault') ? ipcRenderer.sendSync('foldbase:keep:settings') : null;
if (kept) for (const [k, v] of kept) localStorage.setItem(k, v);
if (kept) contextBridge.exposeInMainWorld('foldbaseKeep', { set: (k, v) => ipcRenderer.send('foldbase:keep:set', k, v), ask: (op, name, body, fresh) => invoke('foldbase:keep', op, name, body, fresh) });
// Foldbase running from a sealed drive (desktop/drive-boot.cjs): where its files are asked for, an address and a name; elsewhere there is none
const drv = process.argv.find((a) => a.startsWith('--foldbase-drive=')), sealed = drv ? JSON.parse(decodeURIComponent(drv.slice(17))) : null;
/** a passkey, used in the person's own browser (passkey-door.cjs): what comes back is sealed to the page */
const passkey = { ask: (asked) => invoke('foldbase:passkey', 'ask', asked), cancel: () => invoke('foldbase:passkey', 'cancel') };
contextBridge.exposeInMainWorld('foldbaseHost', { browser, passwords, extensions, system, running, cloud, gmail, passkey, reach, places, update, radio, disk, sealed });
