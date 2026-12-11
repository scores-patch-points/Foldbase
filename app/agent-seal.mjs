// agent-seal.mjs: the workspace sealed at rest. It wraps the four-function workspace the agent is handed
// (list, read, write, remove) so that what lands in storage is AES-GCM ciphertext, never the text.
// One random 12-byte IV per write; what is stored is base64(version 0x01 | iv | ciphertext), plain text to hold.
//
// A file that is not in this format is refused rather than read: plaintext left by an older copy is never silently picked up,
// and a name alone never says what is inside. File and folder names stay visible — like a locked cabinet with labelled drawers,
// the substance is what is sealed, and that limit is stated here rather than hidden.
//
// The workspace is text (what the agent reads and writes); binary in is encoded, text out is decoded, round-trip exact for UTF-8.
const te = new TextEncoder(), td = new TextDecoder();

const b64 = (b) => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(String(s).trim()), (c) => c.charCodeAt(0));
const aes = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);

export async function sealBytes(bytes, keyRaw) {
  const u = bytes instanceof Uint8Array ? bytes : te.encode(String(bytes));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(keyRaw, 'encrypt'), u));
  const out = new Uint8Array(1 + 12 + ct.length);
  out[0] = 1; out.set(iv, 1); out.set(ct, 13);
  return out;
}

export async function openBytes(sealed, keyRaw) {
  const u = sealed instanceof Uint8Array ? sealed : new Uint8Array(sealed);
  if (u.length < 14 || u[0] !== 1) throw new Error('that file is not sealed: it was not written encrypted, so it is refused rather than read');
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(1, 13) }, await aes(keyRaw, 'decrypt'), u.slice(13)));
  } catch (e) { throw new Error('the workspace key does not open that file: wrong key, or it was changed'); }
}

/** seal a workspace: contents encrypted, names visible, removals and listings unchanged */
export function sealed(fs, keyRaw) {
  if (!(keyRaw instanceof Uint8Array) || keyRaw.length !== 32) throw new Error('sealing needs a 256-bit workspace key');
  return {
    sealed: true,
    async list(dir) { return fs.list(dir); },
    async read(path) {
      let u;
      try { u = unb64(await fs.read(path)); } catch (e) { throw new Error('that file is not sealed: it was not written encrypted, so it is refused rather than read'); }
      return td.decode(await openBytes(u, keyRaw));
    },
    async write(path, text) {
      await fs.write(path, b64(await sealBytes(text, keyRaw)));
      return 'sealed ' + String(path);
    },
    async remove(path) { return fs.remove(path); },
  };
}
