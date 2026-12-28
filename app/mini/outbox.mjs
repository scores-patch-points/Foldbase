// mini/outbox.mjs: answers that could not be sent for lack of a connection, kept on the visitor's device and sent later. What is kept is already sealed.
import { deliverToGoogle } from '../forms-google.mjs';
const SLOT = 'foldbase-outbox';
const read = (store) => { try { const v = JSON.parse(store.getItem(SLOT) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

/** send, or keep -> 'sent' or 'queued'. A refusal that is not the network's (too long, unsafe) is thrown. */
export async function sendOrKeep(google, sealed, { store = globalThis.localStorage, fetcher = (...a) => fetch(...a) } = {}) {
  try { await deliverToGoogle(google, sealed, fetcher); return 'sent'; }
  catch (e) {
    if (!(e instanceof TypeError)) throw e;   // fetch fails with a TypeError when there is no network
    // if this device cannot keep it either, say so rather than lose it
    store.setItem(SLOT, JSON.stringify([...read(store), { action: google.action, entry: google.entry, sealed: Array.from(sealed) }]));
    return 'queued';
  }
}

let flushing = null;
/** send what is waiting -> how many are still waiting */
export function flush({ store = globalThis.localStorage, fetcher = (...a) => fetch(...a) } = {}) {
  return (flushing ||= (async () => {
    let item;
    while ((item = read(store)[0])) {
      try { await deliverToGoogle(item, Uint8Array.from(item.sealed), fetcher); }
      catch (e) { if (e instanceof TypeError) break; }   // still offline; anything else can never be sent, so it goes
      store.setItem(SLOT, JSON.stringify(read(store).slice(1)));
    }
    return read(store).length;
  })().finally(() => { flushing = null; }));
}
