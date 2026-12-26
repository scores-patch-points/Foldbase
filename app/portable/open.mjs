// open.mjs: opening and saving a .phr (portable/phr.mjs) in the app, in a browser tab or from the one-file app (portable/bundle.mjs). The HTML is the
// app; the .phr is the data. Sealing and checking are the engine's own (exportFile, importFile, a join from a file): nothing here holds a key to anything.
//
// WHICH VERSION WROTE WHAT. The app notes its own version (the sha-256 of the app file) in the space's log as an 'app+' entry when a device first uses
// it, so entries a device wrote after that note were written with that version. It is a claim by the writer, like computed.mjs's 'claimed': it is read
// and shown, and it never decides what code runs. A new version arrives only as a file a person chooses to open, after checkApp says who signed it.
import { toPhr, fromPhr, EXTENSION } from './phr.mjs';
import { assemble, collect, appText } from './bundle.mjs';
import { openFileLink, readSpaceFile } from '../space-file.mjs';
import { dataIn } from '../drive-html.mjs';
import * as core from '../vendor/pharos/core.mjs';
import { newRecoveryKey, normalizeRecoveryKey } from '../keys/ins-figure/recovery.mjs';
import { TRUST, approvals, check, enforced, sha256hex } from '../release.mjs';

export const APP_FILE = 'foldbase.html';
const te = new TextEncoder();
// a .phr is read before any space is open, so the cube its records are placed on is given to the core here (the same cells the app opens with)
const cube = async () => core.configure({ cells: await (await fetch('./vendor/pharos/cells.json')).json() });
const b64 = (u) => btoa(String.fromCharCode(...u)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** this app's version, when it is running out of one file: the sha-256 of that file */
export async function version(portable = globalThis.window?.EODB_PORTABLE) {
  return portable ? sha256hex(te.encode(assemble({ app: portable.parts.app, loader: portable.parts.loader }))) : '';
}

/** Has foldbase.org a newer one-file app than this one? A file opened from disk cannot replace itself, so the answer is something to save. null when it is the same, when nothing answered, or when
 *  releases are signed (then a plain copy from the site is no approval: checkApp). `save()` gives it to the person only if it is the bytes that were named. */
export const NEWEST = 'https://foldbase.org/';
export async function newest({ mine, get = globalThis.fetch, trust = TRUST, give = download } = {}) {
  mine ??= await version();
  if (!mine || enforced(trust)) return null;
  const r = await get(`${NEWEST}portable.json`, { cache: 'no-store' }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r || typeof r.version !== 'string' || r.version === mine) return null;
  return { version: r.version, save: async () => {
    const x = await get(NEWEST + APP_FILE, { cache: 'no-store' }); if (!x.ok) throw new Error('It could not be fetched. Try again later.');
    const bytes = new Uint8Array(await x.arrayBuffer());
    if (await sha256hex(bytes) !== r.version) throw new Error('What came is not what was named. Try again later.');
    give(APP_FILE, bytes);
  } };
}

/** [{ id, writer, version }] over a view in log order: what each entry was written with, as far as its writer said */
export function wroteWith(view) {
  const now = new Map(), out = [];
  for (const e of view) {
    if (e.op === 'app+' && typeof e.body?.version === 'string') now.set(e.writer, e.body.version.slice(0, 64));
    out.push({ id: e.id, writer: e.writer, version: now.get(e.writer) || '' });
  }
  return out;
}
export const adoptions = (view) => view.filter((e) => e.op === 'app+' && typeof e.body?.version === 'string').map((e) => ({ writer: e.writer, version: e.body.version.slice(0, 64), at: String(e.body.at || '').slice(0, 30) }));

/** note this version in the space's history, once per device per change of version */
export function noteVersion(engine, v, at = new Date().toISOString()) {
  if (!v || engine.mirror) return false;
  const mine = adoptions(engine.view()).filter((a) => a.writer === engine.writer).pop();
  if (mine && mine.version === v) return false;
  engine.append('app+', { version: v, at });
  return true;
}

/** may `html` (an app file's bytes) be taken as a newer version? Only with enough signatures over exactly these bytes. With no signers named it never is. */
export async function checkApp(html, release, trust = TRUST) {
  const hash = await sha256hex(html);
  if (!release || release.files?.[APP_FILE] !== hash) throw new Error('that approval is not for this file');
  return { by: await check(release, release.commit, trust), version: hash };
}

/** what a .phr holds, opened with its key: { link, sealed, carry, by, saved } */
export async function readPhr(bytes, key) {
  const k = normalizeRecoveryKey(key) || String(key);
  if (globalThis.window) await cube();
  const { sealed, by, saved } = await fromPhr(bytes);
  const carry = await (await readSpaceFile(sealed)).carrier.get('@link');
  if (!carry) throw Object.assign(new Error('this file opens only on a device already linked to its Foldbase'), { code: 'NOT_FOR_NEW' });
  let link; try { link = await openFileLink(sealed, k); } catch (e) { throw Object.assign(new Error('That key did not open this file (or the file has been changed).'), { code: 'WRONG_KEY', cause: e }); }
  return { link, sealed, carry, key: k, by, saved };
}

/** the space as .phr bytes under `key`. A device that made the space writes the way in itself; a device that joined carries the one it was given, unchanged. */
export async function makePhr(engine, { key, carry = null, by = '', routes = [], noFiles = false }) {
  const made = carry ? await engine.exportFile({ carry: { bytes: carry, password: key }, noFiles }) : await engine.exportFile({ password: key, own: true, routes, noFiles });
  return { bytes: await toPhr(made.blob, { by }), leftOut: made.leftOut, missing: made.missing, files: made.files };
}

// ---- the page's part ---------------------------------------------------------------------------------------------------------------------------------
const doc = () => globalThis.document;
function h(tag, props = {}, ...kids) {   // text only: nothing read from a file is ever markup
  const e = doc().createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
  e.append(...kids.filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const download = (name, bytes) => { const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })), a = h('a', { href: url, download: name }); doc().body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); };
