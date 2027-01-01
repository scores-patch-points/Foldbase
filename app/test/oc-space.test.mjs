// OpenCode on this computer, shared with the space (app/remote-chat.mjs opencodeGenerate / shareOpencode, and the page's switch):
// a device of the space asks over the log (infer.mjs), the OpenCode server on the other device runs the turn, and the answer is sealed back.
// Two real devices over a real relay; the OpenCode server is a stand-in, so this proves the path (ask, claim, sealed reply) and the page's switch.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask, serveOnce, pending, serving, recordAsks, deviceOf } from '../infer.mjs';
import { chosen, messagesFor, offers, ownOffers, opencodeText, opencodeGenerate, shareOpencode, sharingOpencode, OPENCODE } from '../remote-chat.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

/** a founder and joined devices, all over one relay */
async function world(n = 2) {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const rest = []; for (let i = 1; i < n; i++) rest.push(await open({ join: link }));
  return [A, ...rest];
}
const waitFor = async (f, ms = 15_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const reaches = async (...nodes) => assert.ok(await waitFor(async () => { for (const n of nodes) await n.syncOnce(); return nodes.every((n) => pending(n).length > 0); }), 'the request reached the node');
const quick = { waitMs: 3000, pollMs: 25 };
const shutdown = (s) => { s.closeAllConnections ? s.closeAllConnections() : null; return new Promise((r) => s.close(r)); };

/** a stand-in OpenCode server: cloud of the v2 API the driver uses (info, session, prompt, event stream) and what it was asked */
function ocServer() {
  let n = 0; const waiting = [], asked = [];
  const s = http.createServer((req, res) => {
    const u = new URL(req.url.replace('/oc/', '/'), 'http://x'); let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (o) => res.end(JSON.stringify(o));
      if (u.pathname === '/api/info') return send({ version: '2.5.1' });
      if (u.pathname === '/api/session' && req.method === 'POST') return send({ id: 'sess' + (++n) });
      const m = /^\/api\/session\/([^/]+)\/prompt$/.exec(u.pathname);
      if (m && req.method === 'POST') { let t = {}; try { t = JSON.parse(body || '{}'); } catch { /* empty */ } asked.push({ session: m[1], text: String(t.text || '') }); waiting.push(m[1]); return send({}); }
      if (u.pathname === '/api/event') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const sse = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        sse({ type: 'server.connected', data: {} });
        const iv = setInterval(() => { while (waiting.length) { const id = waiting.shift(); sse({ type: 'session.text.delta', data: { sessionID: id, delta: 'Hello from ' + id } }); sse({ type: 'session.idle', data: { sessionID: id } }); } }, 10);
        res.on('close', () => clearInterval(iv));
        return;
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r({ s, asked, cfg: () => ({ url: `http://127.0.0.1:${s.address().port}/oc`, username: 'opencode', password: '' }) })));
}

test('what OpenCode is told is the same conversation the space carried, as one text', () => {
  assert.equal(opencodeText({ prompt: 'say hello', system: 'be brief' }), 'System: be brief\n\nsay hello');
  assert.equal(opencodeText({ messages: messagesFor([{ role: 'user', text: 'hi' }, { role: 'sys', text: 'hello' }], 'why?') }), 'User: hi\n\nAssistant: hello\n\nUser: why?');
  assert.equal(opencodeText({ prompt: 'just this' }), 'just this');
});

test('a phone asks over the space and the OpenCode on this computer runs the turn; the answer comes back sealed', async () => {
  const [A, G] = await world(2);
  assert.ok(G.trustsDevice(A.devicePub), 'the maker\'s own device is trusted by the joined phone');
  const oc = await ocServer();
  try {
    const gen = opencodeGenerate({ cfg: oc.cfg() });
    assert.deepEqual(await gen.models(), [OPENCODE]);
    assert.equal((await serveOnce(A, { generate: gen })).advertised, true, 'the node says what it serves');
    assert.deepEqual(serving(A).map((n) => n.models), [[OPENCODE]]);
    await G.syncOnce();
    // the phone's chat picks it with nothing set up: it cannot answer here, and the model is offered by a device of the person's own
    assert.equal(chosen(offers(G), '', false, ownOffers(G)), OPENCODE);
    assert.equal(chosen(offers(G), '', true, ownOffers(G)), null, 'a device that can answer itself keeps its questions');

    const asking = ask(G, { prompt: 'say hello', system: 'be brief', model: OPENCODE, ...quick });
    await reaches(A);
    const pass = await serveOnce(A, { generate: gen });
    assert.equal(pass.served.length, 1);
    const got = await asking;
    assert.equal(got.text, 'Hello from sess1');
    assert.equal(got.node, deviceOf(A.writer), 'who answered is read from the signed writer');
    assert.equal(got.model, OPENCODE);
    assert.equal(oc.asked.length, 1);
    assert.equal(oc.asked[0].text, 'System: be brief\n\nsay hello');
    assert.equal(pending(A).length, 0, 'nothing is left waiting');
  } finally { await shutdown(oc.s); }
});

test('sharing says in words why it cannot, and stops when switched off', async () => {
  const [A] = await world(2);
  assert.match(await shareOpencode(A, true, { url: 'http://127.0.0.1:1/oc' }), /No OpenCode answered/);
  assert.equal(sharingOpencode(), false);
  const oc = await ocServer();
  try {
    assert.equal(await shareOpencode(A, true, oc.cfg()), '');
    assert.equal(sharingOpencode(), true);
    assert.equal(await shareOpencode(A, false), '');
    assert.equal(sharingOpencode(), false);
  } finally { await shutdown(oc.s); }
});

// ---- the page: the switch in Settings, its remembered state and its tick ----
const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const a = page.indexOf('/* ---- OpenCode on this computer, shared with the space'), b = page.indexOf('function farBar(){', a);
assert.ok(a >= 0 && b > a, 'the OpenCode share block is still in the page');
const BLOCK = page.slice(a, b);
function pageWorld({ far = true, saved = {} } = {}) {
  const kept = new Map(Object.entries(saved)), calls = [];
  const ctx = {
    localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
    esc: (s) => String(s == null ? '' : s), U: {}, ENGINE: { rootPub: 'r' }, render: () => { ctx.renders++; }, renders: 0,
    CM: null, window: null,
    EODB_FAR: { shareOpencode: async (space, on, cfg) => { calls.push({ on, cfg }); return ctx.says; }, sharingOpencode: () => !!ctx.isSharing, OPENCODE },
    says: '', isSharing: false,
  };
  ctx.window = ctx; if (!far) ctx.EODB_FAR = undefined;
  vm.createContext(ctx); vm.runInContext(BLOCK, ctx);
  return { ctx, kept, calls, run: (code) => vm.runInContext(code, ctx) };
}

test('the page switch is in Settings, Connections; without the far module it draws nothing', () => {
  assert.ok(page.includes('+ocShareHtml()'), 'the card is in the Connections list');
  assert.ok(page.includes('setInterval(ocShareTick,5000);ocShareTick();'), 'a page reload that was sharing starts again');
  const w = pageWorld(); const html = w.run('ocShareHtml()');
  assert.match(html, /OPENCODE ON THIS COMPUTER/);
  assert.match(html, /onchange="ocShareToggle\(this\.checked\)"/);
  assert.match(html, /Let my other devices chat with OpenCode here/);
  assert.equal(pageWorld({ far: false }).run('ocShareHtml()'), '');
});

test('the switch remembers that it is on, and forgets it when OpenCode cannot be reached', async () => {
  const w = pageWorld();
  const cfg = JSON.parse(JSON.stringify(w.run('ocShareCfg()')));
  assert.deepEqual(cfg, { url: '/oc', bridge: true, password: '', username: 'opencode', cwd: '' }, 'no connection named: this app\'s own /oc (dev gate does not apply)');
  // a saved login in Connections is what is shared, if a Foldbase started it
  let url = 'https://pocket.example/oc';
  w.ctx.CM = { activeChat: () => 'opencode', readConnection: () => ({ url, password: 'pw', username: 'opencode', cwd: '' }) };
  assert.deepEqual(JSON.parse(JSON.stringify(w.run('ocShareCfg()'))), { url, password: 'pw', username: 'opencode', cwd: '', bridge: true });
  url = 'http://127.0.0.1:49375';
  assert.equal(w.run('ocShareCfg()').url, '/oc', 'one started any other way is passed over');
  w.ctx.says = '';
  await w.run('ocShareToggle(true)');
  assert.equal(w.kept.get('eodb-share-opencode'), '1');
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].on, true);
  assert.equal(w.run('OC_SHARE_SAID'), '');
  w.ctx.says = 'No OpenCode answered at /oc. Start it (opencode serve) or connect it in Settings first.';
  await w.run('ocShareToggle(true)');
  assert.equal(w.kept.get('eodb-share-opencode'), '0', 'a failure is not remembered as on');
  assert.match(w.run('OC_SHARE_SAID'), /No OpenCode answered/);
  assert.match(w.run('ocShareHtml()'), /No OpenCode answered/, 'the card says why');
});

test('the tick starts sharing again only while the switch is on and nothing is being shared', async () => {
  const w = pageWorld({ saved: { 'eodb-share-opencode': '1' } });
  w.run('ocShareTick()');
  assert.equal(w.calls.length, 1);
  w.run('ocShareTick()');   // still starting: the next tick is not a second start
  assert.equal(w.calls.length, 2, 'the stub reports not sharing; the page asks again until it is');
  w.ctx.isSharing = true; w.run('ocShareTick()');
  assert.equal(w.calls.length, 2, 'already sharing: no ask');
  const off = pageWorld({ saved: { 'eodb-share-opencode': '0' } });
  off.run('ocShareTick()');
  assert.equal(off.calls.length, 0, 'switched off: nothing starts');
});
