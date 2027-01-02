// use-page.mjs: what use.html does. A visitor opens an app somebody made (maker.mjs) and uses it, with no account and no word about one; what they enter is theirs.
// Behind that they are a node of their own (portal-node.mjs, AN APP'S SEAT), made on this device the first time something is kept. The same node holds every app they use here, and portal.html lists them.
// The app itself never sees a key: it runs in a frame with no address of its own (use-frame.html), and asks for `save`, `mine` and the rest down one port. Whether its maker may read is asked here, outside it.
import * as Maker from './maker.mjs';
import * as Node from './portal-node.mjs';
import * as P from './portal.mjs';
import * as Login from './keys/ins-pattern/keylogin.mjs';
import { newRecoveryKey } from './keys/ins-figure/recovery.mjs';
import { run } from './apprun.mjs';

const KEPT = 'foldbase-node', COPY = 'foldbase-node-copy';   // the first is portal-page.mjs's: one node for both pages
const LOOK = 15_000, FRESH = 4;   // typed gap: hand-set. How often the maker's word is looked for, and every how many looks the app itself
const $ = (id) => document.getElementById(id), main = $('app'), bar = $('bar'), sheet = $('sheet');
const store = { get: (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } } };
const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (k === 'on') for (const [name, fn] of Object.entries(v)) node.addEventListener(name, fn); else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  node.append(...kids.filter((x) => x != null && x !== false)); return node;
};
const button = (label, run, cls = '') => el('button', { type: 'button', class: cls, on: { click: run } }, label);
const download = (name, text, type) => { const url = URL.createObjectURL(new Blob([text], { type })), a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); };

let app = null, me = store.get(KEPT), secret = me && P.unhex(me.secret), account = null, replies = [], news = () => {}, stop = null, state = '', armed = '', blocked = false;
const seat = () => account && app && Node.seatOf(account, app.key);

/* ---- the node ---- */
/** this device's own copy, so that nothing waits for a server and nothing is lost with one. Bound to its secret: a copy of somebody who signed out here is not taken up by the next */
const keepHere = (a = account) => { blocked = !store.set(COPY, { of: me.secret.slice(0, 16), account: a }); };
const copyHere = () => { const c = store.get(COPY); return c && me && c.of === me.secret.slice(0, 16) ? c.account : null; };
async function begin() {   // on the first thing worth keeping, and not before: somebody who only looks leaves nothing behind
  if (!me) { const key = newRecoveryKey(); me = { secret: P.hex(await Login.secretFromKey(key)), how: 'key', key, saved: false, relay: app.relay }; secret = P.unhex(me.secret); store.set(KEPT, me); }
  account ||= copyHere() || await Node.newAccount();
  if (!seat()) { account.portals.push(await Node.newSeat(app)); keepHere(); }
  return seat();
}
/* settling with the server: one at a time, and again if something changed meanwhile. Tabs of one device take turns */
let settling = null, again = false, later = 0;
const turn = (f) => (navigator.locks ? navigator.locks.request('foldbase-node', f) : f());
function settle() {
  if (!account || !me) return Promise.resolve();
  if (settling) { again = true; return settling; }
  clearTimeout(later); state = 'Saving\u2026'; drawBar();
  settling = turn(async () => { const c = copyHere(); if (c) Node.joined(account, structuredClone(c)); await Node.settle(me.relay, secret, account, { keep: keepHere }); })
    .then(() => { state = ''; }, (e) => { state = e.code === 'offline' ? 'Offline' : 'Not sent yet'; later = setTimeout(settle, 20_000); })
    .finally(() => { settling = null; drawBar(); news(); if (again) { again = false; settle(); } });
  return settling;
}
addEventListener('online', () => settle());

/* ---- what the app may ask for ---- */
let asking = null;
/** once for each app, before its maker can read anything: outside the app, where it cannot press the button itself */
const ask = () => (asking ||= new Promise((done) => {
  const say = (on) => { sheet.removeEventListener('cancel', no); sheet.close(); asking = null; done(on); }, no = (e) => { e.preventDefault(); say(false); };
  sheet.addEventListener('cancel', no);
  sheet.replaceChildren(el('h1', {}, `Let ${app.name} read what you enter?`), el('div', { class: 'note' }, 'You can stop any time.'), el('div', { class: 'row' }, button('Share', () => say(true), 'go'), button('Keep to myself', () => say(false)))); if (!sheet.open) sheet.showModal();
}));
const changed = () => { keepHere(); news(); settle(); };
const api = {
  async save(table, values) {
    const s = await begin();
    if (!s.said) { const on = await ask(); s.said = Date.now(); s.shared = on; }
    const id = Node.put(s, table, values); changed(); return id;
  },
  async change(id, values) { const s = seat(), had = s && s.records[id]; if (!had || had.gone) throw new Error('That is not here.'); Node.put(s, had.t, values, id); changed(); return id; },
  async remove(id) { const s = seat(); if (s && Node.drop(s, id)) changed(); },
  async mine(table) { const s = seat(); return s ? Node.live(s).filter((r) => table == null || r.t === table).map((r) => ({ id: r.id, table: r.t, at: r.at, values: r.v })) : []; },
  async shown() { return app.shown; },
  async replies() { return replies; },
};

