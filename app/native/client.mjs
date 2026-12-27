// client.mjs: AI Chat's reader when no computer's Elinor is here and her files are on this device: her own chat door (chat.mjs --turns), parts and dictionary door, in workers. The same { available, ask } the page already asks.
import { installed, PORT } from './store.mjs';
import { replyOf } from '../elinor-reply.mjs';
const here = (f) => new URL(f, import.meta.url), START_MS = 180_000, REPLY_MS = 600_000;
export const STARTING = 'Elinor is starting.', ELSEWHERE = 'Elinor is open in another tab.';

export function makeNativeElinor() {
  let running = null, turn = Promise.resolve(), release = null;
  const stop = () => { const r = running; running = null; r?.then((x) => x.end()).catch(() => {}); release?.(); release = null; };
  const hold = () => new Promise((ok, no) => { if (!navigator.locks) return ok(); navigator.locks.request('elinor', { ifAvailable: true }, (lock) => { if (!lock) return no(new Error(ELSEWHERE)); ok(); return new Promise((r) => { release = r; }); }); });
  async function start() {
    await hold();
    const reg = await navigator.serviceWorker.register(here('sw.js'), { scope: here('./').href, type: 'classic' });
    const sw = reg.installing || reg.waiting || reg.active; if (sw.state !== 'activated') await new Promise((ok) => sw.addEventListener('statechange', () => sw.state === 'activated' && ok()));
    const workers = [], kernel = new Worker(here('kernel.mjs'), { type: 'module' }); workers.push(kernel);
    const lines = [], errs = []; let buf = '', waiting = null, dead = null;
    const died = (why) => { dead = why; waiting?.(); stop(); };
    const wire = () => { const ch = new MessageChannel(); kernel.postMessage({ calls: ch.port1 }, [ch.port1]); reg.active.postMessage({ port: ch.port2 }, [ch.port2]); };
    const asked = (e) => { if (e.data?.elinor === 'line') wire(); };
    navigator.serviceWorker.addEventListener('message', asked); navigator.serviceWorker.startMessages();
    const env0 = await new Promise((ok, no) => { kernel.onmessage = ({ data }) => (data.failed ? no(new Error(data.failed)) : ok(data.env)); kernel.onerror = (e) => no(new Error(e.message)); kernel.postMessage({ start: true }); });
    wire();
    const env = { ...env0, PATH: '/bin', HOME: '/inst/home', ELINOR_DOOR: `http://127.0.0.1:${PORT}`, INSTANCE_ROOT: '/inst', KHORA_COMPILED_DIR: '/inst/home/.khora/compiled' };
    const run = (argv) => {
      const ch = new MessageChannel(), w = new Worker(here('boot.mjs'), { type: 'module' }); workers.push(w);
      kernel.postMessage({ port: ch.port1 }, [ch.port1]); w.postMessage({ port: ch.port2, env, argv }, [ch.port2]);
      w.onmessage = ({ data: m }) => {
        if (m.t === 'out') { buf += m.s; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) lines.push(buf.slice(0, i)); waiting?.(); }
        else if (m.t === 'err') { errs.push(m.s); if (errs.length > 200) errs.shift(); } else if (m.t === 'crash') died(m.why); else if (m.t === 'exit') died(`she stopped (${m.code})`);
      };
      w.onerror = (e) => died(e.message || 'a worker would not start');
      return w;
    };
    const until = (pred, ms) => new Promise((ok, no) => {
      const t = setTimeout(() => { waiting = null; no(new Error('she did not answer')); }, ms);
      (waiting = () => { const got = pred(); if (got !== undefined || dead) { clearTimeout(t); waiting = null; dead ? no(new Error(dead)) : ok(got); } })();
    });
    run(['node', '/inst/parts/janus/native/organs/hyperlexicon/door.mjs', '--bin', '/inst/data/hyperlexicon', '--layer', '/inst/wiktionary/layer.jsonl', '--port', PORT]);
    const chat = run(['node', '/inst/chat.mjs', '--turns']);
    await until(() => (lines.some((l) => l.includes('"ready"')) ? true : undefined), START_MS);
    return {
      end: () => { navigator.serviceWorker.removeEventListener('message', asked); for (const w of workers) w.terminate(); },
      say: async (id, message) => {
        lines.length = 0; chat.postMessage({ t: 'in', s: JSON.stringify({ id, text: message }) + '\n' });
        await until(() => (lines.includes('{"end":true}') ? true : undefined), REPLY_MS);
        return lines.map((l) => JSON.parse(l)).filter((x) => !x.end);
      },
    };
  }
  async function one(message, id) {
    try { running ??= start(); const out = await (await running).say(id, message); return { answered: true, text: replyOf(out) || 'Elinor said nothing.', cites: [], lines: out }; }
    catch (e) { const why = String(e.message ?? e).split('\n')[0]; stop(); return { answered: false, text: why === ELSEWHERE ? ELSEWHERE : `Elinor stopped: ${why.slice(0, 200)}`, cites: [] }; }
  }
  return {
    available: async () => !!(await installed()),
    ask: (q, view, at) => { const next = turn.then(() => one(String(q).slice(0, 8000), String(at))); turn = next.catch(() => {}); return next; },
    close: stop,
  };
}

/** the reader the page asks: a computer's Elinor when there is one, else hers on this device */
export function withNative(reader, own = makeNativeElinor()) {
  let far = null;
  return {
    computer: () => far,
    available: async () => { far = await reader.available(); return far || own.available().catch(() => false); },
    ask: async (q, view, at, opts) => {
      if (far ?? (far = await reader.available())) return reader.ask(q, view, at, opts);
      const r = await own.ask(q, view, at);
      if (r.answered && view?.docs?.length) r.text += '\n\nThis Elinor cannot read your space yet.';
      return r;
    },
  };
}
