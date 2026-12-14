// agent-key.mjs: the workspace key. One random 256-bit key per workspace root, and a rule for where it lives.
//
// Before any space exists there is no passphrase and no key but the device's own: the key is kept in this browser's storage,
// so the seal holds against anything that can read the files but not the profile — file-level snooping, backups, another app
// reading the browser's folders — and not against anyone holding the unlocked device. That limit is stated, not hidden.
//
// Once a space is open, the key is wrapped under the space's own key (AES-GCM, bound to workspace and space) and the raw copy
// deleted: from then on the workspace opens only with the space. A workspace wrapped under another space is refused by name
// rather than guessed at — open that space to read or adopt its files, or forget the key and start fresh.
//
// store is {get,set,del} over strings (localStorage in the page, a Map in a test); vaultKeyBytes is the space key or null.
import { sealBytes, openBytes } from '../ins-figure/agent-seal.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const b64 = (b) => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(String(s).trim()), (c) => c.charCodeAt(0));
const aes = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);
export const slot = (root) => 'eodb-agent-dek:' + String(root || 'workspace');
const fresh = () => crypto.getRandomValues(new Uint8Array(32));

async function claim(store, root, space, raw, vaultKeyBytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode('agent-dek|' + root + '|' + space) },
    await aes(vaultKeyBytes, 'encrypt'), raw));
  store.set(slot(root), JSON.stringify({ v: 1, space, iv: b64(iv), ct: b64(ct) }));
  return raw;
}

export async function openKey({ store, root, spaceId, vaultKeyBytes } = {}) {
  if (!store) throw new Error('the workspace key needs somewhere to be kept');
  const r = String(root || 'workspace'), space = String(spaceId || 'none');
  const saved = store.get(slot(r));
  if (saved) {
    let w = null;
    try { w = JSON.parse(saved); } catch { /* not wrapped: a raw device key */ }
    if (w && w.v === 1 && typeof w.ct === 'string') {
      if (!vaultKeyBytes) throw new Error('that workspace is sealed under a space: open the space to read it');
      if (w.space && w.space !== space) throw new Error('that workspace is sealed under the ' + w.space + ' space, not ' + space + ': open it there to read or adopt its files');
      try {
        return new Uint8Array(await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: unb64(w.iv), additionalData: te.encode('agent-dek|' + r + '|' + w.space) },
          await aes(vaultKeyBytes, 'decrypt'), unb64(w.ct)));
      } catch (e) { throw new Error('the space key does not open that workspace key'); }
    }
    let raw;
    try { raw = unb64(saved); } catch { throw new Error('the stored workspace key is damaged'); }
    if (raw.length !== 32) throw new Error('the stored workspace key is damaged');
    if (vaultKeyBytes) return await claim(store, r, space, raw, vaultKeyBytes);   // a raw device key is claimed by the space that opens next
    return raw;
  }
  const made = fresh();
  if (vaultKeyBytes) return await claim(store, r, space, made, vaultKeyBytes);
  store.set(slot(r), b64(made));
  return made;
}

/** re-key a workspace under a fresh key: every file re-sealed, the new key wrapped under the space. Runs when a password is
 *  added — nothing sealed before the password stays openable without it. Files never sealed are sealed in, and counted, rather
 *  than left behind. Everything is read before anything is written, so a failure strands nothing halfway.
 *  A workspace wrapped under another space is refused, not touched. */
export async function rekeyWorkspace({ fs, store, root, spaceId, vaultKeyBytes } = {}) {
  if (!fs || !store) throw new Error('re-keying needs the workspace and somewhere to keep its key');
  if (!vaultKeyBytes) throw new Error('re-keying needs the space key: it runs when a password is added');
  const r = String(root || 'workspace'), space = String(spaceId || 'none');
  let old = null;
  const saved = store.get(slot(r));
  if (saved) {
    let w = null;
    try { w = JSON.parse(saved); } catch { /* a raw device key */ }
    if (w && w.v === 1 && typeof w.ct === 'string') {
      if (w.space && w.space !== space) throw new Error('that workspace is sealed under the ' + w.space + ' space, not ' + space);
      try {
        old = new Uint8Array(await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: unb64(w.iv), additionalData: te.encode('agent-dek|' + r + '|' + w.space) },
          await aes(vaultKeyBytes, 'decrypt'), unb64(w.ct)));
      } catch (e) { throw new Error('the space key does not open that workspace key'); }
    } else {
      try { old = unb64(saved); } catch { throw new Error('the stored workspace key is damaged'); }
      if (old.length !== 32) throw new Error('the stored workspace key is damaged');
    }
  }
  const texts = [];
  const walk = async (dir) => {
    let items;
    try { items = await fs.list(dir); } catch (e) { if (!dir) return; throw e; }
    for (const e of items) {
      const at = dir ? dir + '/' + e.name : e.name;
      if (e.dir) { await walk(at); continue; }
      const rawText = String(await fs.read(at));
      if (!old) { texts.push({ at, text: rawText, legacy: true }); continue; }
      let u;
      try { u = unb64(rawText); } catch { texts.push({ at, text: rawText, legacy: true }); continue; }
      try { texts.push({ at, text: td.decode(await openBytes(u, old)) }); }
      catch (err) {
        if (String((err && err.message) || err).includes('not sealed')) texts.push({ at, text: rawText, legacy: true });
        else throw err;
      }
    }
  };
  await walk('');
  const made = fresh();
  const out = [];
  for (const f of texts) out.push({ at: f.at, sealed: b64(await sealBytes(f.text, made)), legacy: f.legacy });
  for (const f of out) await fs.write(f.at, f.sealed);
  await claim(store, r, space, made, vaultKeyBytes);
  return { files: out.length, sealedIn: out.filter((f) => f.legacy).length };
}

/** forget the key for a workspace: its sealed files become unreadable. The adopted copies in the space, if any, are untouched. */
export async function forgetKey({ store, root } = {}) {
  if (!store) throw new Error('the workspace key needs somewhere to be kept');
  store.del(slot(root));
}
