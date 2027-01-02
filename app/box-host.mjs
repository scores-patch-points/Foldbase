// box-host.mjs: the answering end of box-line.mjs, on the device that runs the apps: what it can do, setting one up, and each request and socket of an app's page.
// Who asks was checked by the line (home-line.mjs): an active device of this person's own account, and nobody else. Here only an app that is up is reached, by its name, at the port the gate (box-run.mjs) knows.
// Typed gap: an address an app was told to call itself at set-up (box-plan.mjs) is this computer's.
import http from 'node:http'; import { streams } from './box-line.mjs'; import { sendMessage, messages } from './box-piece.mjs';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;   // regex-ok: an app's id
const OFF = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'upgrade', 'host', 'cookie', 'content-length', 'accept-encoding', 'trailer', 'expect']);
const PLACE = /^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/;   // regex-ok: a host and port
const heads = (h, app, host) => { const o = {}; for (const [k, v] of Object.entries(h || {})) if (typeof v === 'string' && !OFF.has(k.toLowerCase())) o[k.toLowerCase()] = v; o.host = PLACE.test(host || '') ? host : app + '.localhost'; o['accept-encoding'] = 'gzip'; return o; };   // gzip: what the browser at the other end can undo, and less to carry

/** one line's end. box: box-run.mjs's. send(u8). -> { take(u8), close() } */
export function boxHost(box, send) {
  const job = (j) => (j ? { say: j.say, part: j.part, done: j.done, error: j.error ? j.error : '', ...(j.out ? { path: j.out.path, login: j.out.login } : {}) } : { done: true, error: 'nothing is being set up' });
  const asks = {
    facts: () => box.facts(),
    run: (q) => job(box.run(q.store, q.id)), job: (q) => job(box.job(q.id)), stop: async (q) => { await box.stop(q.id); return { ok: true }; }, internet: async (q) => { await box.internet(q.id, q.on === true); return { ok: true }; },
    files: async (q) => ({ files: await box.files.list(q.id, String(q.path || '')) }),
    cookie: (q) => { box.jar(q.id).said(String(q.cookie)); return { ok: true }; },
  };
  const M = streams(send, async (q, s) => {
    if (q.file !== undefined) { if (!ID.test(q.id || '')) throw new Error('not understood'); const size = await box.files.size(q.id, String(q.file)); if (size < 0) throw new Error('There is no such file.'); s.head({ size }); for await (const b of box.files.bytes(q.id, String(q.file))) await s.write(b); return s.end(); }
    if (q.ask) { const f = Object.hasOwn(asks, q.ask) && asks[q.ask]; let r; try { if (!f || (q.id !== undefined && !ID.test(q.id))) throw new Error('not understood'); r = await f(q); } catch (e) { r = { failed: e.message }; } s.head(r.failed ? { error: r.failed } : r); return s.end(); }
    const port = ID.test(q.app || '') && box.portOf(q.app); if (!port) throw new Error('That app is not running.'); const path = String(q.path || '/'); if (path[0] !== '/') throw new Error('not understood'); const jar = box.jar(q.app);
    if (q.ws) return socket(q, s, port, path, jar);
    const h = heads(q.headers, q.app, q.host), c = jar.for(path); if (c) h.cookie = c; h['x-forwarded-proto'] = q.secure ? 'https' : 'http'; if (q.size >= 0) h['content-length'] = String(q.size);
    const r = http.request({ host: '127.0.0.1', port, method: q.method, path, headers: h }, async (m) => {
      const out = []; for (let i = 0; i < m.rawHeaders.length; i += 2) { const k = m.rawHeaders[i].toLowerCase(); if (k === 'set-cookie') jar.took(m.rawHeaders[i + 1], path); else if (!OFF.has(k)) out.push([k, m.rawHeaders[i + 1]]); }
      s.head({ status: m.statusCode, headers: out, cookies: jar.seen(path) }); try { for await (const b of m) await s.write(b); s.end(); } catch { s.stop('The app stopped answering.'); m.destroy(); }
    });
    r.on('error', () => s.stop('The app did not answer.')); s.on.data = (b) => new Promise((ok) => { r.write(b, () => ok()); }); s.on.end = () => r.end(); s.on.stop = () => r.destroy();
  });
  function socket(q, s, port, path, jar) {
    const c = jar.for(path), h = heads(q.headers, q.app, q.host); if (c) h.cookie = c; delete h['accept-encoding']; const ws = new WebSocket('ws://127.0.0.1:' + port + path, { protocols: Array.isArray(q.protocols) ? q.protocols.map(String) : [], headers: h }); ws.binaryType = 'arraybuffer'; let out = Promise.resolve();
    ws.onopen = () => s.head({ open: true, protocol: ws.protocol }); ws.onmessage = (e) => { out = out.then(() => sendMessage(s, e.data)).catch(() => ws.close()); }; ws.onclose = (e) => { out = out.then(() => { if (!s.dead) s.stop('closed ' + (e.code || 1005)); }); }; ws.onerror = () => {};
    const take = messages((d) => ws.send(d)); s.on.data = (b) => take(b); s.on.end = () => ws.close(); s.on.stop = () => { try { ws.close(); } catch { /* not open yet */ } };
  }
  return M;
}
