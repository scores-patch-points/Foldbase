// extra storage for an inbox, against stand-ins for WebDAV, S3 and Dropbox (shaped from their documentation, NOT the real services)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { signV4, prepare, openStorage, checkStorage, dropboxStart } from '../inbox-storage.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import * as F from '../forms.mjs';

const closers = [];
test.after(async () => { for (const c of closers) await c(); });
const listen = async (handler) => {
  const s = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); handler(req, res, Buffer.concat(chunks)); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); }));
  return `http://127.0.0.1:${s.address().port}`;
};
const answer = (res, code, body = '') => { res.writeHead(code); res.end(body); };

async function stores() {
  const files = new Map(), state = { password: 'app-pass', broken: false };
  let folder = false;
  const dav = await listen((req, res, body) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`me@x.org:${state.password}`).toString('base64')}`) return answer(res, 401);
    if (req.method === 'MKCOL') { folder = true; return answer(res, 201); }
    if (req.method === 'PUT') { if (!folder) return answer(res, 409); files.set(req.url, body); return answer(res, 201); }
    if (!files.has(req.url)) return answer(res, 404);
    if (req.method === 'DELETE') { files.delete(req.url); return answer(res, 204); }
    return answer(res, 200, files.get(req.url));
  });
  const s3 = await listen((req, res, body) => {
    if (!/^AWS4-HMAC-SHA256 Credential=KEYID\/\d{8}\/us-west-004\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(req.headers.authorization || '')) return answer(res, 403);
    if (req.method === 'PUT') { files.set(req.url, body); return answer(res, 200); }
    if (req.method === 'DELETE') { files.delete(req.url); return answer(res, 204); }
    return files.has(req.url) ? answer(res, 200, files.get(req.url)) : answer(res, 404);
  });
  const dbx = await listen((req, res, body) => {
    if (req.url === '/oauth2/token') {
      const f = new URLSearchParams(body.toString());
      if (f.get('grant_type') === 'authorization_code') return f.get('code') === 'good-code' && f.get('code_verifier') ? answer(res, 200, JSON.stringify({ refresh_token: 'REFRESH' })) : answer(res, 400, '{}');
      return f.get('refresh_token') === 'REFRESH' && !state.broken ? answer(res, 200, JSON.stringify({ access_token: 'ACCESS' })) : answer(res, 400, '{}');
    }
    if (req.headers.authorization !== 'Bearer ACCESS') return answer(res, 401);
    const { path } = JSON.parse(req.headers['dropbox-api-arg'] || body.toString());
    if (req.url === '/files/upload') { files.set(path, body); return answer(res, 200, '{}'); }
    if (req.url === '/files/delete_v2') { files.delete(path); return answer(res, 200, '{}'); }
    return files.has(path) ? answer(res, 200, files.get(path)) : answer(res, 409);
  });
  return { files, state, dav, s3, dbx, urls: { token: `${dbx}/oauth2/token`, api: dbx, content: dbx } };
}

test('the S3 signature matches AWS’s published "get-vanilla" example', async () => {
  const h = await signV4({ method: 'GET', url: 'https://example.amazonaws.com/', accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service', date: new Date('2015-08-30T12:36:00Z') });
  assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
});

test('each kind saves, gives back and deletes, and says when the password stops working', async () => {
  const s = await stores();
  const configs = [
    { kind: 'webdav', url: `${s.dav}/dav/Koofr`, user: 'me@x.org', password: 'app-pass' },
    { kind: 's3', endpoint: s.s3, region: 'us-west-004', bucket: 'my-bucket', accessKey: 'KEYID', secretKey: 'SECRET' },
    { kind: 'dropbox', appKey: 'app', code: 'good-code', verifier: 'v' },
  ];
  for (const c of configs) await checkStorage(openStorage(await prepare(c, fetch, s.urls), fetch, s.urls));
  assert.equal(s.files.size, 0, 'the check leaves nothing behind');
  s.state.password = 'changed';
  await assert.rejects(checkStorage(openStorage(await prepare(configs[0]), fetch)), /refused/);
  await assert.rejects(prepare({ kind: 'dropbox', appKey: 'app', code: 'bad', verifier: 'v' }, fetch, s.urls), /did not accept/);
  await assert.rejects(prepare({ kind: 'webdav', url: 'http://example.com', user: 'a', password: 'b' }), /https/);
  const d = await dropboxStart('app'); assert.match(d.url, /code_challenge_method=S256&token_access_type=offline/); assert.ok(!d.url.includes(d.verifier));
});


