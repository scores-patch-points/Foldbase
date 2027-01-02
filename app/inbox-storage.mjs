// inbox-storage.mjs: extra room for an inbox in storage the person already has. Runs inside their Worker, so a browser's cross-site rules do not matter
// and the same code can say whether a password or key still works. Only sealed bytes are written there: the storage service cannot read them.
// Each kind is three calls (put, get, del) on names under one folder, "foldbase". Large files go in a folder of their own (`folder`, bulk-places.mjs), so that listing the first never lists them.
const te = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? te.encode(data) : data));
const hmac = async (key, text) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), te.encode(text)));

function origin(text) {
  let u; try { u = new URL(String(text || '').trim()); } catch { throw new Error('That is not a web address.'); }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Use an https address.');
  if (u.username || u.password || u.search || u.hash) throw new Error('The address must be a plain web address.');
  return u.href.replace(/\/+$/, '');   // regex-ok: url
}
const need = (v, what) => { const s = String(v || '').trim(); if (!s) throw new Error(`Enter the ${what}.`); return s; };
const refused = (what, status) => Object.assign(new Error(status === 401 || status === 403 ? `${what}: the password or key was refused.` : status === 507 ? `${what}: it is full.` : status === 404 ? `${what}: not found there.` : `${what} failed (${status}).`), { status });

