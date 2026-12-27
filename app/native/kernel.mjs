// the one worker every other asks, synchronously, over shared memory: the disk (the install's files, fetched when first touched; large ones kept in OPFS), inflating, and the dictionary's door
import './node/globals.mjs';
import * as fs from './node/fs.mjs';
import { BrotliDecode } from '../vendor/brotli/decode.js';
const G = globalThis.__fs;
let manifest = {}, times = {};
const gone = new Set();
const enc = new TextEncoder(), BIG = 256e3, loading = new Map(), servers = new Map(), waiting = new Map(); let nextReq = 1;
const url = (p) => p.split('/').map(encodeURIComponent).join('/') + '?raw';
async function load(p) {
  if (!(p in manifest) || G.files.has(p) || G.big.has(p)) return;
  if (!loading.has(p)) loading.set(p, (async () => {
    const size = manifest[p], get = async () => { const r = await fetch(url(p)); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r; };
    if (size <= BIG) { G.files.set(p, new Uint8Array(await (await get()).arrayBuffer())); return; }
    const root = await navigator.storage.getDirectory(), h = await (await root.getFileHandle(p.replaceAll('/', '~'), { create: true })).createSyncAccessHandle();
    if (h.getSize() !== size) { h.truncate(0); let at = 0; for (const rd = (await get()).body.getReader(); ; ) { const { done, value } = await rd.read(); if (done) break; at += h.write(value, { at }); } h.flush(); if (at !== size) { h.truncate(0); throw new Error(`${p}: ${at} of ${size} bytes`); } } // what is already here is not fetched again
    G.big.set(p, h);
  })());
  await loading.get(p);
}
const READS = new Set(['readFileSync', 'openSync', 'copyFileSync', 'appendFileSync', 'truncateSync', 'linkSync']);
async function disk(fn, args) {
  if (READS.has(fn) && typeof args[0] !== 'number') await load(fs.norm(args[0]));
  if (fn === 'readSync') { const [fd, len, pos] = args, b = Buffer.alloc(len), n = fs.readSync(fd, b, 0, len, pos); return b.subarray(0, n); }
  if (fn === 'statSync') { const k = typeof args[0] === 'number' ? G.fds.get(args[0]) : fs.norm(args[0]), unread = k in manifest && !G.files.has(k) && !G.big.has(k); if (unread) return { size: manifest[k], mtime: times[k], file: true }; const s = fs.statSync(args[0], args[1]); return s && { size: s.size, mtime: times[k] ?? 0, file: s.isFile() }; }
  if (fn === 'existsSync') { const k = fs.norm(args[0]); return (k in manifest && !gone.has(k)) || fs.isLink(k) || fs.existsSync(k); }
  if (fn === 'readdirSync') { // what is listed and not yet read is there too
    const k = fs.norm(args[0]), pre = k === '/' ? '/' : k + '/', names = new Map(fs.readdirSync(k, { withFileTypes: true }).map((e) => [e.name, e.isFile()]));
    for (const p in manifest) if (p.startsWith(pre) && !p.slice(pre.length).includes('/') && !gone.has(p)) names.set(p.slice(pre.length), true);
    return [...names].sort();
  }
  if (fn === 'lstatSync') { if (fs.isLink(args[0])) return { size: 0, file: false, link: true }; return disk('statSync', args); }
  if (fn === 'unlinkSync') { gone.add(fs.norm(args[0])); return fs.unlinkAny(...args); }
  if (fn === 'renameSync') return fs.renameAny(...args);
  return fs[fn](...args);
}
function reply(c, type, bytes) {
  const out = new Uint8Array(c.sab, 16), head = new Int32Array(c.sab, 0, 4);
  head[1] = type; head[2] = bytes.length;
  if (bytes.length > out.length) c.held = bytes; else out.set(bytes);
  Atomics.store(head, 0, 1); Atomics.notify(head, 0);
}
const json = (x) => enc.encode(JSON.stringify(x === undefined ? null : x));
async function serve(c, m) {
  if (m.sab) c.sab = m.sab;
  try {
    if (m.op === 'more') { const held = c.held; c.held = null; return reply(c, new Int32Array(c.sab, 0, 4)[1], held); }
    if (m.op === 'inflate' && m.format === 'brotli') { const b = BrotliDecode(new Int8Array(m.data.buffer, m.data.byteOffset, m.data.byteLength)); return reply(c, 1, new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); } // no browser inflates brotli for a page
    if (m.op === 'inflate') return reply(c, 1, new Uint8Array(await new Response(new Blob([m.data]).stream().pipeThrough(new DecompressionStream(m.format))).arrayBuffer()));
    const r = await disk(m.fn, m.args);
    reply(c, r instanceof Uint8Array ? 1 : 2, r instanceof Uint8Array ? r : json(r));
  } catch (e) { reply(c, 3, json({ code: e.code, message: String(e.message ?? e) })); }
}
function attach(port) {
  const c = {}; let line = Promise.resolve();
  port.onmessage = ({ data: m }) => {
    if (m.op === 'port') return attach(m.port);
    if (m.op === 'listen') return void servers.set(m.at, port);
    if (m.op === 'fetch') { const id = nextReq++; waiting.set(id, { port, rid: m.rid }); const s = servers.get(m.at); if (!s) return port.postMessage({ t: 'fetched', rid: m.rid, failed: 'ECONNREFUSED' }); return s.postMessage({ t: 'request', id, method: m.method, path: m.path, body: m.body }); }
    if (m.op === 'response') { const w = waiting.get(m.id); waiting.delete(m.id); return w.port.postMessage({ t: 'fetched', rid: w.rid, status: m.status, body: m.body }); }
    line = line.then(() => serve(c, m));
  };
}
onmessage = ({ data }) => { if (data.manifest) { manifest = data.manifest; times = data.times ?? {}; for (const p in manifest) for (let d = p; (d = d.slice(0, d.lastIndexOf('/')));) G.dirs.add(d); } if (data.port) attach(data.port); };
