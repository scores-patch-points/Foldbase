// boot.js: what the extension's pages share, with no screen in it (mount.js has the screen): which space the extension holds, how it comes to hold the
// person's own, and whether a newer build of the extension exists.
//
// On its own the extension keeps a space of its own in this browser. Given a link from the app (Devices > add a device) it JOINS that space, so what the
// browser keeps (bookmarks, settings, what a site may do, pages sent between devices) is the same as the web app and the desktop app show, as it changes.
// The join is done once, here in `connect`, by the page the person is looking at; every later start of the background worker or a page just opens the
// space that was joined (`joined`), because a link cannot be opened into a store that already has entries.
import { openSpace, parseJoin } from './engine.mjs';
import * as B from './vendor/pharos/browser-store.mjs';

const local = (api) => api.storage?.local;
const cellsOf = async (api) => (await fetch(api.runtime.getURL('vendor/pharos/cells.json'))).json();
const backends = async (suffix, make) => [await make(`eodb-log${suffix}`), await make(`eodb-blobs${suffix}`)];

/** the space this extension holds: the joined one when there is one, else its own */
export async function openExtensionSpace(api = globalThis.chrome, { open = openSpace, make = (n) => B.autoBackend(n) } = {}) {
  const { joined } = (await local(api)?.get('joined')) || {};
  const [log, blobs] = await backends(joined ? `-${joined}` : '', make);
  return open({ name: joined || 'eodb', backend: log.backend, blobBackend: blobs.backend, cells: await cellsOf(api), join: undefined });
}

/** join the space a link opens, and keep that as the space from now on; throws if the link is not one or cannot be opened */
export async function connect(link, api = globalThis.chrome, { open = openSpace, make = (n) => B.autoBackend(n) } = {}) {
  const name = parseJoin(link).space || 'shared';
  const [log, blobs] = await backends(`-${name}`, make);
  const space = await open({ name, backend: log.backend, blobBackend: blobs.backend, cells: await cellsOf(api), join: link });
  const role = space.role;
  space.close();
  await local(api).set({ joined: name });
  return { name, role };
}

/** which space the extension holds now: the name of the joined one, or null when it is on its own */
export async function joinedSpace(api = globalThis.chrome) { return ((await local(api)?.get('joined')) || {}).joined || null; }

/**
 * Is there a newer build of this extension? The package says what it is (build.json: a stamp of every file in it) and where it came from; the app says
 * what it would build now (/extension.json). Chrome does not let an extension replace its own code, so the answer is a prompt to download again; what the
 * extension KEEPS (bookmarks and the rest, in the space) is already as current as the other devices.
 */
export async function newerBuild(api = globalThis.chrome, get = fetch) {
  const mine = await get(api.runtime.getURL('build.json')).then((r) => r.json()).catch(() => null);
  if (!mine || !mine.origin) return null;
  const theirs = await get(new URL('/extension.json', mine.origin)).then((r) => r.json()).catch(() => null);
  return theirs && theirs.stamp && theirs.stamp !== mine.stamp ? { stamp: theirs.stamp, download: new URL(api.runtime.getBrowserInfo ? '/extension-firefox.zip' : '/extension.zip', mine.origin).href } : null;
}