/* ---- AWS signature v4, for S3-compatible storage ---- */
export async function signV4({ method, url, headers = {}, body = '', accessKey, secretKey, region, service, date = new Date() }) {
  const u = new URL(url), stamp = date.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = stamp.slice(0, 8);   // regex-ok: date format
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: u.host, 'x-amz-date': stamp };
  const names = Object.keys(all).sort(), signed = names.join(';');
  const canonical = [method, u.pathname, [...u.searchParams].sort().map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&'), ...names.map((n) => `${n}:${all[n]}`), '', signed, all['x-amz-content-sha256'] || await sha256(body)].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  let key = te.encode(`AWS4${secretKey}`);
  for (const part of [day, region, service, 'aws4_request']) key = await hmac(key, part);
  const signature = hex(await hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, await sha256(canonical)].join('\n')));
  const out = { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}` };
  delete out.host;
  return out;
}

const KINDS = {
  // Koofr, Nextcloud and others: an address, a user name and a service password
  webdav: {
    clean: (c) => ({ url: origin(c.url), user: need(c.user, 'user name'), password: need(c.password, 'service password') }),
    open(c, fetcher) {
      const auth = { Authorization: `Basic ${btoa(String.fromCharCode(...te.encode(`${c.user}:${c.password}`)))}` }, at = (n) => `${c.url}/foldbase/${n}`;
      return {
        async put(name, bytes) {
          let r = await fetcher(at(name), { method: 'PUT', headers: auth, body: bytes });
          if (r.status === 404 || r.status === 409) { await fetcher(`${c.url}/foldbase`, { method: 'MKCOL', headers: auth }); r = await fetcher(at(name), { method: 'PUT', headers: auth, body: bytes }); }
          if (!r.ok) throw refused('Saving', r.status);
        },
        async get(name) { const r = await fetcher(at(name), { headers: auth }); if (!r.ok) throw refused('Reading', r.status); return new Uint8Array(await r.arrayBuffer()); },
        async del(name) { const r = await fetcher(at(name), { method: 'DELETE', headers: auth }); if (!r.ok && r.status !== 404) throw refused('Deleting', r.status); },
      };
    },
  },
  // Backblaze B2 and other S3-compatible storage: an endpoint, a bucket and a key pair
  s3: {
    clean: (c) => ({ endpoint: origin(c.endpoint), bucket: need(c.bucket, 'bucket name'), region: String(c.region || '').trim() || new URL(origin(c.endpoint)).hostname.split('.')[1] || 'auto', accessKey: need(c.accessKey, 'key ID'), secretKey: need(c.secretKey, 'secret key') }),
    open(c, fetcher, urls, folder = 'foldbase') {
      const call = async (method, name, body) => {
        const url = `${c.endpoint}/${encodeURIComponent(c.bucket)}/${folder}/${name}`;
        const headers = await signV4({ method, url, headers: { 'x-amz-content-sha256': await sha256(body || '') }, accessKey: c.accessKey, secretKey: c.secretKey, region: c.region, service: 's3' });
        return fetcher(url, { method, headers, body });
      };
      return {
        async put(name, bytes) { const r = await call('PUT', name, bytes); if (!r.ok) throw refused('Saving', r.status); },
        async get(name) { const r = await call('GET', name); if (!r.ok) throw refused('Reading', r.status); return new Uint8Array(await r.arrayBuffer()); },
        async del(name) { const r = await call('DELETE', name); if (!r.ok && r.status !== 404) throw refused('Deleting', r.status); },
        async list(under = '') {
          const names = [], at = `<Key>${folder}/`;
          for (let next = ''; ;) {
            const q = [['list-type', '2'], ['prefix', `${folder}/${under}`], ...(next ? [['continuation-token', next]] : [])].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
            const url = `${c.endpoint}/${encodeURIComponent(c.bucket)}?${q}`;
            const headers = await signV4({ method: 'GET', url, headers: { 'x-amz-content-sha256': await sha256('') }, accessKey: c.accessKey, secretKey: c.secretKey, region: c.region, service: 's3' });
            const r = await fetcher(url, { method: 'GET', headers }); if (!r.ok) throw refused('Listing', r.status);
            const xml = await r.text();
            names.push(...xml.split(at).slice(1).map((x) => x.slice(0, x.indexOf('</Key>'))));
            const more = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);   // regex-ok: S3's XML answer
            if (!more) return names;
            next = more[1];
          }
        },
      };
    },
  },
  // Azure Blob Storage: the link of one container with its own signature (a SAS link), which the person makes and can end at Azure
  azure: {
    clean(c) {
      let u; try { u = new URL(String(c.link || '').trim()); } catch { throw new Error('That is not a web address.'); }
      if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Use an https address.');
      if (!u.searchParams.get('sig') || u.pathname.replaceAll('/', '') === '') throw new Error('Paste the whole SAS link of the container.');
      const may = u.searchParams.get('sp') || ''; if (may && !['r', 'w', 'd', 'l'].every((x) => may.includes(x))) throw new Error('The link must allow read, write, delete and list.');
      return { link: u.href };
    },
    open(c, fetcher, urls, folder = 'foldbase') {
      const root = new URL(c.link), headers = { 'x-ms-version': '2021-08-06' };
      const at = (name, more = {}) => { const u = new URL(root); if (name) u.pathname = `${u.pathname.replace(/\/+$/, '')}/${folder}/${name}`; for (const [k, v] of Object.entries(more)) u.searchParams.set(k, v); return u.href; };   // regex-ok: a closing slash
      return {
        async put(name, bytes) { const r = await fetcher(at(name), { method: 'PUT', headers: { ...headers, 'x-ms-blob-type': 'BlockBlob', 'content-type': 'application/octet-stream' }, body: bytes }); if (!r.ok) throw refused('Saving', r.status); },
        async get(name) { const r = await fetcher(at(name), { headers }); if (!r.ok) throw refused('Reading', r.status); return new Uint8Array(await r.arrayBuffer()); },
        async del(name) { const r = await fetcher(at(name), { method: 'DELETE', headers }); if (!r.ok && r.status !== 404) throw refused('Deleting', r.status); },
        async list(under = '') {
          const names = [], open = `<Name>${folder}/`;
          for (let marker = ''; ;) {
            const r = await fetcher(at('', { restype: 'container', comp: 'list', prefix: `${folder}/${under}`, ...(marker ? { marker } : {}) }), { headers }); if (!r.ok) throw refused('Listing', r.status);
            const xml = await r.text(); names.push(...xml.split(open).slice(1).map((x) => x.slice(0, x.indexOf('</Name>'))));
            marker = /<NextMarker>([^<]+)<\/NextMarker>/.exec(xml)?.[1] || ''; if (!marker) return names;   // regex-ok: Azure's XML answer
          }
        },
      };
    },
  },
  // Dropbox, through an app the person makes themselves (App folder access): a long-lived refresh token, no app secret
  dropbox: {
    clean: (c) => ({ appKey: need(c.appKey, 'app key'), refreshToken: need(c.refreshToken, 'Dropbox permission') }),
    open(c, fetcher, { token: tokenUrl = 'https://api.dropboxapi.com/oauth2/token', api = 'https://api.dropboxapi.com/2', content = 'https://content.dropboxapi.com/2' } = {}, folder = 'foldbase') {
      let access = null;
      const bearer = async () => {
        if (!access) {
          const r = await fetcher(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.appKey }).toString() });
          if (!r.ok) throw refused('Signing in to Dropbox', r.status === 400 ? 401 : r.status);
          access = (await r.json()).access_token;
        }
        return `Bearer ${access}`;
      };
      // Dropbox's permission lasts about four hours, and a large file takes days: when it is refused it is asked for again, once
      const said = async (url, init) => { const go = async () => fetcher(url, { ...init, headers: { ...init.headers, Authorization: await bearer() } }); const r = await go(); if (r.status !== 401) return r; access = null; return go(); };
      const path = (n) => `/${folder}/${n}`;
      return {
        async put(name, bytes) { const r = await said(`${content}/files/upload`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path: path(name), mode: 'overwrite', mute: true }) }, body: bytes }); if (!r.ok) throw refused('Saving', r.status === 409 && (await r.text().catch(() => '')).includes('insufficient_space') ? 507 : r.status); },
        async get(name) { const r = await said(`${content}/files/download`, { method: 'POST', headers: { 'Dropbox-API-Arg': JSON.stringify({ path: path(name) }) } }); if (!r.ok) throw refused('Reading', r.status === 409 ? 404 : r.status); return new Uint8Array(await r.arrayBuffer()); },
        async del(name) { const r = await said(`${api}/files/delete_v2`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: path(name) }) }); if (!r.ok && r.status !== 409) throw refused('Deleting', r.status); },
        async list(under = '') {
          const names = [];
          for (let at = `${api}/files/list_folder`, ask = { path: `/${folder}${under ? `/${under.replace(/\/$/, '')}` : ''}` }; ;) {   // regex-ok: a closing slash
            const r = await said(at, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask) });
            if (r.status === 409) return names;   // no such folder yet: nothing is kept there
            if (!r.ok) throw refused('Listing', r.status);
            const j = await r.json(); names.push(...(j.entries || []).filter((x) => x['.tag'] === 'file').map((x) => under + x.name));
            if (!j.has_more) return names;
            at = `${api}/files/list_folder/continue`; ask = { cursor: j.cursor };
          }
        },
      };
    },
  },
};

/** the settings as they will be kept, or an error a person can act on. Dropbox's one-time code is traded for a lasting permission here. */
export async function prepare(config, fetcher = (...a) => fetch(...a), { token = 'https://api.dropboxapi.com/oauth2/token' } = {}) {
  const kind = KINDS[config?.kind];
  if (!kind) throw new Error('That kind of storage is not supported.');
  const c = { ...config };
  if (config.kind === 'dropbox' && c.code) {
    const r = await fetcher(token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: need(c.code, 'code from Dropbox'), client_id: need(c.appKey, 'app key'), code_verifier: need(c.verifier, 'sign-in check') }).toString() });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.refresh_token) throw new Error('Dropbox did not accept that code. Start the connection again.');
    c.refreshToken = d.refresh_token;
  }
  return { kind: config.kind, ...kind.clean(c) };
}
export const openStorage = (config, fetcher = (...a) => fetch(...a), urls, folder) => KINDS[config.kind].open(config, fetcher, urls, folder);

/** does it still work? write a small file, read it back, delete it */
export async function checkStorage(store) {
  const name = `check-${hex(crypto.getRandomValues(new Uint8Array(8)))}`, bytes = crypto.getRandomValues(new Uint8Array(32));
  await store.put(name, bytes);
  const back = await store.get(name);
  await store.del(name);
  if (hex(back) !== hex(bytes)) throw new Error('What came back is not what was saved.');
}

/** for the browser: where to send the person to approve their own Dropbox app, and the secret half that proves it was them */
export async function dropboxStart(appKey) {
  const verifier = b64u(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64u(await crypto.subtle.digest('SHA-256', te.encode(verifier)));
  return { verifier, url: `https://www.dropbox.com/oauth2/authorize?${new URLSearchParams({ client_id: String(appKey).trim(), response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline' })}` };
}
