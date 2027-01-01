// few-bytes-worker.mjs: the reader of few-bytes.mjs off the page (it learns for some seconds and takes 10 MB), and the model of small-lm.mjs when the person has
// fetched it: 145 MB, once, kept in this browser's own files and checked against its sum before it is used. While in use it takes about 200 MB of memory.
import { taught, LESSONS } from './few-bytes.mjs';
import { openModel, MODEL } from './small-lm.mjs';
const NAME = `mesh-model-${MODEL.sha256.slice(0, 12)}`, tell = (model) => postMessage({ model });
const reader = fetch(new URL(`./${LESSONS}`, import.meta.url)).then((r) => { if (!r.ok) throw new Error('the lessons are not here'); return r.json(); }).then(taught), dir = () => navigator.storage.getDirectory();
const hex = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function start() { let f; try { f = await (await (await dir()).getFileHandle(NAME)).getFile(); } catch { return tell('none'); } if (f.size !== MODEL.size) { await gone(); return tell('none'); } tell('opening'); (await reader).use(await openModel(f)); tell('ready'); }
const gone = async () => { for (const n of [NAME, `${NAME}.part`]) await (await dir()).removeEntry(n).catch(() => {}); };
/** fetched whole, then checked, and only then given its name: a half one is never taken for the model */
async function get() {
  tell('0%'); await gone(); const d = await dir(), part = await d.getFileHandle(`${NAME}.part`, { create: true });
  const h = await part.createSyncAccessHandle(); let n = 0, said = 0;
  try { const r = await fetch(MODEL.url, { referrerPolicy: 'no-referrer', credentials: 'omit' }); if (!r.ok) throw new Error(`the download was refused (${r.status})`); for (const b = r.body.getReader(); ;) { const { done, value } = await b.read(); if (done) break; if (n + value.length > MODEL.size) throw new Error('it is not the file expected'); h.write(value, { at: n }); n += value.length; const p = Math.floor(100 * n / MODEL.size); if (p !== said) tell(`${said = p}%`); } h.flush(); } finally { h.close(); }
  const f = await part.getFile(); if (n !== MODEL.size || await hex(f) !== MODEL.sha256) throw new Error('it did not arrive whole');
  const to = await (await d.getFileHandle(NAME, { create: true })).createSyncAccessHandle(); try { for (let i = 0; i < n; i += 1 << 24) to.write(new Uint8Array(await f.slice(i, i + (1 << 24)).arrayBuffer()), { at: i }); to.flush(); } finally { to.close(); }
  await d.removeEntry(`${NAME}.part`).catch(() => {}); await start();
}
const opened = start().catch((e) => tell(`failed: ${e.message}`));
const does = { pack: async (x, level, more) => { await opened; return (await reader).pack(x, level, more); }, read: async (x, held) => { await opened; return (await reader).read(x, held); }, open: async (x) => { await opened; return (await reader).open(x); }, level: async () => { await opened; return (await reader).level; }, engines: async () => { await opened; return (await reader).engines(); }, get: () => get().catch(async (e) => { await gone(); tell('none'); throw e; }), drop: async () => { await gone(); (await reader).use(null); tell('none'); } };
onmessage = async ({ data: { id, what, x } }) => { try { postMessage({ id, y: await does[what](...x) }); } catch (e) { postMessage({ id, why: String(e && e.message || e) }); } };
