// A stand-in for Cloudflare's API that then runs the very Worker code that was uploaded, over a SQLite stand-in for D1. NOT Cloudflare: it shows the
// pieces fit each other, not that Cloudflare accepts them. Used by setup.test.mjs and the claim e2e runs.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sqlite = await import('node:sqlite').catch(() => null);
export const skip = sqlite ? false : 'node:sqlite is not in this Node';

function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a),
    run: async () => { db.prepare(sql).run(...args); return {}; },
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const s of list) await s.run(); }, raw: db };
}

/** a server on this computer only, on a free port */
export async function listen(handler) {
  const s = http.createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}`, port: s.address().port, close: () => new Promise((r) => { s.close(r); s.closeAllConnections(); }) };
}

const asRequest = async (req, base) => { const chunks = []; for await (const c of req) chunks.push(c); return new Request(base + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) }); };
const CLAIM = () => ({ url: 'https://dash.cloudflare.com/claim-preview?claimToken=abc', expiresAt: '2026-12-07T20:00:00Z' });

/** `failAt`: the end of a path that answers 500. `claim`: the claim each new account comes with. `close()` stops it and removes what it unpacked. */
export async function cloudflare({ failAt, claim = CLAIM } = {}) {
  const seen = { calls: [], metadata: null, db: null }, seed = crypto.randomBytes(32), dirs = [];
  let worker = null, env = null;
  const program = await listen(async (req, res) => { const r = await worker.fetch(await asRequest(req, 'http://worker.test'), env); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); });
  const service = await listen(async (req, res) => {
    const request = await asRequest(req, 'http://api.test'), p = new URL(request.url).pathname;
    const ok = (result) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, result })); };
    const no = (code, message) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, errors: [{ message }] })); };
    seen.calls.push(`${request.method} ${p}`);
    if (failAt && p.endsWith(failAt)) return no(500, 'stand-in failure');
    if (p === '/provisioning/previews/challenge') return ok({ challengeToken: 'ct', seed: seed.toString('base64url'), k: 3, g: 5 });
    if (p === '/provisioning/previews') {
      const b = await request.json(), got = Buffer.from(b.solution.checkpoints, 'base64');
      const hash = (x) => crypto.createHash('sha256').update(x).digest();
      let h = hash(seed); const want = [h]; for (let s = 0; s < 3; s++) { for (let i = 0; i < 5; i++) h = hash(h); want.push(h); }
      if (!got.equals(Buffer.concat(want)) || b.acceptTermsOfService !== 'yes') return no(400, 'bad puzzle');
      return ok({ account: { id: 'acc', apiToken: 'TEMP-TOKEN' }, claim: claim() });
    }
    if (request.headers.get('authorization') !== 'Bearer TEMP-TOKEN') return no(401, 'no token');
    if (p === '/accounts/acc/d1/database') return ok({ uuid: 'db-1' });
    const [script, part] = p.startsWith('/accounts/acc/workers/scripts/') ? p.slice('/accounts/acc/workers/scripts/'.length).split('/') : [];
    if (script && !part && request.method === 'PUT') {
      const form = await request.formData(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrk-')); dirs.push(dir);
      seen.metadata = JSON.parse(await form.get('metadata').text());
      for (const [name, file] of form) if (name !== 'metadata') { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), await file.text()); }
      worker = (await import(pathToFileURL(path.join(dir, seen.metadata.main_module)).href)).default;
      seen.db = d1(); env = { DB: seen.db, OPERATOR_TOKEN: seen.metadata.bindings.find((b) => b.name === 'OPERATOR_TOKEN').text };
      return ok({ id: script });
    }
    if (part === 'subdomain') return ok({ enabled: true });
    if (part === 'schedules') return ok({ schedules: [] });
    if (p === '/accounts/acc/workers/subdomain') return ok({ subdomain: 'someone' });
    return no(404, 'no route');
  });
  const close = async () => { await Promise.all([program.close(), service.close()]); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); };
  return { api: service.url, workerUrl: program.url, seen, options: { api: service.url, urlFor: () => program.url, waitMs: 10 }, close };
}