const KEPT = 'eodb-portable-space';   // the name of the space last opened from a .phr here: a name, nothing else
const linkKept = (name) => `eodb-portable-link:${name}`;   // the way in, still locked under the key: ciphertext

let session = { key: null, carry: null, handle: null, saved: -1 };

/** the first screen of the one-file app. Resolves when a space is chosen: { key } to open the kept one with, or {} to go on as the app does */
export function start(boot, { listSpaces, rememberSpace }) {
  const inside = dataIn(doc().getElementById('eodb-phr') ? `<script type="text/plain" id="eodb-phr">${doc().getElementById('eodb-phr').textContent}</script>` : '');
  return new Promise((done) => {
    let file = null;
    const say = h('p', { id: 'phr-say', role: 'status', class: 'note' });
    const key = h('input', { id: 'phr-key', class: 'txt', type: 'text', placeholder: 'Recovery key (FBRK-…)', 'aria-label': 'Recovery key', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
    const chosen = h('p', { class: 'note' });
    const take = (f, handle = null) => { file = f; session.handle = handle; chosen.textContent = f ? f.name : ''; say.textContent = ''; };
    const picker = h('input', { id: 'phr-file', type: 'file', accept: EXTENSION, onchange: (e) => take(e.target.files[0]) });
    const finish = (out) => { card.remove(); doc().body.classList.remove('booting'); done(out); };
    async function open() {
      try {
        if (!file && !inside) { say.textContent = 'Choose your .phr file first.'; return; }
        say.textContent = 'Opening…';
        const got = await readPhr(file ? new Uint8Array(await file.arrayBuffer()) : inside, key.value);
        const B = await boot, rootId = (await sha256hex(te.encode(B.rootOf(got.link)))).slice(0, 8);
        const name = `${B.spaceOf(got.link) || 'Foldbase'} (${rootId})`;
        const had = (await B.keymodeFor(name)) != null;
        if (!had) await B.addFromFile(name, got.link, got.sealed, got.key);
        localStorage.setItem(KEPT, name); localStorage.setItem(linkKept(name), b64(got.carry));
        if (!listSpaces().includes(name)) rememberSpace(name, null); else sessionStorage.setItem('eodb-space', name);
        sessionStorage.setItem('eodb-space', name);
        session = { ...session, key: got.key, carry: got.carry };
        finish({ key: got.key, merge: had ? got.sealed : null });
      } catch (e) { say.textContent = e && e.message || String(e); }
    }
    async function cont() {
      const name = localStorage.getItem(KEPT), k = normalizeRecoveryKey(key.value) || key.value;
      try {
        const B = await boot; sessionStorage.setItem('eodb-space', name);
        const e = await B.open({ space: name, passphrase: k, autosync: false }); if (!e) { say.textContent = 'That key did not open what is kept here.'; return; }
        e.close();
        session = { ...session, key: k, carry: unb64(localStorage.getItem(linkKept(name)) || '') };
        finish({ key: k });
      } catch (e) { say.textContent = e && e.message || String(e); }
    }
    const card = h('div', { id: 'phr-start', style: 'position:fixed;inset:0;z-index:2147483000;background:var(--bg,#fff);color:var(--ink,#111);overflow:auto;padding:24px;font:15px/1.5 system-ui',
      ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); take(e.dataTransfer.files[0]); } },
    h('div', { style: 'max-width:460px;margin:6vh auto' },
      h('h2', {}, inside ? 'Enter your code' : 'Open your data'),
      h('p', {}, inside ? 'Google sign-in does not work in a saved file.' : 'This file is the app. Your data is a .phr file: choose it, or drop it here, and type its recovery key.'),
      !inside && globalThis.showOpenFilePicker ? h('button', { class: 'b', type: 'button', onclick: async () => { try { const [fh] = await showOpenFilePicker({ types: [{ description: 'Foldbase data', accept: { 'application/octet-stream': [EXTENSION] } }] }); take(await fh.getFile(), fh); } catch (e) { /* closed without choosing */ } } }, 'Choose and save back to the same file') : null,
      inside ? null : h('p', {}, picker), chosen, key,
      h('p', {}, h('button', { id: 'phr-open', class: 'b p', type: 'button', onclick: open }, 'Open'), ' ',
        localStorage.getItem(KEPT) ? h('button', { id: 'phr-continue', class: 'b', type: 'button', onclick: cont }, 'Continue with what is kept here') : null, ' ',
        h('button', { id: 'phr-new', class: 'b g', type: 'button', onclick: () => finish({}) }, 'Start without a file')),
      say));
    doc().body.append(card);
  });
}

