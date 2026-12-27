// one message in: { files, big, env, texts }. Out: what each sentence read as, by the real reader (Panini reading.js, rowsOfFor), and how long each step took.
import './node/globals.mjs';
import { addDirs } from './node/fs.mjs';
const say = (step, extra = {}) => postMessage({ step, ...extra });
onmessage = async ({ data: { files, big, env, texts } }) => {
  try {
    let t = performance.now(); const took = () => { const s = (performance.now() - t) / 1000; t = performance.now(); return +s.toFixed(2); };
    const helper = new Worker(new URL('./inflate-worker.mjs', import.meta.url), { type: 'module' }), ch = new MessageChannel();
    helper.postMessage({ port: ch.port2 }, [ch.port2]);
    globalThis.__inflate = { port: ch.port1, flag: new Int32Array(new SharedArrayBuffer(8)) };
    await new Promise((r) => setTimeout(r, 200));   // the helper is up before anything waits on it
    const G = globalThis.__fs, get = async (p) => { const r = await fetch(p.split('/').map(encodeURIComponent).join('/') + '?raw'); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r; };
    for (let i = 0; i < files.length; i += 8) await Promise.all(files.slice(i, i + 8).map(async (p) => { G.files.set(p, new Uint8Array(await (await get(p)).arrayBuffer())); addDirs(p); }));
    say('files', { s: took(), n: files.length });
    const root = await navigator.storage.getDirectory();
    let kept = true;
    for (const [p, size] of big) {
      const h = await (await root.getFileHandle(p.split('/').pop(), { create: true })).createSyncAccessHandle();
      if (h.getSize() !== size) { kept = false; h.truncate(0); let at = 0; for (const reader = (await get(p)).body.getReader(); ; ) { const { done, value } = await reader.read(); if (done) break; at += h.write(value, { at }); } h.flush(); if (at !== size) throw new Error(`${p}: ${at} of ${size} bytes`); }
      G.big.set(p, h); addDirs(p);
    }
    say('pack', { s: took(), kept });
    Object.assign(process.env, env);
    const R = await import(new URL(env.PANINI_HOME + '/reader/reading.js', location.origin).href);
    const r = await R.rowsOfFor('eng', { reader: 'ours' });
    if (!r?.rowsOf) throw new Error('no English reader: ' + JSON.stringify(r?.gap ?? null));
    say('reader', { s: took() });
    for (const text of texts) say('read', { text, rows: r.rowsOf(text), s: took() });
    say('done', { missed: [...G.missed] });
    for (const h of G.big.values()) h.close();
  } catch (e) { say('error', { why: String(e?.stack ?? e).slice(0, 900) }); }
};