/* ---- the line that is ours ---- */
const words = (v) => [].concat(v).map((x) => (x && x.name) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
function drawBar() {
  const s = seat(), n = s ? Node.live(s).length : 0; bar.hidden = !s; if (!s) return;
  const who = s.shared ? `Shared with ${app.name}` : s.out && s.out !== 'none' ? 'Stopping\u2026' : 'Only you can read this';
  bar.replaceChildren(button('', openSheet)); bar.firstChild.append(el('span', {}, who), el('span', { class: 'end' }, state || `Mine (${n})`));
  if (sheet.open && !asking) drawSheet();
}
function openSheet() { armed = ''; drawSheet(); if (!sheet.open) sheet.showModal(); }
const twice = (label, again_, run) => button(armed === label ? again_ : label, () => { if (armed === label) { armed = ''; run(); } else { armed = label; drawSheet(); } }, 'quiet');
function drawSheet() {
  const s = seat(); if (!s) { sheet.close(); return; }
  const on = (yes) => { Node.share(s, yes); changed(); drawSheet(); }, L = Node.live(s).reverse();
  sheet.replaceChildren(...[
    el('div', { class: 'row ends' }, el('h1', {}, s.shared ? `${app.name} can read this` : 'Only you can read this'), button('Close', () => sheet.close())),
    el('div', { class: 'row' }, s.shared ? button('Stop sharing', () => on(false), 'go') : button('Share', () => on(true), 'go')),
    me.how === 'key' && !me.saved && el('div', { class: 'card' }, el('div', {}, 'Your key, for another device'), el('div', { class: 'key' }, me.key), button('Save', () => { saveKey(); drawSheet(); })),
    blocked && el('div', { class: 'note' }, 'This browser keeps nothing. Save your key.'),
    ...L.map((r) => el('div', { class: 'card' }, el('dl', {}, ...Object.entries(r.v).filter(([, v]) => v !== '' && v != null).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, words(v))])), button('Remove', () => { Node.drop(s, r.id); changed(); drawSheet(); }, 'quiet'))),
    el('div', { class: 'row' }, button('Download', () => download(`${app.name}.json`, JSON.stringify(Node.live(s).map((r) => ({ table: r.t, at: new Date(r.at).toISOString(), ...r.v })), null, 2), 'application/json'), 'quiet'), el('span', {}, ' '),
      button('My other apps', () => { location.href = './portal.html'; }, 'quiet'), el('span', {}, ' '),
      twice('Delete all of it', 'Press again to delete', () => { Node.giveUp(account, s); replies = []; sheet.close(); changed(); drawBar(); })),
  ].filter(Boolean));
}
function saveKey() { download('key.txt', `Your key for ${app.name} and other apps\n\n${me.key}\n\nOn another device, open ${new URL('./portal.html', location.href).href} and enter it.\nAnyone with this key can read and change what you entered.\n`, 'text/plain'); me.saved = true; store.set(KEPT, me); }

/* ---- opening ---- */
let looks = 0;
async function look() {
  if (document.hidden) return;
  try {
    const s = seat(); let fresh = false;
    if (s && s.shared) { const v = await Node.readView(account, s), now = v && Array.isArray(v.replies) ? v.replies.slice(-200).map((r) => ({ text: String(r.text), at: Number(r.at) || 0 })) : []; if (JSON.stringify(now) !== JSON.stringify(replies)) { replies = now; fresh = true; } }
    if (++looks % FRESH === 0) { const now = await Maker.openApp(location.hash); if (now.at > app.at) { const page = now.html !== app.html; app = now; if (page) start(); else fresh = true; } }
    if (fresh) news();
  } catch { /* looked for again */ }
}
function start() {
  if (stop) stop(); document.title = app.name; const frame = el('iframe', { title: app.name }); main.replaceChildren(frame);
  stop = run(frame, new Map([['index.html', new TextEncoder().encode(app.html).buffer]]), { page: './use-frame.html', api, news: (f) => { news = f; }, save: (name, bytes) => download(name, bytes, 'application/octet-stream'), get: async () => { throw new Error('no'); } });
}
async function open() {
  app = await Maker.openApp(location.hash);
  if (me) { account = copyHere(); if (!account) { try { account = await Node.loadAccount(me.relay, secret); } catch { /* as with none yet: joined when the server answers */ } } }
  start(); drawBar(); if (seat()) settle(); look(); setInterval(look, LOOK);
}
addEventListener('hashchange', () => location.reload());
open().catch((e) => { main.replaceChildren(el('p', { id: 'wait', role: 'status' }, e.message || String(e))); document.title = 'Foldbase'; });
