// A stand-in for Filen's servers, shaped from @filen/sdk 0.4.2. NOT the real service: it keeps what it is sent and checks the headers the real one asks for.
import { createHash } from 'node:crypto';
const sha512 = (b) => createHash('sha512').update(b).digest('hex');

export function filen({ email = 'me@x.org', salt = 'salt', code = null } = {}) {
  const dirs = new Map(), files = new Map(), chunks = new Map(), seen = [], state = { apiKey: 'API-1', signedOut: false };
  let proof = null, keys = null;
  const ok = (data) => new Response(JSON.stringify({ status: true, data })), no = (c) => new Response(JSON.stringify({ status: false, code: c, message: c }));
  async function fetcher(url, init = {}) {
    const u = new URL(url), p = u.pathname;
    if (u.hostname === 'egest.filen.io') { const c = chunks.get(p.split('/').slice(3).join('/')); return c ? new Response(c) : new Response('', { status: 404 }); }
    const headers = init.headers || {}, bytes = init.body && typeof init.body !== 'string' ? new Uint8Array(init.body) : null;
    seen.push({ url, body: init.body });
    const data = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (typeof init.body === 'string' && headers.Checksum !== sha512(init.body)) return no('bad_checksum');
    if (p === '/v3/auth/info') return ok({ authVersion: 2, salt, email });
    if (p === '/v3/login') {
      proof ||= data.password;                                   // the first sign-in sets what the right password looks like
      if (data.email !== email || data.password !== proof) return no('email_or_password_wrong');
      if (code && data.twoFactorCode !== code) return no(data.twoFactorCode === 'XXXXXX' ? 'enter_2fa' : 'wrong_2fa');
      return ok({ apiKey: state.apiKey });
    }
    if (state.signedOut || headers.Authorization !== `Bearer ${state.apiKey}`) return no('api_key_not_found');
    if (p === '/v3/user/masterKeys') { keys ||= data.masterKeys; return ok({ keys }); }
    if (p === '/v3/user/baseFolder') return ok({ uuid: 'base' });
    if (p === '/v3/dir/content') return ok({ folders: [...dirs.values()].filter((d) => d.parent === data.uuid), uploads: data.foldersOnly ? [] : [...files.values()].filter((f) => f.parent === data.uuid) });
    if (p === '/v3/dir/create') { dirs.set(data.uuid, { uuid: data.uuid, name: data.name, parent: data.parent }); return ok({ uuid: data.uuid }); }
    if (p === '/v3/upload') {
      const q = Object.fromEntries(u.searchParams);
      if (headers.Checksum !== sha512(JSON.stringify(q)) || q.hash !== sha512(bytes)) return no('bad_checksum');
      chunks.set(`${q.uuid}/${q.index}`, bytes.slice()); state.parent = q.parent;
      return ok({ bucket: 'b', region: 'r' });
    }
    if (p === '/v3/upload/done') { files.set(data.uuid, { uuid: data.uuid, parent: state.parent, metadata: data.metadata, nameHashed: data.nameHashed, bucket: 'b', region: 'r', chunks: data.chunks }); return ok({ chunks: data.chunks }); }
    if (p === '/v3/upload/empty') { files.set(data.uuid, { uuid: data.uuid, parent: data.parent, metadata: data.metadata, nameHashed: data.nameHashed, bucket: 'b', region: 'r', chunks: 0 }); return ok({ chunks: 0 }); }
    if (p === '/v3/file/exists') { const f = [...files.values()].reverse().find((x) => x.parent === data.parent && x.nameHashed === data.nameHashed); return ok(f ? { exists: true, uuid: f.uuid } : { exists: false }); }
    if (p === '/v3/file') { const f = files.get(data.uuid); return f ? ok({ ...f, trash: false }) : no('file_not_found'); }
    if (p === '/v3/file/delete/permanent') { files.delete(data.uuid); return ok({}); }
    return no(`no_such_endpoint ${p}`);
  }
  return { fetcher, files, chunks, seen, state };
}
