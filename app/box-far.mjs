// box-far.mjs: an app that runs on one of the person's devices, used on any other of them, wherever in the world it is. The page asks which of their own active devices can, takes the best one, and opens the app at an
// address of its own (appdoor/). Nobody else's device is asked or answered: the line checks both ends against the account (home-line.mjs).
// An app's data is on the device that first ran it, so that one is always used for it: a second, empty copy is never made because the first is off.
import { homeThrough } from './home-line.mjs'; import { farEnd } from './box-line.mjs'; import { sendMessage, messages } from './box-piece.mjs';

/** where an app is opened: a name of its own, so it shares nothing with Foldbase or another app. On this computer's own copy a .localhost name; elsewhere the one under foldbase.org */
export function placeOf(id, at = globalThis.location, wide = globalThis.EODB_APPS_AT || 'apps.foldbase.org') { const near = at.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(at.hostname); return near ? `http://${id}.localhost${at.port ? ':' + at.port : ''}` : `https://${id}.${wide}`; }

/** the device to run an app on, from what each said: one that has it, then one that is ready, then the freest. said: [{ pub, can, ready, room, apps }], the nearest (this one, pub '') first. home: where the log says it lives.
 * -> { pub } | { off: pub } (its own device does not answer) | { none: true } */
export function choose(said, id, home = null) {
  const has = said.filter((s) => s.apps?.some((a) => a.id === id)), up = has.find((s) => s.apps.find((a) => a.id === id).running);
  if (home !== null) { const h = has.find((s) => s.pub === home); if (h) return { pub: h.pub }; if (!said.some((s) => s.pub === home)) return { off: home }; }
  if (up || has[0]) return { pub: (up || has[0]).pub }; const can = said.filter((s) => s.can); if (!can.length) return { none: true };
  return { pub: [...can].sort((a, b) => Number(b.ready) - Number(a.ready) || (b.pub === '') - (a.pub === '') || (b.room || 0) - (a.room || 0))[0].pub };
}

/** cfg: { relay, acct, me, sign, own() }. */
export function farBoxes(cfg) {
  const L = farEnd((pub) => homeThrough({ ...cfg, home: pub, use: 'apps', ms: 15_000 })), others = () => cfg.own().filter((p) => p !== cfg.me);
  return {
    others, ask: L.ask, close: L.close,
    /** what each of the person's other devices can do. Each is told of as it answers, so a slow or absent one holds nobody up */
    facts: (each = () => {}, ms = 8000) => Promise.all(others().map((pub) => L.ask(pub, { ask: 'facts' }, ms).then((f) => { const x = { pub, ...f }; each(x); return x; }, () => null))).then((l) => l.filter(Boolean)),
    /** a file of an app, a piece at a time as it comes: nothing of it was here before. got(bytes so far, of) */
    file: (pub, id, file, got = () => {}) => new Promise((ok, no) => { const parts = []; let n = 0, size = 0; L.open(pub, { file, id }, { head: (h) => { size = h.size; }, data: (b) => { parts.push(b.slice()); n += b.length; got(n, size); }, end: () => (n === size ? ok(new Blob(parts)) : no(new Error('The file came cut short.'))), stop: (why) => no(new Error(why)) }).then((s) => s.end(), no); }),
    /** the app's page asks through this port: each request and socket becomes a stream to the device */
    serve(port, pub, app, { lost = () => {} } = {}) {
      port.onmessage = ({ data: m, ports: [p] }) => {
        if (!p || !m) return;
        if (m.cookie) { L.ask(pub, { ask: 'cookie', id: app, cookie: String(m.cookie) }).catch(() => {}); return; }
        if (m.http) {
          let more = null, want = 1, s = null, off = false; const stop = () => { off = true; s?.stop(); more?.(); };
          p.onmessage = ({ data }) => { if (data === 'stop') stop(); else { want++; const w = more; more = null; w?.(); } };
          L.open(pub, { app, ...m.http }, { head: (h) => p.postMessage({ head: h }), data: async (b) => { while (want <= 0 && !off) await new Promise((r) => { more = r; }); if (off) return; want--; const c = b.slice(); p.postMessage({ data: c.buffer }, [c.buffer]); }, end: () => p.postMessage({ end: true }), stop: (why, answered) => { if (off) return; p.postMessage({ stop: why }); if (!answered) lost(why); } })
            .then(async (x) => { s = x; if (off) return s.stop(); if (m.body) await s.write(new Uint8Array(m.body)); s.end(); }).catch((e) => { p.postMessage({ stop: e.message }); lost(e.message); });
        } else if (m.ws) {
          let s = null, out = Promise.resolve(); const early = [], take = messages((d) => p.postMessage({ message: d })), act = (data) => { if (data.close) s.stop(); else out = out.then(() => sendMessage(s, data.message)).catch(() => {}); }; p.onmessage = ({ data }) => (s ? act(data) : early.push(data));
          L.open(pub, { app, ws: true, ...m.ws }, { head: (h) => p.postMessage(h), data: take, stop: (why) => p.postMessage({ closed: Number(/^closed (\d{4})$/.exec(why)?.[1]) || 1006 }) }).then((x) => { s = x; early.forEach(act); }, () => p.postMessage({ closed: 1006 }));   // regex-ok: our own word for a closing
        }
      };
    },
  };
}
