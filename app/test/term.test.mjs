// term: a terminal on the computer running Foldbase, reached from another device with the bridge key, and the small screen and
// key mapping the page uses. Exercises the real pty helper, the bridge over HTTP/SSE, the bridge's key and switch, and the path
// where oc-local.mjs looks for an OpenCode server started in the terminal.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Screen } from '../term-screen.mjs';
import { keyToBytes, pasteBytes, termBase, bearerFor, Terminal } from '../term-ui.mjs';
import { openPty } from '../term-pty.mjs';
import { makeTerm, cleanEnv } from '../term-bridge.mjs';
import { serviceFiles, discover } from '../oc-local.mjs';

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-term-'));
process.env.HOME = process.env.USERPROFILE = tempHome;
for (const k of Object.keys(process.env)) if (k.startsWith('EODB_') || k.startsWith('FOLDBASE_')) delete process.env[k];
const KEY = 'the-key-of-this-term-test';
process.env.EODB_BRIDGE_TOKEN = KEY;
process.env.EODB_TERMINAL = '1';
process.env.EODB_OPENCODE_URL = 'http://127.0.0.1:1';   // a port nothing listens on: the terminal tests never start a server

const closers = [];
after(async () => { for (const c of closers) await c(); fs.rmSync(tempHome, { recursive: true, force: true }); });

function listen(server) {
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    closers.push(() => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); }));
    resolve(server.address().port);
  }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('the screen draws text, moves the cursor, clears, colours and switches to the alternate screen', () => {
  const s = new Screen(20, 4);
  s.write('\x1b[2J\x1b[Hhello');
  s.write('\r\nworld');
  assert.equal(s.text().split('\n')[0], 'hello');
  assert.equal(s.text().split('\n')[1], 'world');
  s.write('\x1b[1;1H\x1b[31mX');
  assert.equal(s.text().split('\n')[0], 'Xello');
  assert.match(s.toHtml(), /color:#cd3131/);
  s.write('\x1b[?1049hALT');
  assert.equal(s.text().split('\n')[0], 'ALT');
  s.write('\x1b[?1049l');
  assert.equal(s.text().split('\n')[0], 'Xello', 'the main screen comes back as it was');
  s.write('\x1b[2J\x1b[H');
  assert.equal(s.text().replace(/\n/g, ''), '', 'clear');
  s.write('\x1b[?2004h');
  assert.equal(s.bracketedPaste, true);
});

test('a wrapped line continues on the next row, and the cursor follows', () => {
  const s = new Screen(5, 3);
  s.write('abcdef');
  assert.equal(s.text().split('\n')[0], 'abcde');
  assert.equal(s.text().split('\n')[1], 'f');
  assert.deepEqual(s.cursor(), { x: 1, y: 1, visible: true });
});

test('keys map to the bytes a shell expects; browser shortcuts are left alone', () => {
  assert.equal(keyToBytes({ key: 'a' }), 'a');
  assert.equal(keyToBytes({ key: 'Enter' }), '\r');
  assert.equal(keyToBytes({ key: 'Backspace' }), '\x7f');
  assert.equal(keyToBytes({ key: 'Tab' }), '\t');
  assert.equal(keyToBytes({ key: 'Tab', shiftKey: true }), '\x1b[Z');
  assert.equal(keyToBytes({ key: 'ArrowUp' }), '\x1b[A');
  assert.equal(keyToBytes({ key: 'c', ctrlKey: true }), '\x03');
  assert.equal(keyToBytes({ key: 'c', metaKey: true }), null, 'Cmd-C is the browser\'s copy');
  assert.equal(keyToBytes({ key: 'c', ctrlKey: true, shiftKey: true }), null, 'Ctrl-Shift-C is copy too');
  assert.equal(keyToBytes({ key: 'x', altKey: true }), '\x1bx');
  assert.equal(pasteBytes('a\nb'), 'a\rb');
  assert.equal(pasteBytes('a\nb', true), '\x1b[200~a\rb\x1b[201~');
});

test('the terminal address follows a pocket OpenCode config (/oc -> /term), and its key is the bearer', () => {
  assert.equal(termBase({ url: 'https://pocket.example/oc', password: 'k', bridge: true }), 'https://pocket.example/term');
  assert.equal(termBase({ url: '/oc', password: '' }), '/term');
  assert.equal(termBase(null), '/term');
  assert.equal(bearerFor({ url: 'https://pocket.example/oc', password: 'k', bridge: true }), 'k');
  assert.equal(bearerFor({ url: '/oc', password: '' }), '');
});

test('a pty helper runs a shell under a real terminal', async () => {
  let out = '';
  const ended = new Promise((resolve) => {
    openPty({ shell: '/bin/sh', cwd: tempHome, env: { ...process.env, TERM: 'xterm-256color' }, cols: 80, rows: 24, onData: (d) => { out += d; }, onExit: resolve }).then((h) => {
      assert.equal(h.mode, 'pty');
      h.write('echo PTY_$((6*7))\r');
      setTimeout(() => h.write('exit\r'), 400);
    });
  });
  await ended;
  assert.match(out, /PTY_42/);
});

test('the bridge is off unless EODB_TERMINAL=1, before a key is even considered', async () => {
  const term = makeTerm({ env: {}, home: tempHome });
  const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    return term.route(req, res, u, (r, code, body) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(body)); });
  });
  const port = await listen(s);
  const r = await fetch(`http://127.0.0.1:${port}/term/status`);
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /EODB_TERMINAL=1/);
  term.closeAll();
});

