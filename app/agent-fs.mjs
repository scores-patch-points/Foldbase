// agent-fs.mjs: the workspace the agent works in, as a browser has one. OPFS (origin-private file system) is a real folder the page
// can read and write, kept by the browser, on this device, with no permission prompt and no server. It needs a secure context: https,
// or localhost. Everything here is the four things agent.mjs asks for — list, read, write, remove — and nothing else.
//
// A folder called "workspace" under the origin's storage is the workspace. The same folder opened in another tab sees the same files,
// which is what makes a chat and an editor in this app look at one workspace rather than two.
import { inVault, folderKept } from './vault-page.mjs';
export const ROOT = 'workspace';

// folders under the same storage that hold the person's own things (native/store.mjs, bulk-places.mjs, pharos): never a workspace
const OURS = (name) => name === 'elinor' || name === 'foldbase-big' || name.startsWith('pharos-');

/** this browser's workspace, or a named one under it */
export async function opfsFs(root = ROOT) {
  if (OURS(String(root).trim().toLowerCase())) throw new Error(`${root} holds your own things, not a project: name another folder`);
  if (inVault()) return folderKept(inVault().ask, root);
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    throw new Error('this browser has no origin-private file system, so the agent has no workspace here. It needs https or localhost (not file:), and a browser with OPFS.');
  }
  const top = await navigator.storage.getDirectory();
  const base = await top.getDirectoryHandle(root, { create: true });

  /** the folder handle for a path, made when asked */
  const at = async (dir, create = false) => {
    let h = base;
    for (const part of String(dir).split('/').filter(Boolean)) h = await h.getDirectoryHandle(part, { create });
    return h;
  };
  const split = (p) => { const s = String(p).replace(/^\/+/, ''); const i = s.lastIndexOf('/'); return { dir: i < 0 ? '' : s.slice(0, i), name: i < 0 ? s : s.slice(i + 1) }; };

  return {
    root,
    async list(dir = '') {
      const h = await at(dir);
      const out = [];
      for await (const [name, handle] of h.entries()) {
        let size = 0;
        if (handle.kind === 'file') { try { size = (await handle.getFile()).size; } catch { /* a file being written */ } }
        out.push({ name, dir: handle.kind === 'directory', size });
      }
      return out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    },
    async read(path) {
      const { dir, name } = split(path);
      if (!name) throw new Error('that names a folder, not a file: ' + path);
      const h = await (await at(dir)).getFileHandle(name);
      return await (await h.getFile()).text();
    },
    async write(path, text) {
      const { dir, name } = split(path);
      if (!name) throw new Error('that names a folder, not a file: ' + path);
      const h = await (await at(dir, true)).getFileHandle(name, { create: true });
      const w = await h.createWritable();
      try { await w.write(String(text)); } finally { await w.close(); }
    },
    async remove(path) {
      const { dir, name } = split(path);
      if (!name) throw new Error('that names a folder, not a file: ' + path);
      await (await at(dir)).removeEntry(name);
    },
    /** how much of this browser's storage the workspace uses, for the panel */
    async usage() {
      try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch { return { used: 0, quota: 0 }; }
    },
  };
}
