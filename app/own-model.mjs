// own-model.mjs: AI Chat's two extra places: a model on this computer (Ollama), and external models with the person's own keys.
// A key stays on this device, sealed: AES-GCM under a key this browser cannot hand out (not extractable, kept in IndexedDB); only sealed
// bytes are in localStorage. What leaves is the model's name, the person's words, and notes only when ticked, sealed and in EOT. Each call is noted
// here before it goes, and each external model is a row in a list (a name, an address, a model) the chat's dropdown shows.
import { inVault, vaultPlace } from './vault-page.mjs';
import { makeGate } from './hyphae/agent.mjs';
import { makeWall } from './hyphae/ai-wall.mjs';
import { HOW, handOver, noteLines } from './hyphae/ai-eot.mjs';
import { agentDoor } from './agent-gary.mjs';

export const OLLAMA = 'http://127.0.0.1:11434';
const LIST = 'eodb-own-models', CURRENT = 'eodb-own-current', SENT = 'eodb-own-sent', OLD = 'eodb-own-key', MOST = 50;   // typed gap: how many calls are remembered
const te = new TextEncoder(), td = new TextDecoder(), b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u))), un = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const trim = (u) => String(u || '').replace(/\/+$/, '');   // regex-ok: trailing slashes of an address

function deviceKeys() {
  // in the Mac's vault this window's IndexedDB is memory only, so a key kept there would be gone at quit and the sealed rows with it: the vault keeps it, one for each account
  if (inVault()) { const place = vaultPlace(inVault().ask, (inVault().account?.() || '') + 'eodb-own-model'); return { get: async () => (await place.getOrCreateMeta('devicekeys')).aes }; }
  const open = () => new Promise((ok, no) => { const r = indexedDB.open('eodb-own-model', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  return { async get() { const db = await open(); return req(db.transaction('k').objectStore('k').get('seal')); }, async put(v) { const db = await open(); return req(db.transaction('k', 'readwrite').objectStore('k').put(v, 'seal')); } };
}

export function makeOwnModel({ fetch: f = (...a) => fetch(...a), store = globalThis.localStorage, keys = null, now = () => new Date().toISOString() } = {}) {
  const stored = (k, d) => { try { const v = store.getItem(k); return v == null ? d : (JSON.parse(v) ?? d); } catch (e) { return d; } };
  const write = (k, v) => store.setItem(k, JSON.stringify(v));
  const sealKey = async () => { keys ||= deviceKeys(); let k = await keys.get(); if (!k) { k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await keys.put(k); } return k; };
  /** where a key goes: https, or this computer */
  const okAt = (url) => { try { const u = new URL(url); return u.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(u.hostname); } catch (e) { return false; } };
  const newId = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  /** every saved model row: the list, or the one old row a copy from before the list kept */
  const rows = () => { const list = stored(LIST, null); if (Array.isArray(list)) return list; const old = stored(OLD, null); return old ? [{ id: 'saved', ...old }] : []; };
  const entries = () => rows().filter((e) => e && e.id && e.url && e.model).map(({ id, url, model, label }) => ({ id, url, model, label: label || model }));
  const currentId = () => { const cur = store.getItem(CURRENT); return cur && rows().some((e) => e.id === cur) ? cur : (entries()[0]?.id || ''); };
  const saved = () => entries().find((e) => e.id === currentId()) || null;
  const post = async (url, headers, body) => { const r = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' }); if (!r.ok) throw new Error('it answered ' + r.status); return r.json(); };

  /** add or update an external model (url, model, key, optional label), seal its key, make it the current one. Returns { id, url, model, label } */
  async function save({ url, model, key, label = '', id = '' } = {}) {
    url = trim(url); model = String(model || '').trim();
    if (!okAt(url) || !model || !key) throw new Error('give an https address, a model and a key');
    const iv = crypto.getRandomValues(new Uint8Array(12)), sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(), te.encode(key));
    const list = rows().slice();
    const hit = (id && list.findIndex((e) => e.id === id)) || list.findIndex((e) => e.url === url && e.model === model);
    const row = { id: hit >= 0 ? list[hit].id : (id || newId()), url, model, label: String(label || '').trim(), iv: b64(iv), sealed: b64(sealed) };
    if (hit >= 0) list[hit] = row; else list.push(row);
    write(LIST, list); store.setItem(CURRENT, row.id);
    return { id: row.id, url: row.url, model: row.model, label: row.label || row.model };
  }
  const use = (id) => { if (!rows().some((e) => e.id === id)) return false; store.setItem(CURRENT, id); return true; };
  const remove = (id) => { const list = rows().filter((e) => e.id !== id); write(LIST, list); if (store.getItem(CURRENT) === id) store.removeItem(CURRENT); return list.length; };
  const forget = () => { store.removeItem(LIST); store.removeItem(CURRENT); store.removeItem(OLD); };

  /** ask an external model. `docs`: [{ id, paras }] of the space, sent only when the person said so and only as the gate, EOT and Gary let them out (hyphae/ai-eot.mjs): there is no
   *  way to hand this raw text. `kept`: how many paragraphs stayed here. `id`: which saved model (default: current) */
  async function ask(q, { docs = [], id = '', judge = null, ...other } = {}) {
    if ('notes' in other) throw new Error('notes are not sent as they stand');
    const row = rows().find((e) => e.id === (id || currentId()));
    if (!row) throw new Error('no external model is kept on this device');
    const wall = docs.length ? makeWall({ key: crypto.getRandomValues(new Uint8Array(32)), judge }) : null;
    const { lines, kept } = wall ? await noteLines(makeGate({ id: 'chat', agent: row.model, mode: 'gated' }, { wall }), docs) : { lines: [], kept: 0 };
    const read = agentDoor.hand([...(lines.length ? [{ role: 'system', content: HOW + '\n\n' + handOver(lines, { kind: 'chat-external', model: row.model }) }] : []), { role: 'user', content: q }], { model: row.model, material: 1, own: lines.length ? HOW : '', kind: 'chat-external' });
    if (read.refused.length) throw new Error('Elinor did not hand it over');
    const key = td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un(row.iv) }, await sealKey(), un(row.sealed))), content = read.messages.map((m) => m.content).join('\n\n');
    const note = { at: now(), id: row.id, to: new URL(row.url).host, model: row.model, sent: content.slice(0, 2000), chars: content.length, notes: lines.length > 0 };
    write(SENT, [note, ...stored(SENT, [])].slice(0, MOST));   // noted before it goes, so a call that fails is noted too
    const d = await post(row.url + '/chat/completions', { authorization: 'Bearer ' + key }, { model: row.model, messages: read.messages, stream: false }), text = String(d?.choices?.[0]?.message?.content || '');
    return { text: wall ? wall.restore(text) : text, to: note.to, model: row.model, id: row.id, kept };
  }
  /** the chat models on this computer, [] where there is no Ollama; a model Ollama says cannot write text is left out */
  async function locals() {
    try {
      const r = await f(OLLAMA + '/api/tags', { credentials: 'omit' }); if (!r.ok) return [];
      const names = ((await r.json()).models || []).map((m) => m.name).filter(Boolean), out = [];
      for (const name of names) {
        let writes = true;
        try { const s = await f(OLLAMA + '/api/show', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ model: name }) }); if (s.ok) { const j = await s.json(); if (Array.isArray(j.capabilities) && !j.capabilities.includes('completion')) writes = false; } } catch (e) { /* a runtime that cannot say is believed */ }
        if (writes) out.push(name);
      }
      return out;
    } catch (e) { return []; }
  }
  async function local(model, q) { const d = await post(OLLAMA + '/api/chat', {}, { model, messages: [{ role: 'user', content: q }], stream: false }); return String(d?.message?.content || ''); }
  return { OLLAMA, save, saved, entries, use, remove, forget, ask, sent: () => stored(SENT, []), locals, local };
}