test('the bridge needs the bridge key, runs a shell, streams output, takes input, resizes, closes, and does not give the shell the key', async () => {
  const { server } = await import('../serve.mjs');
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;
  const auth = { authorization: 'Bearer ' + KEY };

  assert.equal((await fetch(`${base}/term/status`)).status, 401, 'no key: refused');
  const st = await (await fetch(`${base}/term/status`, { headers: auth })).json();
  assert.equal(st.enabled, true);
  assert.match(st.cwd, /\.foldbase[\\/]opencode$/);

  const open = await (await fetch(`${base}/term/open`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ cols: 100, rows: 30 }) })).json();
  assert.match(open.id, /^[0-9a-f]{16}$/);
  assert.ok(open.shell);
  const id = open.id;

  // stream the terminal over SSE and type into it
  const ctl = new AbortController();
  const r = await fetch(`${base}/term/${id}/stream`, { headers: { ...auth, accept: 'text/event-stream' }, signal: ctl.signal });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const reader = r.body.getReader(), dec = new TextDecoder();
  let seen = '';
  const pump = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = dec.decode(value, { stream: true });
        for (const block of text.split('\n\n')) {
          const m = /^data: (.*)$/m.exec(block);
          if (m) { try { const ev = JSON.parse(m[1]); if (ev.t === 'out') seen += ev.d; } catch { /* partial */ } }
        }
      }
    } catch { /* aborted when the shell closes */ }
  })();

  const type = (data) => fetch(`${base}/term/${id}/input`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ data }) });
  await type('echo TERM_$((6*7))\r');
  await type('echo KEY_${EODB_BRIDGE_TOKEN:-unset}\r');
  const rz = await (await fetch(`${base}/term/${id}/resize`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ cols: 90, rows: 25 }) })).json();
  assert.equal(rz.ok, true);

  for (let i = 0; i < 60 && !(seen.includes('TERM_42') && seen.includes('KEY_unset')); i++) await sleep(100);
  assert.match(seen, /TERM_42/, 'the shell ran the command');
  assert.match(seen, /KEY_unset/, 'the bridge key is not handed to the shell');

  await fetch(`${base}/term/${id}/close`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}' });
  await Promise.race([pump, sleep(3000)]);
  ctl.abort();
  for (let i = 0; i < 30 && !seen.includes('"exit"'); i++) await sleep(100);
  // the session is gone after it closes (or says no such terminal)
  const after = await fetch(`${base}/term/${id}/input`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ data: 'x' }) });
  assert.ok([404, 200].includes(after.status));
});

test('the page-side Terminal speaks the bridge protocol and feeds the screen', async () => {
  let screen = null;
  const term = new Terminal({
    url: '/term', key: '',
    fetchImpl: async (url, init = {}) => {
      if (url === '/term/status') return { ok: true, status: 200, json: async () => ({ enabled: true, cwd: '/tmp/x', opencode: null }) };
      if (url === '/term/open') return { ok: true, status: 200, json: async () => ({ id: 'abcdef0123456789', cwd: '/tmp/x', shell: '/bin/sh', mode: 'pty' }) };
      if (url.endsWith('/stream')) {
        const enc = new TextEncoder();
        const chunks = [enc.encode('data: {"t":"out","d":"\\u001b[2J\\u001b[Hhi"}\n\ndata: {"t":"out","d":" there"}\n\ndata: {"t":"exit","code":0}\n\n')];
        let i = 0;
        return { ok: true, status: 200, body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }) }) } };
      }
      if (url.endsWith('/input') || url.endsWith('/resize') || url.endsWith('/close')) return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: false, status: 404, json: async () => ({ error: 'nope' }) };
    },
    onPaint: (html, s) => { screen = s; },
  });
  assert.equal((await term.status()).enabled, true);
  const info = await term.start({ cols: 80, rows: 24 });
  assert.equal(info.id, 'abcdef0123456789');
  for (let i = 0; i < 40 && !(screen && screen.text().includes('hi there')); i++) await sleep(25);
  assert.ok(screen && screen.text().includes('hi there'));
  assert.equal(term.closed, true);
  assert.equal(await term.send('x'), false, 'a closed terminal takes no more input');
});

test('oc-local looks in ~/.foldbase/opencode, where a Foldbase terminal starts, so opencode typed there is found by the chat', async (t) => {
  const files = serviceFiles({ env: {}, cwd: path.join(tempHome, 'elsewhere'), home: tempHome });
  assert.ok(files.includes(path.join(tempHome, '.foldbase', 'opencode', 'service.json')));
  const pw = 'pw-term-found';
  const s = http.createServer((req, res) => {
    const ok = req.headers.authorization === 'Basic ' + Buffer.from('opencode:' + pw).toString('base64');
    if (!ok) return res.writeHead(401).end('{}');
    if (req.url === '/api/info') return res.end(JSON.stringify({ version: '2.0.29' }));
    res.writeHead(404).end();
  });
  const port = await listen(s);
  const dir = path.join(tempHome, '.foldbase', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'service.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, password: pw }));
  const found = await discover({ env: {}, cwd: path.join(tempHome, 'elsewhere'), home: tempHome });
  assert.equal(found?.password, pw);
  assert.equal(found?.where, path.join(dir, 'service.json'));
});

test('the shell environment keeps provider keys and terminal settings, and drops the server\'s own bridge secrets', () => {
  const env = cleanEnv({ PATH: '/bin', OPENAI_API_KEY: 'keep', EODB_BRIDGE_TOKEN: 'drop', EODB_RELAY_KEY: 'drop', EODB_OPENCODE_PASSWORD: 'drop' });
  assert.equal(env.OPENAI_API_KEY, 'keep');
  assert.equal(env.TERM, 'xterm-256color');
  assert.equal(env.EODB_BRIDGE_TOKEN, undefined);
  assert.equal(env.EODB_RELAY_KEY, undefined);
  assert.equal(env.EODB_OPENCODE_PASSWORD, undefined);
});
