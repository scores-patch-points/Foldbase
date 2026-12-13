// remote-input.mjs: drive a remote page without ever holding its logins. A viewer (phone) sends input actions; the host (desktop, where the cookies live)
// applies them to its own page. Actions are data, validated before use; nothing in an action can name a credential, a token, or a secret — there is
// nowhere to put one and nothing that reads one. Out-of-band (never logged): inputs are ephemeral like voice packets, not history like entries.
// A missed tap is retried by the person, not repaired by the log; what IS recorded is the session (join/device records already in the log), not each keystroke.
export const KINDS = Object.freeze(['tap', 'scroll', 'type', 'key']);

/** an input action. All fields plain JSON; `at` orders concurrent taps (later wins for the same target). Returns null if malformed (never throw on input). */
export function action(kind, data = {}) {
  if (!KINDS.includes(kind)) return null;
  const at = typeof data.at === 'number' && Number.isFinite(data.at) ? data.at : 0;
  if (kind === 'tap') {
    if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return null;
    return { kind, x: data.x, y: data.y, at };
  }
  if (kind === 'scroll') {
    if (!Number.isFinite(data.dx) || !Number.isFinite(data.dy)) return null;
    return { kind, dx: data.dx, dy: data.dy, at };
  }
  if (kind === 'type') {
    if (typeof data.text !== 'string' || !data.text) return null;
    return { kind, text: data.text.slice(0, 1024), at };
  }
  if (kind === 'key') {
    if (typeof data.key !== 'string' || !data.key) return null;
    return { kind, key: data.key.slice(0, 32), at };
  }
  return null;
}

/** apply one action to a page. `page` is anything with tap(x,y)/scroll(dx,dy)/type(text)/key(k): a real DOM adapter in the browser, a mock in tests. Re-validates first, so even a hand-built object is checked, not trusted. Returns what happened, never throws. */
export async function applyAction(page, act) {
  const clean = act && action(act.kind, act);
  if (!clean) return { ok: false, why: 'not-an-action' };
  try {
    if (clean.kind === 'tap' && typeof page.tap === 'function') { await page.tap(clean.x, clean.y); return { ok: true, kind: clean.kind }; }
    if (clean.kind === 'scroll' && typeof page.scroll === 'function') { await page.scroll(clean.dx, clean.dy); return { ok: true, kind: clean.kind }; }
    if (clean.kind === 'type' && typeof page.type === 'function') { await page.type(clean.text); return { ok: true, kind: clean.kind }; }
    if (clean.kind === 'key' && typeof page.key === 'function') { await page.key(clean.key); return { ok: true, kind: clean.kind }; }
    return { ok: false, why: 'page-cannot' };
  } catch (e) { return { ok: false, why: String((e && e.message) || e).slice(0, 80) }; }
}

/** serialize actions for the wire (direct message or relay put). Plain JSON only: nothing here can carry a credential even if asked to, because there is no field for one. */
export function pack(actions) {
  return JSON.stringify((Array.isArray(actions) ? actions : [actions]).filter((a) => a && KINDS.includes(a.kind)));
}
export function unpack(text) {
  try { const v = JSON.parse(String(text || '')); return (Array.isArray(v) ? v : []).map((a) => action(a && a.kind, a)).filter(Boolean); }
  catch { return []; }
}
