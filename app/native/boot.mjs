// one "process": the globals a part expects, then the part's own file, unchanged
import './node/globals.mjs';
import { S, call, seen } from './node/sys.mjs';
import { Emitter } from './node/events.mjs';
// the log's lock naps between tries with Atomics.wait, which a page without special headers has no shared memory for: it waits the time out instead
if (!globalThis.SharedArrayBuffer) { globalThis.SharedArrayBuffer = class extends ArrayBuffer {}; const wait = Atomics.wait.bind(Atomics); Atomics.wait = (a, i, v, ms) => { if (!(a.buffer instanceof globalThis.SharedArrayBuffer)) return wait(a, i, v, ms); for (const end = performance.now() + ms; performance.now() < end;); return 'timed-out'; }; }
const out = (t) => (s) => (postMessage({ t, s: String(s) }), true);
let serve = [];
const stdin = new Emitter(), held = []; let listening = false;
const hear = stdin.on.bind(stdin);
stdin.on = (k, f) => { hear(k, f); if (k === 'data') listening = true; if (listening && held.length) queueMicrotask(() => { for (const m of held.splice(0)) stdin.emit(...m); }); return stdin; };
let thread = null; const toThread = [];
const feed = (...m) => (listening ? stdin.emit(...m) : held.push(m));
const realTimeout = setTimeout.bind(self), realInterval = setInterval.bind(self), realClear = clearTimeout.bind(self);
const timer = (make) => (f, ms, ...a) => { const t = { id: make(f, ms, ...a), unref() { return t; }, ref() { return t; } }; return t; };
globalThis.setTimeout = timer(realTimeout); globalThis.setInterval = timer(realInterval); globalThis.clearTimeout = globalThis.clearInterval = (t) => realClear(t?.id ?? t);
globalThis.setImmediate = (f, ...a) => realTimeout(f, 0, ...a);
// WHETHER A PROCESS IS THERE costs a computer a millionth of a second and a worker a whole request, and the log asks it for every step owed: 1,000 times in a row, nine tenths of all the waiting (measured 2027-01-02).
// So it is looked at as a file is (node/seen.mjs): a process that starts or ends is news
const living = (pid) => pid === process.pid || seen.get(`/pid/${pid}`, 'there', () => call({ op: 'alive', pid }), () => call({ op: 'news' }));
const pending = new Map(); let rid = 0; const realFetch = fetch.bind(self);
globalThis.fetch = (u, o = {}) => { const x = new URL(u, location.href); if (x.hostname !== '127.0.0.1' || x.port === location.port) return realFetch(u, o);
  return new Promise((ok, no) => { pending.set(++rid, { ok, no }); S.port.postMessage({ op: 'fetch', rid, at: x.port, method: o.method ?? 'GET', path: x.pathname + x.search, body: o.body ?? null, type: o.headers?.['content-type'] ?? null }); }); };
onmessage = async ({ data: m }) => {
  if (m.t === 'in') return feed('data', m.s);
  if (m.t === 'eof') return feed('end');
  if (m.t === 'say') return thread?.on_?.message?.length ? thread.emit('message', m.m) : toThread.push(m.m);
  S.port = m.port; process.pid = m.pid;
  process.kill = (pid, how) => { if (!living(+pid)) { const e = new Error('kill ESRCH'); e.code = 'ESRCH'; throw e; } if (how !== 0 && how !== undefined) throw new Error('a browser stops a process only from the one that started it'); return true; };
  S.port.onmessage = ({ data: r }) => {
    if (r.t === 'changed') return seen.hear(r.n);
    if (r.t === 'request') return serve(r); if (r.t === 'gone') return globalThis.__gone?.(r);
    const p = pending.get(r.rid); if (!p) return; if (r.failed) { pending.delete(r.rid); return p.no(new Error(r.failed)); }
    if (r.status) { p.body = new ReadableStream({ start: (c) => { p.c = c; } }); p.ok(new Response([204, 304].includes(r.status) ? null : p.body, { status: r.status, headers: r.type ? { 'content-type': r.type } : {} })); } else if (r.chunk) p.c.enqueue(r.chunk); else if (r.end) { pending.delete(r.rid); p.c.close(); }
  };
  if (m.thread) { const P = new Emitter(); P.postMessage = (x, move = []) => postMessage({ t: 'say', m: x }, move); P.close = () => process.exit(0); globalThis.__thread = { data: m.thread.data, port: P }; thread = P; }
  Object.assign(process.env, m.env); process.argv = m.argv; process.stdin = stdin; process.execPath = '/inst/node';
  process.stdout = { write: out('out'), on() {} }; process.stderr = { write: out('err'), on() {} };
  const say = out('err'); console.log = console.warn = console.error = (...a) => say(a.map((x) => x?.stack ?? (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
  process.exit = (code = 0) => { postMessage({ t: 'exit', code }); throw new Error(`exit ${code}`); };
  serve = (r) => globalThis.__serve(r);
  self.onunhandledrejection = (e) => { const why = String(e.reason?.stack ?? e.reason); if (!/^Error: exit /.test(why)) postMessage({ t: 'crash', why }); };
  try { await import(new URL('.' + m.argv[1], import.meta.url).href); for (const x of toThread.splice(0)) thread?.emit('message', x); if (m.once) process.exit(0); }
  catch (e) { if (!/^exit /.test(e.message)) postMessage({ t: 'crash', why: `${m.argv[1]}: ${e.stack ?? e}` }); }
};
