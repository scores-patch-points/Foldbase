// gmail-keep.mjs: Gmail kept on this device so that Mail opens at once: the list as it last stood, and the messages in it. Every record is sealed (AES-GCM) under a key of its own that is kept
// in this account's sealed settings, and its name says nothing (a hash made with that key), so what lies on the disk is unreadable while the account is locked.
// It is a copy for speed and nothing more: never in the space, never synced or shared. What leaves the inbox leaves here at the next look, and signing out removes all of it.
const te = new TextEncoder(), td = new TextDecoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const IV = 12, ROOM = 96e6, MOST = 12e6;   // typed gaps, hand-set: the room taken on this device, and the largest message kept
export const newMailKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** a place for sealed records: this one is memory (tests); browserStore below is this browser's own database */
export function memoryStore() { const held = new Map(); return { get: async (n) => held.get(n) || null, put: async (n, b) => { held.set(n, b); }, delete: async (n) => { held.delete(n); }, clear: async () => { held.clear(); }, held }; }
/** the name is one that removing an account takes with it (accounts.js EODB_PURGE) */
export async function browserStore(name = 'foldbase-mail') {
  if (globalThis.EODB_KEEP) return memoryStore();   // kept in the Mac's vault: nothing read is written anywhere else, as with pages (webcache.js)
  const db = await new Promise((res, rej) => { const q = indexedDB.open(name, 1); q.onupgradeneeded = () => q.result.createObjectStore('o'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  db.onversionchange = () => db.close();
  const run = (mode, f) => new Promise((res, rej) => { const tx = db.transaction('o', mode), q = f(tx.objectStore('o')); tx.oncomplete = () => res(q.result); tx.onerror = tx.onabort = () => rej(tx.error); });
  return { get: async (n) => (await run('readonly', (o) => o.get(n))) || null, put: (n, b) => run('readwrite', (o) => o.put(b, n)), delete: (n) => run('readwrite', (o) => o.delete(n)), clear: () => run('readwrite', (o) => o.clear()) };
}

export function keptMail({ key, store, room = ROOM, most = MOST }) {
  const raw = Uint8Array.from({ length: 32 }, (_, i) => parseInt(key.slice(i * 2, i * 2 + 2), 16));
  const seal = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const nameOf = async (what) => hex(await crypto.subtle.digest('SHA-256', te.encode(`foldbase-mail/1|${key}|${what}`)));
  async function read(what) {
    const name = await nameOf(what), b = await store.get(name); if (!b) return null;
    try { return { size: b.length, value: JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, IV), additionalData: te.encode(name) }, await seal, b.subarray(IV)))) }; } catch { return null; }   // not ours, or not whole: asked of Gmail again
  }
  async function write(what, value) {
    const name = await nameOf(what), iv = crypto.getRandomValues(new Uint8Array(IV)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(name) }, await seal, te.encode(JSON.stringify(value))));
    const out = new Uint8Array(IV + ct.length); out.set(iv); out.set(ct, IV); await store.put(name, out); return out.length;
  }
  let sizes = null, queue = Promise.resolve(), over = false;   // sizes: message id -> bytes, itself a sealed record
  const known = async () => (sizes ||= new Map((await read('sizes'))?.value || []));
  const inTurn = (work) => { const go = queue.then(() => (over ? undefined : work())); queue = go.catch(() => {}); return go; };
  const forget = async (ids) => { const s = await known(); let n = 0; for (const id of ids) if (s.delete(id)) { await store.delete(await nameOf(`m|${id}`)); n++; } if (n) await write('sizes', [...s]); };
  return {
    /** the inbox as it last stood: { address, items, next, born } */
    list: async () => (await read('list'))?.value || null,
    /** keep it, and let go of every message that is no longer in it */
    setList: (list) => inTurn(async () => { await write('list', list); const here = new Set(list.items.map((m) => m.id)); await forget([...(await known()).keys()].filter((id) => !here.has(id))); }),
    has: async (id) => (await known()).has(id),
    message: async (id) => (await read(`m|${id}`))?.value || null,
    keep: (id, m) => inTurn(async () => {
      if (JSON.stringify(m).length > most) return;
      const s = await known(); s.delete(id); s.set(id, await write(`m|${id}`, m)); await write('sizes', [...s]);
      let used = 0; for (const n of s.values()) used += n;
      const go = []; for (const [old, n] of s) { if (used <= room) break; if (old !== id) { go.push(old); used -= n; } }   // the ones kept longest ago go first
      await forget(go);
    }),
    /** all of it, and nothing more is kept through this one: a message still on its way when the person signs out is not written after */
    clear: () => { over = true; const go = queue.then(() => store.clear()); queue = go.catch(() => {}); return go; },
  };
}
