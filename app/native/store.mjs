// store.mjs: where her files are kept on this device (OPFS, under elinor/). files: as they came; code: the same program files as a browser can run them; log: what she has been told, written as she writes it.
export const PORT = '11476';   // the dictionary's door has a number inside the browser; nothing listens on the device
export const enc = (p) => encodeURIComponent(p);
export const dec = (n) => decodeURIComponent(n);
export async function place(name, create = true) { const root = await navigator.storage.getDirectory(), top = await root.getDirectoryHandle('elinor', { create }); return name ? top.getDirectoryHandle(name, { create }) : top; }
/** what was installed, or null: written last, so a half-fetched copy is not taken for her */
/** whether her download was begun on this device (install.mjs notes it before the first piece): then it was asked for */
export async function begun() { try { await (await place(null, false)).getFileHandle('getting'); return true; } catch { return false; } }
export async function installed() { try { const top = await place(null, false); return JSON.parse(await (await (await top.getFileHandle('installed.json')).getFile()).text()); } catch { return null; } }
