// vault-move.mjs: copies a Foldbase out of this browser's storage into the Mac's vault, and compares every piece. It runs once, in a hidden window of the desktop app, with Foldbase itself closed (desktop/vault/start.cjs).
// THE OLD COPY IS ONLY READ. Whether the vault's copy counts is decided after this has finished, by one switch in the vault: stopped anywhere, the old one is still the Foldbase, and the next try begins again.
//   A space with a password is copied as it is, sealed, without opening it. One without has a key this browser will not give out: it is opened, and sealed again under a key kept in the vault.
import * as B from './vendor/pharos/browser-store.mjs';
import { vaultPlace, mediaKept, largeKept, folderKept, boxKept, each, encode } from './vault-page.mjs';
import { runs } from './bulk-places.mjs';
import { idsOf, isLocked, pieceAt } from './media-lock.mjs';
import { deviceBox } from './google-key.mjs';
import * as Stay from './keys/sig-figure/stay.mjs';

const te = new TextEncoder(), same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const bad = (what) => Object.assign(new Error('It did not check out. Nothing was changed.'), { what });
const text = (v) => encode(v);   // two values are the same when their bytes are
const read = (db, store, f) => new Promise((yes, no) => { const t = db.transaction(store, 'readonly'), q = f(t.objectStore(store)); t.oncomplete = () => yes(q.result); t.onerror = t.onabort = () => no(t.error); });
const openDb = (name) => new Promise((yes, no) => { const q = indexedDB.open(name); q.onsuccess = () => yes(q.result); q.onerror = () => no(q.error); });

async function store(ask, name, space, n) {
  const from = (await B.autoBackend(name)).backend, to = vaultPlace(ask, name), mode = await from.getMeta('keymode'); if (mode === undefined && !(await from.streams()).length) return;
  if (await from.getMeta('rekey') !== undefined) throw Object.assign(new Error('Open that Foldbase once more, then try again.'), { what: 'rekey' });   // a change of password stopped half way: its own next open finishes it
  if (mode === 'passphrase') {
    for (const id of await from.streams()) {
      const all = await from.chunks(id); await each(all, (c) => to.putChunk(id, c.seq, c.record)); const back = await to.chunks(id);
      if (back.length !== all.length) throw bad('entries'); all.sort((a, b) => a.seq - b.seq).forEach((c, i) => { if (back[i].seq !== c.seq || !same(new Uint8Array(c.record.iv), back[i].record.iv) || !same(new Uint8Array(c.record.ct), back[i].record.ct)) throw bad('entry'); }); n.pieces += all.length;
    }
    if ((await to.streams()).length !== (await from.streams()).length) throw bad('streams');
    for (const k of await from.metaKeys()) { if (k === 'stay') continue; const v = await from.getMeta(k); if (v === undefined) continue; await to.putMeta(k, v); if (!same(text(v), text(await to.getMeta(k)))) throw bad('meta'); }
    const kept = await Stay.take(from, space); if (kept !== null) { await Stay.keep(to, space, kept); if (await Stay.take(to, space) !== kept) throw bad('stay'); }
    return;
  }
  const called = name.startsWith('eodb-blobs-') ? `${space}-blobs` : space;   // what the engine calls each store: its pieces are sealed to that name
  const a = await B.openBrowserStore({ name: called, backend: from }), old = a.report(); if (old.damaged.length) n.damaged += old.damaged.length;   // pieces that did not open before do not open now: said, not hidden
  const b = await B.openBrowserStore({ name: called, backend: to }), names = a.list(); n.gaps += old.gaps.length;
  for (const s of names) for (let at = 0, { size } = a.stat(s); at < size; at += 4 << 20) { b.append(s, a.read(s, at, Math.min(size, at + (4 << 20)))); await b.flush(); }
  for (const k of await from.metaKeys()) if (typeof k === 'string' && k.startsWith('secret:')) await b.putSecret(k.slice(7), await a.getSecret(k.slice(7)));
  b.close();
  const c = await B.openBrowserStore({ name: called, backend: to });   // opened afresh from the vault, and every stream compared
  if (c.report().damaged.length || c.report().gaps.length || c.list().join('\n') !== names.filter((s) => a.stat(s).size).join('\n')) throw bad('streams');
  for (const s of names) { if (!a.stat(s).size) continue; if (!same(a.read(s, 0), c.read(s, 0))) throw bad('entry'); n.pieces++; }
  for (const k of await from.metaKeys()) if (typeof k === 'string' && k.startsWith('secret:') && !same(new Uint8Array(await a.getSecret(k.slice(7))), new Uint8Array(await c.getSecret(k.slice(7))))) throw bad('secret');
  a.close(); c.close();
}

