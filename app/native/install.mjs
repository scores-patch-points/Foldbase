// install.mjs: her files fetched from a download place onto this device. A place holds manifest.json ({ files, times, env }, written by pack.mjs) and the files under f/. Nothing of the person's is sent.
import { enc, place } from './store.mjs';
import { rewrite, IS_CODE } from './rewrite.mjs';
const BASE = new URL('./', import.meta.url).pathname;
export async function offer(from) { const r = await fetch(new URL('manifest.json', from), { cache: 'no-store' }); if (!r.ok) throw new Error(`the download place answered ${r.status}`); const m = await r.json(); return { ...m, bytes: Object.values(m.files).reduce((a, b) => a + b, 0) }; }
export async function install(from, progress = () => {}) {
  const m = await offer(from), files = await place('files'), code = await place('code');
  try { await navigator.storage.persist?.(); } catch { /* the browser decides */ }
  try { (await place()).removeEntry('installed.json').catch(() => {}); } catch { /* none */ }
  let done = 0;
  for (const [p, size] of Object.entries(m.files)) {
    const h = await files.getFileHandle(enc(p), { create: true });
    if ((await h.getFile()).size !== size) {   // what is already here is not fetched again
      const r = await fetch(new URL('f/' + p.slice('/inst/'.length).split('/').map(encodeURIComponent).join('/'), from)); if (!r.ok) throw new Error(`${p}: ${r.status}`);
      await r.body.pipeThrough(new TransformStream({ transform(c, out) { done += c.byteLength; progress(done / m.bytes); out.enqueue(c); } })).pipeTo(await h.createWritable());
      if ((await h.getFile()).size !== size) throw new Error(`${p}: not all of it came`);
    } else { done += size; progress(done / m.bytes); }
    if (IS_CODE.test(p)) { const w = await (await code.getFileHandle(enc(p), { create: true })).createWritable(); await w.write(rewrite(await (await h.getFile()).text(), p, BASE)); await w.close(); }
  }
  const w = await (await (await place()).getFileHandle('installed.json', { create: true })).createWritable(); await w.write(JSON.stringify({ files: m.files, times: m.times, env: m.env, from: String(from) })); await w.close();
}
