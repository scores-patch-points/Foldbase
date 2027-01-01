// push-watch.mjs: a device's side of relay-push.mjs: hold a WebSocket to a relay and be told "something new" in this space's box. Told nothing else.
// A relay that does not offer it (older code) just never goes live, is tried again ever less often, and is polled as before.
import { passFor } from './keys/def-ground/box.mjs';

const FIRST_MS = 2000, MOST_MS = 10 * 60 * 1000, SILENT_MS = 60_000;   // typed gaps: hand-set. The relay says "hb" every 25 s

/** onLive(text): a live note another device sent (live-note.mjs); send(text) sends one, and is false when the socket is not open. onNotice(): look now. onState(live): the socket became live or stopped being. */
export function watchRelay(base, { spaceKey, onNotice = () => {}, onState = () => {}, onLive = () => {}, WS = globalThis.WebSocket, firstMs = FIRST_MS, silentMs = SILENT_MS } = {}) {
  let ws = null, live = false, shut = false, wait = firstMs, again = null, silence = null;
  const url = base.replace(/\/+$/, '').replace(/^http/i, 'ws') + '/watch';   // regex-ok: an address
  const state = (is) => { if (is !== live) { live = is; onState(is); } };
  const end = (sock) => {
    if (ws !== sock) return;
    ws = null; clearTimeout(silence); state(false);
    try { sock.close(); } catch { /* already */ }
    if (shut) return;
    again = setTimeout(open, wait); again.unref?.();
    wait = Math.min(MOST_MS, wait * 2);
  };
  const heard = (sock) => { clearTimeout(silence); silence = setTimeout(end, silentMs, sock); silence.unref?.(); };
  function open() {
    if (shut || !WS || !spaceKey) return;
    let sock; try { sock = ws = new WS(url); } catch { return; }
    heard(sock);
    sock.onopen = async () => { try { sock.send(JSON.stringify({ pass: await passFor(spaceKey, base) })); } catch { end(sock); } };
    sock.onmessage = (e) => {
      if (ws !== sock) return;
      heard(sock);
      if (e.data === 'ok') { wait = firstMs; state(true); onNotice(); }   // what arrived while nothing was open is looked for once
      else if (e.data === 'new') onNotice();
      else if (typeof e.data === 'string' && e.data[0] === 'L') onLive(e.data.slice(1));
    };
    sock.onerror = () => end(sock); sock.onclose = () => end(sock);
  }
  open();
  return { live: () => live, send(text) { if (!live || !ws) return false; try { ws.send('L' + text); return true; } catch { return false; } }, close() { shut = true; clearTimeout(again); if (ws) end(ws); } };
}