/** -> { spaces, pieces, settings, media, large, texts, damaged, gaps, left: [what was not copied] }. Throws, with the old copy as it was, if anything does not match */
export async function moveIn(ask) {
  const n = { spaces: 0, pieces: 0, settings: 0, media: 0, large: 0, texts: 0, damaged: 0, gaps: 0, left: [] }, q = async (...a) => { const r = await ask(...a); if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code }); return r; };
  const dbs = (await indexedDB.databases()).map((d) => d.name), top = await navigator.storage.getDirectory(), folders = []; for await (const [name, h] of top.entries()) if (h.kind === 'directory') folders.push(name);
  const spaces = new Set(); for (const x of [...dbs, ...folders.map((f) => f.replace('pharos-', ''))]) for (const b of ['eodb-log-', 'eodb-blobs-']) if (x.startsWith(b)) spaces.add(x.slice(b.length));
  for (const s of [...spaces]) if (s.endsWith('-meta') && spaces.has(s.slice(0, -5)) && folders.includes(`pharos-eodb-log-${s.slice(0, -5)}`)) spaces.delete(s);   // the key database beside a folder, not a space
  for (const space of spaces) { for (const b of ['eodb-log-', 'eodb-blobs-']) if (dbs.includes(b + space) || dbs.includes(`${b}${space}-meta`) || folders.includes(`pharos-${b}${space}`)) await store(ask, b + space, space, n); n.spaces++; }

  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k); await q('put', `l/${k}`, te.encode(v)); const r = await q('get', `l/${k}`); if (!r.there || new TextDecoder().decode(r.body) !== v) throw bad('setting'); n.settings++; }

  for (const name of dbs) {
    if (/^eodb-(log|blobs|nearby|cache)-/.test(name) || /^acct:.*:eodb-cache-/.test(name) || name === 'pharos-mend') continue;   // regex-ok: database names. spaces, done; and what was fetched from elsewhere, which is fetched again
    const m = /(?:^|:)(foldbase-media|eodb-places|foldbase-google-app|foldbase-drive-html:.*)$/.exec(name), plain = m ? m[1] : name, whose = name.slice(0, name.length - plain.length);   // regex-ok: a database's name, after its account's (accounts.js)
    if (plain === 'foldbase-media') {
      const db = await openDb(name), keep = mediaKept(ask, whose);
      for (const id of idsOf(await read(db, 'files', (s) => s.getAllKeys()))) {
        const x = await read(db, 'files', (s) => s.get(id)); let f = x;
        if (isLocked(x)) { const from = (i) => read(db, 'files', (s) => s.get(pieceAt(id, i))); await keep.bring(id, x, from); const back = await keep.fileFor(id); if (!back || !back.head || back.head.n !== x.n || !same(back.head.box, x.box)) throw bad('file'); for (let i = 0; i < x.n; i++) if (!same(await from(i), await back.piece(i))) throw bad('file'); n.media++; continue; }
        if (typeof x.getFile === 'function') { try { f = await x.getFile(); } catch { n.left.push('a video in a folder of yours'); continue; } }
        await keep.keep(id, f); const back = await keep.fileFor(id); if (back.size !== f.size) throw bad('file');
        for (let at = 0; at < f.size; at += 8 << 20) if (!same(new Uint8Array(await f.slice(at, at + (8 << 20)).arrayBuffer()), new Uint8Array(await back.slice(at, at + (8 << 20)).arrayBuffer()))) throw bad('file'); n.media++;
      } db.close();
    } else if (plain.startsWith('foldbase-google-app') || plain.startsWith('foldbase-drive-html')) {
      const any = { valid: () => true, pick: (v) => v }, db = await openDb(name), there = await read(db, 'box', (s) => s.count()); db.close(); const k = await deviceBox({ name, ...any }).load(), box = boxKept(ask, plain, any, whose); if (!k) { if (there) n.left.push('a Google sign-in: sign in again'); continue; }
      await box.save(k); if (JSON.stringify(await box.load()) !== JSON.stringify(k)) throw bad('key');
    } else if (plain === 'eodb-places') { const db = await openDb(name); if (await read(db, 'h', (s) => s.count())) n.left.push('folders you picked: choose them again'); db.close(); }
    else n.left.push(name);
  }
  const files = async (dir, f, under = []) => { for await (const [name, h] of dir.entries()) if (h.kind === 'directory') await files(h, f, [...under, name]); else await f([...under, name], await h.getFile()); };
  for (const name of folders) {
    const dir = await top.getDirectoryHandle(name);
    if (name.startsWith('pharos-')) continue;
    if (name === 'foldbase-big') await files(dir, async (p, file) => {   // <space>/<file>/<thousands>/<n>
      const [space, tag] = p, i = Number(p.at(-1)), large = largeKept(ask, decodeURIComponent(space), runs), b = new Uint8Array(await file.arrayBuffer()); if (p.length < 4 || !Number.isInteger(i)) { n.left.push('a large file'); return; }
      await large.put(tag, i, b); if (!same(b, await large.get(tag, i))) throw bad('large'); n.large++; });
    else await files(dir, async (p, file) => { const f = folderKept(ask, name), t = await file.text(), at = p.join('/'); await f.write(at, t); if (await f.read(at) !== t) throw bad('text'); n.texts++; });
  }
  n.left = [...new Set(n.left)]; return n;
}
