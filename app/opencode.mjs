// opencode.mjs: drive a local (or remote) OpenCode server over its HTTP API, from the browser. Browser-safe (fetch + btoa + TextDecoder).
// Auth is HTTP Basic (username defaults to "opencode", password from OPENCODE_SERVER_PASSWORD or a pairing session token).
//
//   info(config)                    -> server info (null if unreachable)
//   createSession(config, {cwd})    -> { id, ... }
//   prompt(config, sessionId, text) -> POST the message
//   chat(config, sessionId, text, { onDelta, onTool }) -> { text, tools, sessionId }  (streams deltas via the SSE /api/event)
//   listSessions(config) / getSession(config, id)

const base = (config) => String(config.url || '').replace(/\/+$/, '');
const rootOf = (config) => String(config.root || (typeof location !== 'undefined' ? location.href : 'http://localhost'));
const LOOP = (host) => host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0' || /^127\./.test(host);

/** nothing is said to an address that carries it in the clear to another machine: the prompts, the files read and the answers are the
 *  whole of what this does. Checked here, at the one place every request passes, so no caller can go around it. A relative address is
 *  judged by the page it is on. */
function sealed(config) {
  let u;
  try { u = new URL(base(config), rootOf(config)); } catch { return; }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (LOOP(host) || u.protocol === 'https:' || /\.onion$/i.test(host)) return;
  const err = new Error(`opencode: ${u.origin} is not encrypted, so nothing was sent: the prompts and what it reads would be readable on the way. Use https, an .onion address, or this computer`);
  err.refusal = true;
  throw err;
}
/** /oc is this app's own server, not OpenCode itself: it takes the server's key as a Bearer token, where OpenCode takes a Basic password.
 *  With no key the same-origin case sends nothing at all and the browser's pairing cookie speaks for it. */
const viaBridge = (config) => config.bridge === true || /\/oc\/?$/.test(String(config.url || ''));
// A URL that starts with "/" is a same-origin proxy prefix (the app's server injects auth); otherwise send Basic auth ourselves.
// ngrok-skip-browser-warning bypasses the free-tier interstitial page for XHR/fetch; harmless everywhere else.
const auth = (config) => {
  sealed(config);
  const h = { 'ngrok-skip-browser-warning': '1' };
  if (viaBridge(config)) { if (config.password) h.Authorization = 'Bearer ' + config.password; }
  else if (!(config.url && String(config.url).startsWith('/'))) h.Authorization = 'Basic ' + btoa((config.username || 'opencode') + ':' + (config.password || ''));
  return h;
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

/** create a short-lived, single-use pairing code (requires an already-authenticated client). Returns { code, expires_in }. */
export async function pair(config) { return j(await fetch(base(config) + '/api/pair', { method: 'POST', headers: { ...auth(config), 'content-type': 'application/json' }, body: JSON.stringify({}) })); }

/** redeem a pairing code (no auth — the code IS the credential). Returns { token }, used as the password. */
export async function connect(config, code) { sealed(config); return j(await fetch(base(config) + '/auth/connect/' + encodeURIComponent(code), { headers: { accept: 'application/json', 'ngrok-skip-browser-warning': '1' } })); }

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
