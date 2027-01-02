// webdav-carrier.mjs: a folder on any WebDAV server (Nextcloud, ownCloud, a NAS, a hosted drive) as a place for sealed pieces: list / get / putNew / del, the
// carrier interface of net.mjs, from a page or a node. What is put there is already sealed by the caller; the server sees names, sizes and times.
//   route:  webdav:https://host/path/to/folder      the sign-in is NEVER in the route: each device keeps its own (engine.mjs setDavSignIn)
// A PAGE MAY ONLY REACH A SERVER THAT ALLOWS IT (CORS): it must answer OPTIONS and allow PROPFIND, MKCOL, PUT, GET, HEAD, DELETE with the Authorization and
// If-None-Match headers from the app's address. Many servers do not out of the box; a node (headless) needs no such thing.
const PREFIX = 'fb-';   // only files named so are ours; anything else in the folder is left alone
const enc = (name) => PREFIX + btoa(String.fromCharCode(...new TextEncoder().encode(name))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const dec = (file) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(file.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); } catch { return null; } };
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])$/;   // regex-ok: host names

export function webdavCarrier(folder, { auth = () => null, waitMs = 20_000 } = {}) {
  const root = new URL(folder.replace(/\/*$/, '/'));   // regex-ok: a closing slash
  if (root.username || root.password) throw new Error('a WebDAV address carries no sign-in: give it to this device separately');
  if (root.protocol !== 'https:' && !(root.protocol === 'http:' && LOOPBACK.test(root.hostname))) throw new Error('a WebDAV folder is reached over https (its password would otherwise be sent in clear)');
  const call = async (method, path = '', { headers = {}, body } = {}) => {
    const who = auth();
    if (who) headers.authorization = `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${who.user}:${who.password}`)))}`;
    return fetch(new URL(path, root), { method, headers, body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(waitMs + Math.ceil((body?.byteLength || 0) / 32)) });
  };
  const bad = (r, what) => Object.assign(new Error(r.status === 401 || r.status === 403 ? `WebDAV ${what}: the sign-in was refused` : r.status === 507 ? `WebDAV ${what}: full` : `WebDAV ${what} failed: ${r.status}`), { status: r.status });
  return {
    async list() {
      let r = await call('PROPFIND', '', { headers: { depth: '1', 'content-type': 'application/xml' }, body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>' });
      if (r.status === 404) return [];
      if (r.status !== 207) throw bad(r, 'list');
      const out = [];
      for (const m of (await r.text()).matchAll(/<(?:[\w-]+:)?href>\s*([^<]+?)\s*<\/(?:[\w-]+:)?href>/gi)) {   // regex-ok: XML
        const file = m[1].split('/').filter(Boolean).pop() || '';
        if (file.startsWith(PREFIX)) { const name = dec(file); if (name !== null) out.push(name); }
      }
      return out;
    },
    async get(name) { const r = await call('GET', enc(name)); if (r.status === 404) return null; if (!r.ok) throw bad(r, 'get'); return new Uint8Array(await r.arrayBuffer()); },
    async putNew(name, bytes) {
      // create-only: asked for in the header, and looked for first, since not every server honours the header
      const taken = async () => { const have = await this.get(name); if (!have) return false; if (have.length === bytes.length && have.every((x, i) => x === bytes[i])) return true; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); };
      if (await taken()) return;
      const put = () => call('PUT', enc(name), { headers: { 'if-none-match': '*', 'content-type': 'application/octet-stream' }, body: bytes });
      let r = await put();
      if (r.status === 404 || r.status === 409) { const made = await call('MKCOL', ''); if (made.ok || made.status === 405) r = await put(); }   // the folder is not there yet
      if (r.status === 412) { if (await taken()) return; }
      if (!r.ok) throw bad(r, 'put');
    },
    /** put it there whatever was there before. No If-None-Match: a page may not send that to every server (rclone's allows a fixed list of headers without it), and a large file's pieces need none */
    async put(name, bytes) { const r = await call('PUT', enc(name), { headers: { 'content-type': 'application/octet-stream' }, body: bytes }); if (!r.ok) throw bad(r, 'put'); },
    async del(name) { const r = await call('DELETE', enc(name)); if (!r.ok && r.status !== 404) throw bad(r, 'delete'); },
  };
}
