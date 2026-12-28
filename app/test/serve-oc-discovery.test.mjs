// serve.mjs finds OpenCode again: a server started after this one (say `opencode` typed in the Foldbase terminal, whose
// service.json lands in ~/.foldbase/opencode) becomes the one /oc uses, and a bundled fallback it replaces is stopped.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-oc-discovery-'));
process.env.HOME = process.env.USERPROFILE = home;
for (const k of Object.keys(process.env)) if (k.startsWith('EODB_') || k.startsWith('FOLDBASE_')) delete process.env[k];

const binDir = path.join(home, 'bin');
fs.mkdirSync(binDir, { recursive: true });
const bin = path.join(binDir, 'opencode');
fs.writeFileSync(bin, [
  '#!/usr/bin/env node',
  "const http = require('node:http');",
  'const a = process.argv.slice(2);',
  "const at = Number(a[a.indexOf('--port') + 1] || 0);",
  "const pw = process.env.OPENCODE_SERVER_PASSWORD || 'pw-bundled';",
  'const s = http.createServer((req, res) => {',
  "  const ok = req.headers.authorization === 'Basic ' + Buffer.from('opencode:' + pw).toString('base64');",
  "  if (!ok) return res.writeHead(401).end('{}');",
  "  if (req.url === '/api/info') return res.end(JSON.stringify({ version: '2.0.29', who: 'bundled' }));",
  "  if (req.url === '/api/who') return res.end(JSON.stringify({ who: 'bundled' }));",
  '  res.writeHead(404).end();',
  '});',
  "s.listen(at, '127.0.0.1');",
  "for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => s.close(() => process.exit(0)));",
].join('\n'), { mode: 0o755 });
process.env.EODB_OPENCODE_BIN = bin;
process.env.EODB_BRIDGE_TOKEN = 'the-key';
process.env.EODB_TERMINAL = '1';

const closers = [];
after(async () => { for (const c of closers) await c(); fs.rmSync(home, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function listen(s) {
  const socks = new Set();
  s.on('connection', (c) => { socks.add(c); c.on('close', () => socks.delete(c)); });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => { closers.push(() => new Promise((done) => { for (const c of socks) c.destroy(); s.close(done); })); r(s.address().port); }));
}

test('a server started later (in ~/.foldbase/opencode) takes over /oc from the bundled fallback', async () => {
  const { server } = await import('../serve.mjs');
  const port = await listen(server);
  const auth = { authorization: 'Bearer the-key' };
  const who = async () => { const r = await fetch(`http://127.0.0.1:${port}/oc/api/who`, { headers: auth }); return r.ok ? (await r.json()).who : null; };
  // the bundled copy comes up (started when serve.mjs began listening)
  let first = null;
  for (let i = 0; i < 80 && !first; i++) { first = await who().catch(() => null); if (!first) await sleep(150); }
  assert.equal(first, 'bundled', 'the bundled fallback answers first');

  // now a server the person started, with its service.json where a Foldbase terminal starts
  const FOUND = 'pw-in-terminal';
  const oc = http.createServer((req, res) => {
    const ok = req.headers.authorization === 'Basic ' + Buffer.from('opencode:' + FOUND).toString('base64');
    if (!ok) return res.writeHead(401).end('{}');
    if (req.url === '/api/info') return res.end(JSON.stringify({ version: '2.0.29', who: 'terminal' }));
    if (req.url === '/api/who') return res.end(JSON.stringify({ who: 'terminal' }));
    res.writeHead(404).end();
  });
  const ocPort = await listen(oc);
  const work = path.join(home, '.foldbase', 'opencode');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'service.json'), JSON.stringify({ url: `http://127.0.0.1:${ocPort}`, password: FOUND }));

  let got = null;
  for (let i = 0; i < 80 && got !== 'terminal'; i++) { await sleep(150); got = await who().catch(() => null); }
  assert.equal(got, 'terminal', 'the /oc proxy moved to the server started in the terminal folder');

  // and the status the terminal panel shows names it, without starting anything else
  const st = await (await fetch(`http://127.0.0.1:${port}/term/status`, { headers: auth })).json();
  assert.match(st.opencode?.url || '', new RegExp(`:${ocPort}$`));
});
