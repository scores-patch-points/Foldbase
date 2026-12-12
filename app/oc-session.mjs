// oc-session.mjs: which OpenCode server session belongs to which chat thread. A session id is meaningful
// only to the server that holds it, so the link lives in this browser's storage (localStorage in the page,
// any {getItem,setItem} pair in a test) — never in the log, where another device would read an address it
// cannot reach. The chat's words are entries in the log; this map is only the thread link, kept beside them.
//
//   load(store)                 -> {chatId: sessionId} ({} when nothing is kept, or it cannot be read)
//   save(store, map)            -> keep it (a store that cannot be written is left alone, not fatal)
//   sessionFor(map, chatId)     -> the session id, or null
//   remember(map, chatId, sid)  -> map with the link set (the map itself, so calls chain)
//   forget(map, chatId)         -> map with the link dropped (the map itself, so calls chain)
const KEY = 'eodb-oc-sessions';
const clean = (v) => (typeof v === 'string' && v ? v : null);

export function load(store) {
  try {
    const raw = store && store.getItem(KEY);
    if (!raw) return {};
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out = {};
    for (const [k, v] of Object.entries(o)) { const s = clean(v); if (s) out[k] = s; }
    return out;
  } catch { return {}; }
}

export function save(store, map) {
  try { if (store) store.setItem(KEY, JSON.stringify(map || {})); } catch { /* a store that cannot be written is left alone */ }
}

export function sessionFor(map, chatId) { return (map && clean(map[chatId])) || null; }

export function remember(map, chatId, sid) { const s = clean(sid); if (map && chatId && s) map[chatId] = s; return map; }

export function forget(map, chatId) { if (map && chatId) delete map[chatId]; return map; }
