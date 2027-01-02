// install.mjs: her files fetched from a download place (made by pack.mjs) onto this device, in pieces. A closed tab loses at most the pieces on their way: what is whole is kept and not fetched again. Nothing of the person's is sent.
import { enc, place } from './store.mjs';
import { rewrite, IS_CODE } from './rewrite.mjs';
const BASE = new URL('./', import.meta.url).pathname, AT_ONCE = 6, SPARE = 100e6;
export class NoRoom extends Error { constructor(bytes) { super('no room'); this.bytes = bytes; } }
/** the place's list, or null where there is no place */
export async function offer(from, size = null) { const r = await fetch(new URL(size ? `manifest-${size}.json` : 'manifest.json', from), { cache: 'no-store' }); if (r.status === 404) return null; if (!r.ok) throw new Error(`the download answered ${r.status}`); const m = await r.json(); return m.v === 2 ? m : null; }

const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** the sizes a place offers ({ usual, parts, sizes: { small: { name, says, packed, bytes, version } } }), or null */
export async function sizes(from) { const r = await fetch(new URL('sizes.json', from), { cache: 'no-store' }).catch(() => null); return r?.ok ? r.json() : null; }
const STALL = 30000;   // typed gap: how long nothing may come before a piece is asked for again
/** one piece, checked against its name (what it holds). `part` hears how much of it has come, and the bytes that came */
async function piece(from, name, part = () => {}) {
  for (let turn = 0; ; turn++) {
    try {
      const stop = new AbortController(); let t = 0; const alive = () => { clearTimeout(t); t = setTimeout(() => stop.abort(new Error('nothing came any more')), STALL); }; alive(); let z;
      try { const r = await fetch(new URL(`p/${name}.gz`, from), { cache: 'no-store', signal: stop.signal }); if (!r.ok) throw new Error(`the download answered ${r.status}`);
        const all = +r.headers.get('content-length') || 0, got = []; let n = 0; for (const from_ = r.body.getReader(); ;) { const { done, value } = await from_.read(); if (done) break; alive(); got.push(value); n += value.byteLength; part(all ? Math.min(1, n / all) : 0, value.byteLength); } z = await new Blob(got).arrayBuffer(); } finally { clearTimeout(t); } if (!(await hex(z)).startsWith(name)) throw new Error('a piece came wrong');
      return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    } catch (e) { part(0, 0); if (turn >= 3) throw e; await new Promise((r) => setTimeout(r, 1000 * 2 ** turn)); }
  }
}
const write = async (handle, what, at = 0, keep = false) => { const w = await handle.createWritable({ keepExistingData: keep }); try { await w.write({ type: 'write', position: at, data: what }); await w.truncate(at + (what.byteLength ?? new TextEncoder().encode(what).length)); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; } };
const text = async (dir, name) => { try { return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch { return null; } };

/** about how much (packed) of a size is not on this device yet */
export async function missing(from, size) { const m = await offer(from, size); if (!m) return 0; let kept = {}; try { kept = JSON.parse(await text(await place(), 'kept.json')) ?? {}; } catch { /* nothing yet */ } let n = 0; for (const [p, f] of Object.entries(m.files)) if (!(kept[p]?.length === f.pieces.length && f.pieces.every((x, i) => x === kept[p][i]))) n += f.size; return Math.round(n / m.bytes * m.packed); }

export async function install(from, progress = () => {}, m = null) {
  m ??= await offer(from); if (!m) throw new Error('there is no download here');
  const top = await place();
  try { await navigator.storage.persist?.(); } catch { /* the browser decides */ }
  // WHAT IS HERE ALREADY STAYS: a newer version, or another size, takes over each file whose pieces are the same and fetches the rest (the owner, 2026-12-31: going up a level downloads only what is missing).
  // `kept.json` says of every file wholly here which pieces it is made of; it is written before a file is begun anew and after one is done, so a stop in between never passes half a file off as whole
  const json = async (n) => { try { return JSON.parse(await text(top, n)); } catch { return null; } }, same = (a, b) => a?.length === b.length && a.every((x, i) => x === b[i]);
  let kept = (await json('kept.json')) ?? {};
  await top.removeEntry('installed.json').catch(() => {});
  const files = await place('files'), code = await place('code'), all = Object.entries(m.files), have = new Map();
  if ((await text(top, 'getting')) !== m.version) {
    const on = {}; for (const [p, f] of all) if (same(kept[p], f.pieces)) on[p] = kept[p];
    for (const d of [files, code]) for await (const n of d.keys()) if (!on[decodeURIComponent(n)]) await d.removeEntry(n).catch(() => {});
    kept = on; await write(await top.getFileHandle('kept.json', { create: true }), JSON.stringify(kept)); await write(await top.getFileHandle('getting', { create: true }), m.version);
  }
  let noting = Promise.resolve(), last = 0; const noted = (end) => { if (!end && Date.now() - last < 2000) return noting; last = Date.now(); return (noting = noting.then(async () => write(await top.getFileHandle('kept.json', { create: true }), JSON.stringify(kept)))); };
  let done = 0;
  for (const [p, f] of all) { let size = 0; try { size = (await (await files.getFileHandle(enc(p))).getFile()).size; } catch { /* not yet */ } have.set(p, size); done += Math.min(size, f.size); }
  const need = m.bytes - done, room = await navigator.storage.estimate?.().catch(() => null);
  if (room?.quota && room.quota - (room.usage ?? 0) < need + SPARE) throw new NoRoom(need + SPARE);
  let came = 0; const going = new Map(), tell = () => { let d = done; for (const x of going.values()) d += x; progress(Math.min(1, d / m.bytes), came); }; tell();
  const one = async ([p, f]) => {
    const h = await files.getFileHandle(enc(p), { create: true });
    let k = have.get(p) === f.size ? f.pieces.length : Math.floor(Math.min(have.get(p), f.size) / m.piece);
    if (k < f.pieces.length) done -= have.get(p) - k * m.piece;
    for (; k < f.pieces.length; k++) { const size = Math.min(m.piece, f.size - k * m.piece), b = await piece(from, f.pieces[k], (x, n) => { going.set(p, x * size); came += n; tell(); }); await write(h, b, k * m.piece, k > 0); going.delete(p); done += b.byteLength; tell(); }
    if ((await h.getFile()).size !== f.size) { await files.removeEntry(enc(p)).catch(() => {}); throw new Error(`${p}: not all of it came`); }
    if (IS_CODE.test(p)) await write(await code.getFileHandle(enc(p), { create: true }), rewrite(await (await h.getFile()).text(), p, BASE));
    kept[p] = f.pieces; await noted();
  };
  let next = 0, failed = null;
  try { await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < all.length && !failed) { try { await one(all[next++]); } catch (e) { failed ??= e; } } })); if (failed) throw failed; }
  catch (e) { if (e.name === 'QuotaExceededError') throw new NoRoom(m.bytes - done + SPARE); throw e; }
  await noted(true); await write(await top.getFileHandle('installed.json', { create: true }), JSON.stringify({ version: m.version, files: Object.fromEntries(all.map(([p, f]) => [p, f.size])), times: Object.fromEntries(all.map(([p, f]) => [p, f.time])), env: {}, from: String(from), size: m.size ?? null }));
}
