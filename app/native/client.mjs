// client.mjs: AI Chat's reader when no computer's Elinor is here and her files are on this device: her own chat door (chat.mjs --turns), parts and dictionary door, in workers. The same { available, ask } the page already asks.
import { installed, PORT } from './store.mjs';
import { newPid } from './node/sys.mjs';
import { replyOf, doingOf } from '../elinor-reply.mjs';
const here = (f) => new URL(f, import.meta.url), START_MS = 180_000, REPLY_MS = 600_000;
export const STARTING = 'Elinor is starting.', ELSEWHERE = 'Elinor is open in another tab.';

const CHAT = '/inst/parts/Foldbase/app/elinor/chat/chat.mjs', DOOR = '8797';

/** her whole door, as a browser on her own computer has it: { fetch(path, options) → Response, its body as it is written, close }. `say` hears how the start goes; `log` keeps what the parts said of themselves */
export const openNativeDoor = async ({ onDead = () => {}, env = {} } = {}) => makeNativeElinor().door(onDead, env);

// how much of her dictionary's tables she holds, in pages of 64 KB: a computer has room for 128 MB, and a page let go too soon is read again and again (9,550 readings of a table of 1,600 pages in five sayings); a phone keeps to 48 MB
const roomy = () => (navigator.deviceMemory ?? 8) >= 4 && !/Android|iPhone|iPad|Mobile/.test(navigator.userAgent);
export function makeNativeElinor() {
  let running = null, turn = Promise.resolve(), release = null;
  const stop = () => { const r = running; running = null; r?.then((x) => x.end()).catch(() => {}); release?.(); release = null; };
  const hold = () => new Promise((ok, no) => { if (!navigator.locks) return ok(); navigator.locks.request('elinor', { ifAvailable: true }, (lock) => { if (!lock) return no(new Error(ELSEWHERE)); ok(); return new Promise((r) => { release = r; }); }); });
  async function start(door = null, more = {}) {
    await hold();
    const reg = await navigator.serviceWorker.register(here('sw.js'), { scope: here('./').href, type: 'classic' });
    const sw = reg.installing || reg.waiting || reg.active; if (sw.state !== 'activated') await new Promise((ok) => sw.addEventListener('statechange', () => sw.state === 'activated' && ok()));
    const workers = [], kernel = new Worker(here('kernel.mjs'), { type: 'module' }); workers.push(kernel);
    const lines = [], errs = []; let buf = '', waiting = null, dead = null;
    const died = (why) => { if (dead) return; dead = why; waiting?.(); door?.(why); stop(); };
    const wire = () => { const ch = new MessageChannel(); kernel.postMessage({ calls: ch.port1 }, [ch.port1]); reg.active.postMessage({ port: ch.port2 }, [ch.port2]); };
    const asked = (e) => { if (e.data?.elinor === 'line') wire(); };
    navigator.serviceWorker.addEventListener('message', asked); navigator.serviceWorker.startMessages();
    const env0 = await new Promise((ok, no) => { kernel.onmessage = ({ data }) => (data.failed ? no(new Error(data.failed)) : ok(data.env)); kernel.onerror = (e) => no(new Error(e.message)); kernel.postMessage({ start: true }); });
    wire();
    const env = { ...env0, PATH: '/bin', HOME: '/inst/home', ELINOR_DOOR: `http://127.0.0.1:${PORT}`, INSTANCE_ROOT: '/inst', KHORA_COMPILED_DIR: '/inst/home/.khora/compiled', HL_PAGES: String(roomy() ? 2048 : 768), ...more };
    const run = (argv) => {
      const ch = new MessageChannel(), w = new Worker(here('boot.mjs'), { type: 'module' }); workers.push(w);
      const pid = newPid(); kernel.postMessage({ port: ch.port1, pid }, [ch.port1]); w.postMessage({ port: ch.port2, pid, env, argv }, [ch.port2]);
      w.onmessage = ({ data: m }) => {
        if (m.t === 'out') { buf += m.s; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) lines.push(buf.slice(0, i)); waiting?.(); }
        else if (m.t === 'err') { errs.push(m.s); if (errs.length > 200) errs.shift(); waiting?.(); } else if (m.t === 'crash') died(m.why); else if (m.t === 'exit') died(`she stopped (${m.code})`);
      };
      w.onerror = (e) => died(e.message || 'a worker would not start');
      return w;
    };
    const until = (pred, ms) => new Promise((ok, no) => {
      const t = setTimeout(() => { waiting = null; no(new Error('no answer in time; last words: ' + errs.slice(-4).join(' ').slice(-600))); }, ms);
      (waiting = () => { const got = pred(); if (got !== undefined || dead) { clearTimeout(t); waiting = null; dead ? no(new Error(dead)) : ok(got); } })();
    });
    run(['node', '/inst/parts/janus/native/organs/hyperlexicon/door.mjs', '--bin', '/inst/data/hyperlexicon', '--layer', '/inst/wiktionary/layer.jsonl', '--port', PORT]);
    const t0 = Date.now(), dictionaryOpen = () => until(() => (errs.some((l) => l.includes(' hyperlexicon door ')) ? true : undefined), START_MS);   // nothing is read before the dictionary can be asked: a start that does not wait for it gives a chat whose every reading is refused
    const end = () => { navigator.serviceWorker.removeEventListener('message', asked); for (const w of workers) w.terminate(); };
    if (door) {
      run(['node', CHAT, DOOR]); await until(() => (errs.some((l) => l.includes(`http://127.0.0.1:${DOOR}`)) ? true : undefined), START_MS); const chatIn = Date.now() - t0; await dictionaryOpen(); errs.push(`the chat was there in ${chatIn} ms, the dictionary in ${Date.now() - t0} ms\n`);
      const ch = new MessageChannel(), line = ch.port1, open = new Map(); let n = 0; kernel.postMessage({ port: ch.port2 }, [ch.port2]);
      line.onmessage = ({ data: r }) => {
        const p = open.get(r.rid); if (!p) return; if (r.failed) { open.delete(r.rid); return p.no(new TypeError(r.failed)); }
        if (r.status) p.ok(new Response([204, 304].includes(r.status) ? null : new ReadableStream({ start: (c) => { p.c = c; }, cancel: () => { open.delete(r.rid); line.postMessage({ op: 'gone', rid: r.rid }); } }), { status: r.status, headers: r.type ? { 'content-type': r.type } : {} })); else if (r.chunk) p.c?.enqueue(r.chunk); else if (r.end) { open.delete(r.rid); p.c?.close(); }
      };
      return { end, log: errs, async fetch(path, { method = 'GET', headers = {}, body = null, signal } = {}) {
        const h = new Headers(headers), sent = body == null || typeof body === 'string' ? body : new Uint8Array(await new Response(body).arrayBuffer()), rid = ++n;
        return new Promise((ok, no) => { open.set(rid, { ok, no }); signal?.addEventListener('abort', () => { open.delete(rid); line.postMessage({ op: 'gone', rid }); no(signal.reason); }); line.postMessage({ op: 'fetch', rid, at: DOOR, method, path, body: sent, type: h.get('content-type') ?? (body?.type || null) }); });
      } };
    }
    const chat = run(['node', CHAT, '--turns']);
    await dictionaryOpen();
    await until(() => (lines.some((l) => l.includes('"ready"')) ? true : undefined), START_MS);
    return {
      end,
      say: async (id, message, on = () => {}) => {
        lines.length = 0; chat.postMessage({ t: 'in', s: JSON.stringify({ id, text: message }) + '\n' });
        let n = 0; const so = [];
        await until(() => {
          for (; n < lines.length; n++) { let x; try { x = JSON.parse(lines[n]); } catch { continue; } if (x.end) return true; so.push(x); const doing = doingOf(x); if (doing) on({ doing }); else { const t = replyOf(so); if (t) on({ so: t }); } }
        }, REPLY_MS);
        return lines.map((l) => JSON.parse(l)).filter((x) => !x.end);
      },
    };
  }
  async function one(message, id, on) {
    try { if (!running) on?.({ doing: STARTING }); running ??= start(); const out = await (await running).say(id, message, on); return { answered: true, text: replyOf(out) || 'Elinor said nothing.', cites: [], lines: out }; }
    catch (e) { const why = String(e.message ?? e).split('\n')[0]; stop(); return { answered: false, text: why === ELSEWHERE ? ELSEWHERE : `Elinor stopped: ${why.slice(0, 200)}`, cites: [] }; }
  }
  return {
    available: async () => !!(await installed()),
    ask: (q, view, at, { on } = {}) => { const next = turn.then(() => one(String(q).slice(0, 8000), String(at), on)); turn = next.catch(() => {}); return next; },
    door: async (onDead, env) => { running = start(onDead, env); try { const d = await running; return { fetch: d.fetch, log: d.log, close: stop }; } catch (e) { stop(); throw e; } },
    close: stop,
  };
}
