// own-model.mjs: the two extras of AI Chat, each off until picked: a model on this computer (Ollama), and a model elsewhere with the person's own key.
// The key stays on this device, sealed: AES-GCM under a key this browser cannot hand out (not extractable, kept in IndexedDB); only the sealed bytes are in localStorage.
// What leaves is what is in `body`: the model's name and the words. No cookie, no referrer, no name, no id. Each call with the key is noted here, on this device (sent()).
export const OLLAMA = 'http://127.0.0.1:11434';
const BOX = 'eodb-own-key', SENT = 'eodb-own-sent', MOST = 50;   // typed gap: how many calls are remembered
const te = new TextEncoder(), td = new TextDecoder(), b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u))), un = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function deviceKeys() {
  const open = () => new Promise((ok, no) => { const r = indexedDB.open('eodb-own-model', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  return { async get() { const db = await open(); return req(db.transaction('k').objectStore('k').get('seal')); }, async put(v) { const db = await open(); return req(db.transaction('k', 'readwrite').objectStore('k').put(v, 'seal')); } };
}

export function makeOwnModel({ fetch: f = (...a) => fetch(...a), store = globalThis.localStorage, keys = null, now = () => new Date().toISOString() } = {}) {
  const read = (k, d) => { try { return JSON.parse(store.getItem(k)) ?? d; } catch (e) { return d; } };
  const sealKey = async () => { keys ||= deviceKeys(); let k = await keys.get(); if (!k) { k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await keys.put(k); } return k; };
  /** where the key goes: https, or this computer */
  const okAt = (url) => { try { const u = new URL(url); return u.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(u.hostname); } catch (e) { return false; } };
  async function save({ url, model, key }) {
    if (!okAt(url) || !model || !key) throw new Error('give an https address, a model and a key');
    const iv = crypto.getRandomValues(new Uint8Array(12)), sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(), te.encode(key));
    store.setItem(BOX, JSON.stringify({ url: url.replace(/\/+$/, ''), model, iv: b64(iv), sealed: b64(sealed) }));   // regex-ok: trailing slashes of an address
  }
  const saved = () => { const b = read(BOX, null); return b ? { url: b.url, model: b.model } : null; };
  const forget = () => store.removeItem(BOX);
  const post = async (url, headers, body) => { const r = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' }); if (!r.ok) throw new Error('it answered ' + r.status); return r.json(); };
  /** ask the model elsewhere. `notes`: text of the space, sent only when the person said so */
  async function ask(q, { notes = '' } = {}) {
    const b = read(BOX, null); if (!b) throw new Error('no key is kept on this device');
    const key = td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un(b.iv) }, await sealKey(), un(b.sealed)));
    const content = notes ? 'Notes:\n' + notes + '\n\nQuestion: ' + q : q, note = { at: now(), to: new URL(b.url).host, model: b.model, sent: content.slice(0, 2000), chars: content.length, notes: !!notes };
    store.setItem(SENT, JSON.stringify([note, ...read(SENT, [])].slice(0, MOST)));   // noted before it goes, so a call that fails is noted too
    const d = await post(b.url + '/chat/completions', { authorization: 'Bearer ' + key }, { model: b.model, messages: [{ role: 'user', content }], stream: false });
    return { text: String(d?.choices?.[0]?.message?.content || ''), to: note.to, model: b.model };
  }
  /** the models on this computer, [] where there is no Ollama */
  async function locals() { try { const r = await f(OLLAMA + '/api/tags', { credentials: 'omit' }); return r.ok ? ((await r.json()).models || []).map((m) => m.name) : []; } catch (e) { return []; } }
  async function local(model, q) { const d = await post(OLLAMA + '/api/chat', {}, { model, messages: [{ role: 'user', content: q }], stream: false }); return String(d?.message?.content || ''); }
  return { save, saved, forget, ask, sent: () => read(SENT, []), locals, local };
}
