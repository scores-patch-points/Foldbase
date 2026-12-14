// space-files.mjs: the space's files as a list, as the engine's files() door gives it. Browser-safe: no node: module, so the engine (which runs
// in the page and in the extension) can import it. The WebDAV server that serves these files to real programs is Node-only and lives in
// file-gateway.mjs, which the Node edge imports. Moved out of file-gateway.mjs unchanged.
import { deadSet } from './history.mjs';

/** the files this device may read now: latest live file+ entry per name. Dead (tombstoned) names are gone. */
export function listFiles(space) {
  const view = space.viewAll(), dead = deadSet(view), out = new Map();
  for (const e of view) {
    if (e.op !== 'file+' || !e.body || typeof e.body.hash !== 'string' || dead.has(e.id)) continue;
    out.set(String(e.body.name || e.body.hash), { name: String(e.body.name || e.body.hash), hash: e.body.hash, size: Number(e.body.size) || 0, type: e.body.type || 'application/octet-stream', id: e.id, at: e.at || e.ts || null });
  }
  return [...out.values()];
}
