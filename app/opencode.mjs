// opencode.mjs: drive a local (or remote) OpenCode server over its HTTP API, from the browser. Browser-safe (fetch + btoa + TextDecoder).
// It is always the one a Foldbase started, reached at that Foldbase's /oc, with its key as a Bearer token.
//
//   info(config)                    -> server info (null if unreachable)
//   createSession(config, {cwd})    -> { id, ... }
//   prompt(config, sessionId, text) -> POST the message
//   chat(config, sessionId, text, { onDelta, onTool }) -> { text, tools, sessionId }  (streams deltas via the SSE /api/event)
//   listSessions(config) / getSession(config, id)

import { isBridgeUrl } from './oc-find.mjs';

const base = (config) => String(config.url || '').replace(/\/+$/, '');
const rootOf = (config) => String(config.root || (typeof location !== 'undefined' ? location.href : 'http://localhost'));
const LOOP = (host) => host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0' || /^127\./.test(host);

/** an OpenCode is used only through a Foldbase's own /oc: that one was started in its box (project-box.mjs), and any other may open what it
 *  likes. And nothing is said to an address that carries it in the clear to another machine: the prompts, the files read and the answers are the
 *  whole of what this does. Checked here, at the one place every request passes, so no caller can go around it. A relative address is
 *  judged by the page it is on. */
function sealed(config) {
  let u;
  try { u = new URL(base(config), rootOf(config)); } catch { return; }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!isBridgeUrl(u.pathname)) throw Object.assign(new Error(`opencode: ${u.origin} is not a Foldbase's own OpenCode, so nothing was sent. Its address ends in /oc`), { refusal: true });
  if (LOOP(host) || u.protocol === 'https:' || /\.onion$/i.test(host)) return;
  const err = new Error(`opencode: ${u.origin} is not encrypted, so nothing was sent: the prompts and what it reads would be readable on the way. Use https, an .onion address, or this computer`);
  err.refusal = true;
  throw err;
}
/** /oc takes that Foldbase's key as a Bearer token. With no key the same-origin case sends nothing at all and the browser's pairing
 *  cookie speaks for it. ngrok-skip-browser-warning bypasses the free-tier interstitial page for XHR/fetch; harmless everywhere else. */
const auth = (config) => {
  sealed(config);
  return { 'ngrok-skip-browser-warning': '1', ...(config.password ? { Authorization: 'Bearer ' + config.password } : {}) };
};

async function j(r) {
  if (!r.ok) { let m = 'HTTP ' + r.status; try { const b = await r.json(); m = b.message || b.error || m; } catch { /* not json */ } throw new Error('opencode: ' + m); }
  return r.status === 204 ? null : r.json();
}

// "not here" is null, so callers can say "nothing answers"; a refusal is not that, and is passed on as it is
export async function info(config) { try { const r = await fetch(base(config) + '/api/info', { headers: auth(config) }); return r.ok ? r.json() : null; } catch (e) { if (e && e.refusal) throw e; return null; } }
export async function createSession(config, { cwd } = {}) { const body = (cwd && cwd !== '.') ? { location: { directory: cwd } } : {}; const s = await j(await fetch(base(config) + '/api/session', { method: 'POST', headers: { ...auth(config), 'content-type': 'application/json' }, body: JSON.stringify(body) })); return s.data ?? s; }
export async function prompt(config, sessionId, text) { return j(await fetch(base(config) + '/api/session/' + encodeURIComponent(sessionId) + '/prompt', { method: 'POST', headers: { ...auth(config), 'content-type': 'application/json' }, body: JSON.stringify({ text }) })); }
export async function listSessions(config) { const s = await j(await fetch(base(config) + '/api/session', { headers: auth(config) })); return s.data ?? s; }
export async function getSession(config, sessionId) { const s = await j(await fetch(base(config) + '/api/session/' + encodeURIComponent(sessionId), { headers: auth(config) })); return s.data ?? s; }

/** subscribe to the SSE event stream. onEvent(type, data). Returns an abort() function. */
export function stream(config, onEvent, onError) {
  const ctl = new AbortController();
  (async () => {
    try {
      const r = await fetch(base(config) + '/api/event', { headers: { ...auth(config), accept: 'text/event-stream' }, signal: ctl.signal });
      if (!r.ok) throw new Error('event HTTP ' + r.status);
      const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          for (const line of chunk.split('\n')) { const m = /^data:\s*(.*)$/.exec(line); if (m) { try { const ev = JSON.parse(m[1]); onEvent(ev.type, ev.data || {}, ev); } catch { /* partial/other */ } } }
        }
      }
    } catch (e) { if (e.name !== 'AbortError' && onError) onError(e); }
  })();
  return () => ctl.abort();
}

/** one prompt→response: opens the stream, sends the prompt, collects text deltas + tool calls for this session, resolves on idle. `signal` stops waiting (the stream is closed). */
export async function chat(config, sessionId, text, { onDelta, onTool, timeoutMs = 300000, signal } = {}) {
  let full = ''; const tools = [];
  if (signal && signal.aborted) throw Object.assign(new Error('opencode: stopped'), { name: 'AbortError' });
  const done = new Promise((resolve, reject) => {
    let over = false, stop = () => {}, timer = null, onAbort = null;
    const finish = (fn, v) => {
      if (over) return; over = true;
      clearTimeout(timer); stop(); if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      fn(v);
    };
    timer = setTimeout(() => finish(reject, new Error('opencode: timed out waiting for the session to go idle')), timeoutMs);
    onAbort = () => finish(reject, Object.assign(new Error('opencode: stopped'), { name: 'AbortError' }));
    stop = stream(config, (type, data) => {
      if (data.sessionID !== sessionId) return;
      if (type === 'session.text.delta' && data.delta) { full += data.delta; if (onDelta) onDelta(data.delta); }
      else if (type === 'session.tool.called') { const t = data.tool || data.name || {}; tools.push(typeof t === 'string' ? t : (t.name || t.id || 'tool')); if (onTool) onTool(data); }
      else if (type === 'session.idle') finish(resolve, { text: full, tools, sessionId });
    }, (e) => finish(reject, e));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
  await prompt(config, sessionId, text);   // sent after the stream is established, so no delta is missed
  return done;
}
