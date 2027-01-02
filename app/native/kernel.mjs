// the one worker every other asks, synchronously, over shared memory: the disk (the install's files, fetched when first touched; large ones kept in OPFS), inflating, and the dictionary's door
import './node/globals.mjs';
import * as fs from './node/fs.mjs';
import { BrotliDecode } from '../vendor/brotli/decode.js';
import { enc, dec, place, installed } from './store.mjs';
import { Changes, touched, marked, listed } from './node/seen.mjs';
import { answering } from './node/shared.mjs';
const G = globalThis.__fs;
let manifest = {}, times = {};
const gone = new Set(), BIG = 256e3, loading = new Map(), servers = new Map(), waiting = new Map(); let nextReq = 1;
async function load(p) {
  if (!(p in manifest) || G.files.has(p) || G.big.has(p)) return;
  if (!loading.has(p)) loading.set(p, (async () => {
    const h = await (await place('files')).getFileHandle(enc(p));
    if (manifest[p] <= BIG) G.files.set(p, new Uint8Array(await (await h.getFile()).arrayBuffer())); else G.big.set(p, await h.createSyncAccessHandle());
  })());
  await loading.get(p);
}
// WHAT SHE IS TOLD IS KEPT: every write under her log's folder goes to the device as it is made. A lock (a symlink) is not kept: none is held by a page that has gone.
const KEPT = '/inst/run/hub/', logs = new Map();
async function kept(k) { if (!logs.has(k)) logs.set(k, (await (await place('log')).getFileHandle(enc(k), { create: true })).createSyncAccessHandle()); return logs.get(k); }
async function keep(k, from = 0) {
  if (!k?.startsWith(KEPT)) return; const b = G.files.get(k);
  if (!b) { const h = logs.get(k); if (h) (await h).close(); logs.delete(k); await (await place('log')).removeEntry(enc(k)).catch(() => {}); return; }
  const h = await kept(k); if (from > h.getSize()) from = 0; h.write(b.subarray(from), { at: from }); h.truncate(b.length); h.flush();
}
async function recall() {
  const dir = await place('log');
  for await (const [n, h] of dir.entries()) { const k = dec(n); G.files.set(k, new Uint8Array(await (await h.getFile()).arrayBuffer())); fs.addDirs(k); }
}
const READS = new Set(['readFileSync', 'openSync', 'copyFileSync', 'appendFileSync', 'truncateSync', 'linkSync']);
// what changed, told to every worker as it happens; each also gets it with its next answer (node/seen.mjs)
const ears = new Map(), changes = new Changes((n) => { for (const p of ears.values()) p.postMessage({ t: 'changed', n }); });
async function disk(fn, args) {
  if (fn === 'readAt') { const k = fs.norm(args[0]); await load(k); const fd = fs.openSync(k); try { return await disk('readSync', [fd, args[1], args[2]]); } finally { fs.closeSync(fd); } }
  const names = touched(fn, args, (x) => (typeof x === 'number' ? G.fds.get(x) : fs.norm(x))); if (!names.length) return disk_(fn, args);
  const there = () => names.map((k) => listed(G, k, k in manifest && !gone.has(k))), stood = there();
  try { return await disk_(fn, args); } finally { changes.add(...marked(names, stood, there())); }
}
async function disk_(fn, args) {
  const path = () => (typeof args[0] === 'number' ? G.fds.get(args[0]) : fs.norm(args[0]));
  if (fn === 'appendFileSync' || fn === 'writeFileSync' || fn === 'truncateSync' || fn === 'ftruncateSync' || fn === 'openSync' || fn === 'unlinkSync' || fn === 'renameSync' || fn === 'copyFileSync' || fn === 'linkSync') {
    if (fn === 'renameSync') { const a = fs.norm(args[0]), b = fs.norm(args[1]); fs.renameAny(...args); await keep(a); await keep(b); return; }
    if (fn === 'copyFileSync' || fn === 'linkSync') { await load(fs.norm(args[0])); fs[fn](...args); return keep(fs.norm(args[1])); }
    if (READS.has(fn) && typeof args[0] !== 'number') await load(fs.norm(args[0]));
    if (fn === 'unlinkSync') { const k = path(); gone.add(k); fs.unlinkAny(...args); return keep(k); }
    const k = fn === 'openSync' ? fs.norm(args[0]) : path(), before = G.files.get(k), size = before?.length ?? 0, out = fs[fn](...args), after = G.files.get(k);
    if (after !== before) await keep(k, fn === 'appendFileSync' ? size : 0);
    return out;
  }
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
  return fs[fn](...args);
}
const text = new TextEncoder(), read = new TextDecoder(), json = (x) => text.encode(JSON.stringify(x === undefined ? null : x));
async function serve(body) {
  let seq = -1; const answer = (type, bytes) => { const n = changes.since(seq), news = n ? json(n) : new Uint8Array(0), out = new Uint8Array(5 + news.length + bytes.length); out[0] = type; new DataView(out.buffer).setUint32(1, news.length); out.set(news, 5); out.set(bytes, 5 + news.length); return out.buffer; };
  try {
    const all = new Uint8Array(body), n = new DataView(body).getUint32(0), m = JSON.parse(read.decode(all.subarray(4, 4 + n)));
    seq = m.seq ?? -1; if (m.op === 'news') return answer(2, json(null));
    let at = 4 + n; const parts = m.sizes.map((s) => all.subarray(at, (at += s))), un = (a) => (a && typeof a === 'object' && '$b' in a ? parts[a.$b] : a);
    if (m.op === 'inflate') {
      const data = un(m.data);
      if (m.format === 'brotli') { const b = BrotliDecode(new Int8Array(data.buffer, data.byteOffset, data.byteLength)); return answer(1, new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); }   // no browser inflates brotli for a page
      return answer(1, new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream(m.format))).arrayBuffer()));
    }
    if (m.op === 'alive') return answer(2, json(alive.has(m.pid)));
    if (m.op === 'press') return answer(1, new Uint8Array(await new Response(new Blob([un(m.data)]).stream().pipeThrough(new CompressionStream(m.format))).arrayBuffer()));
    const r = await disk(m.fn, m.args.map(un));
    return r instanceof Uint8Array ? answer(1, r) : answer(2, json(r));
  } catch (e) { return answer(3, json({ code: e.code, message: String(e.message ?? e) })); }
}
// which processes there are: a lock or a claim on the log names the one that holds it, and one whose process has gone is free again
const alive = new Set();
let others = 0;
function attach(port, pid) {
  ears.set(pid ?? `thread ${++others}`, port); if (pid) { alive.add(pid); changes.add(`/pid/${pid}`); }
  const heard = answering(serve, (f) => { turn = turn.then(f); });
  port.onmessage = ({ data: m }) => {
    if (heard(m)) return;
    if (m.op === 'port') return attach(m.port, m.pid); if (m.op === 'over') { alive.delete(m.pid); ears.delete(m.pid); changes.add(`/pid/${m.pid}`); return; }
    if (m.op === 'listen') return void servers.set(m.at, port);
    if (m.op === 'fetch') { const id = nextReq++; waiting.set(id, { port, rid: m.rid }); const s = servers.get(m.at); if (!s) return port.postMessage({ t: 'fetched', rid: m.rid, failed: 'ECONNREFUSED' }); return s.postMessage({ t: 'request', id, method: m.method, path: m.path, body: m.body, type: m.type }); }
    if (m.op === 'gone') { for (const [id, w] of waiting) if (w.port === port && w.rid === m.rid) { waiting.delete(id); for (const s of new Set(servers.values())) s.postMessage({ t: 'gone', id }); } return; }
    if (m.op === 'response') { const w = waiting.get(m.id); if (!w) return; if (m.end) waiting.delete(m.id); return w.port.postMessage({ t: 'fetched', rid: w.rid, status: m.status, type: m.type, chunk: m.chunk, end: m.end }); }
  };
}
// one call at a time: two writes to one file must not cross
let turn = Promise.resolve();
function calls(port) { port.onmessage = ({ data: { id, body } }) => { turn = turn.then(async () => { const out = await serve(body); port.postMessage({ id, body: out }, [out]); }); }; }
let ready = null;
onmessage = ({ data }) => {
  if (data.start) ready = (async () => {
    const got = await installed(); if (!got) throw new Error('her files are not on this device');
    manifest = got.files; times = got.times ?? {}; for (const p in manifest) fs.addDirs(p);
    await recall(); postMessage({ env: got.env });
  })().catch((e) => postMessage({ failed: String(e.message ?? e) }));
  if (data.calls) calls(data.calls);
  if (data.port) attach(data.port, data.pid);
};
