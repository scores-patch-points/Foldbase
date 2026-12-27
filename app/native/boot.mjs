// one "process": the globals a part expects, then the part's own file, unchanged
import './node/globals.mjs';
import { S } from './node/sys.mjs';
import { Emitter } from './node/events.mjs';
// the log's lock naps between tries with Atomics.wait, which a page without special headers has no shared memory for: it waits the time out instead
if (!globalThis.SharedArrayBuffer) { globalThis.SharedArrayBuffer = class extends ArrayBuffer {}; const wait = Atomics.wait.bind(Atomics); Atomics.wait = (a, i, v, ms) => { if (!(a.buffer instanceof globalThis.SharedArrayBuffer)) return wait(a, i, v, ms); for (const end = performance.now() + ms; performance.now() < end;); return 'timed-out'; }; }
const out = (t) => (s) => (postMessage({ t, s: String(s) }), true);
let serve = [];
const stdin = new Emitter(), held = []; let listening = false;
const hear = stdin.on.bind(stdin);
stdin.on = (k, f) => { hear(k, f); if (k === 'data') listening = true; if (listening && held.length) queueMicrotask(() => { for (const m of held.splice(0)) stdin.emit(...m); }); return stdin; };
const feed = (...m) => (listening ? stdin.emit(...m) : held.push(m));
const realTimeout = setTimeout.bind(self), realInterval = setInterval.bind(self), realClear = clearTimeout.bind(self);
const timer = (make) => (f, ms, ...a) => { const t = { id: make(f, ms, ...a), unref() { return t; }, ref() { return t; } }; return t; };
globalThis.setTimeout = timer(realTimeout); globalThis.setInterval = timer(realInterval); globalThis.clearTimeout = globalThis.clearInterval = (t) => realClear(t?.id ?? t);
globalThis.setImmediate = (f, ...a) => realTimeout(f, 0, ...a);
const pending = new Map(); let rid = 0; const realFetch = fetch.bind(self);
globalThis.fetch = (u, o = {}) => { const x = new URL(u, location.href); if (x.hostname !== '127.0.0.1' || x.port === location.port) return realFetch(u, o);
  return new Promise((ok, no) => { pending.set(++rid, { ok, no }); S.port.postMessage({ op: 'fetch', rid, at: x.port, method: o.method ?? 'GET', path: x.pathname + x.search, body: o.body ?? null }); }); };
onmessage = async ({ data: m }) => {
  if (m.t === 'in') return feed('data', m.s);
  if (m.t === 'eof') return feed('end');
  S.port = m.port;
  S.port.onmessage = ({ data: r }) => { if (r.t === 'request') return serve(r); const p = pending.get(r.rid); pending.delete(r.rid); if (r.failed) return p.no(new Error(r.failed)); p.ok(new Response(r.body, { status: r.status })); };
  Object.assign(process.env, m.env); process.argv = m.argv; process.stdin = stdin; process.execPath = '/inst/node';
  process.stdout = { write: out('out'), on() {} }; process.stderr = { write: out('err'), on() {} };
  const say = out('err'); console.log = console.warn = console.error = (...a) => say(a.map((x) => x?.stack ?? (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
  process.exit = (code = 0) => { postMessage({ t: 'exit', code }); throw new Error(`exit ${code}`); };
  serve = (r) => globalThis.__serve(r);
  self.onunhandledrejection = (e) => { const why = String(e.reason?.stack ?? e.reason); if (!/^Error: exit /.test(why)) postMessage({ t: 'crash', why }); };
  try { await import(new URL('.' + m.argv[1], import.meta.url).href); if (m.once) process.exit(0); }
  catch (e) { if (!/^exit /.test(e.message)) postMessage({ t: 'crash', why: `${m.argv[1]}: ${e.stack ?? e}` }); }
};