/** save the open space: into the file it came from where the browser allows that, else as a download */
export async function save(engine) {
  const v = await version();
  noteVersion(engine, v);
  let made = null;
  if (!session.key) session.key = newRecoveryKey();
  const make = () => makePhr(engine, { key: session.key, carry: session.carry, by: v,
    // the ways this copy of the app syncs by, so that the file, opened elsewhere, can reach this space's devices again
    routes: typeof DEFAULT_ROUTES === 'undefined' ? [] : DEFAULT_ROUTES });   // eslint-disable-line no-undef
  let out;
  try { out = await make(); } catch (e) {
    if (!session.carry || !e || e.code !== 'KEY_CHANGED') throw e;
    session.carry = null; out = await make();   // the way in the last file carried is from before a change of key: a new one, where this device may make it
  }
  const fresh = !session.carry;
  if (session.handle) { const w = await session.handle.createWritable(); await w.write(out.bytes); await w.close(); made = session.handle.name; }
  else { made = `foldbase-${new Date().toISOString().slice(0, 10)}${EXTENSION}`; download(made, out.bytes); }
  if (fresh) { session.carry = await (await readSpaceFile((await fromPhr(out.bytes)).sealed)).carrier.get('@link'); }
  session.saved = engine.view().length;
  return { ...out, name: made, key: session.key, fresh };
}

/** the one-file app's bar: save, and a warning before the tab closes with changes in no file */
export function bar(engine) {
  const say = h('span', { id: 'phr-status', role: 'status' });
  const b = h('button', { id: 'phr-save', class: 'b p', type: 'button', onclick: async () => {
    b.disabled = true; say.textContent = 'Sealing…';
    try {
      const r = await save(engine());
      say.textContent = ` Saved ${r.name}.${r.leftOut.length + r.missing.length ? ` Not in it: ${[...r.leftOut, ...r.missing].map((x) => x.name).join(', ')}.` : ''}${r.fresh ? ` Its recovery key, shown once, keep it apart from the file: ${r.key}` : ''}`;
    } catch (e) { say.textContent = ` ${e && e.message || e}`; }
    b.disabled = false;
  } }, 'Save .phr');
  doc().body.append(h('div', { id: 'phr-bar', style: 'position:fixed;left:8px;bottom:8px;z-index:2147482000;max-width:70vw;background:var(--s2,#eee);color:var(--ink,#111);border-radius:8px;padding:6px;font:13px system-ui;user-select:text' }, b, say));
  session.saved = engine().view().length;
  addEventListener('beforeunload', (e) => { if (engine().view().length !== session.saved) { e.preventDefault(); e.returnValue = ''; } });
}

/** the app as one file, made in this page from the app's own files (portable/build.mjs makes the same bytes) */
export async function downloadApp() {
  const bytes = await appBytes(); download(APP_FILE, bytes);
  return { version: await sha256hex(bytes) };
}
/** the one-file app's bytes, made from the app's own files */
export async function appBytes() {
  const portable = globalThis.window?.EODB_PORTABLE;
  if (portable) return te.encode(assemble({ app: portable.parts.app, loader: portable.parts.loader }));
  const parts = await collect(async (p) => { const r = await fetch(new URL(`../${p}`, import.meta.url)); return r.ok ? r.text() : null; });
  if (parts.missing.length) throw new Error(`could not read: ${parts.missing.join(', ')}`);
  return te.encode(assemble({ app: appText(parts) }));
}
