// The "bridge on this computer" card in the page, with the page's own code run against a real bridge server (the shared HTTP layer) and the app's real mailbox client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import net from 'node:net';
import { serveCarrier } from '../carrier-http.mjs';
import { mailboxCarrier, parseMailboxRoute } from '../net.mjs';
import { isLoopbackRoute } from '../route-policy.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = page.indexOf('function copyRow('), to = page.indexOf('function vRoutes(', from);
assert.ok(from > 0 && to > from, 'the page has the bridge card');
const source = page.slice(from, to);
const ORIGIN = 'https://app.example.org', closers = [];
test.after(async () => { for (const c of closers) await c(); });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const memory = () => { const m = new Map(); return { m, list: async () => [...m.keys()], get: async (n) => m.get(n) ?? null, put: async (n, b) => { m.set(n, b); return 'created'; } }; };
const bridge = async (carrier = memory(), token = 'tok-1') => { const b = await serveCarrier({ carrier, token, cors: [ORIGIN] }); closers.push(() => b.close()); return b; };
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

function pageWith({ routes = [], addLocalRoute, confirmYes = true } = {}) {
  const els = { broute: { value: '' }, bmsg: { textContent: '' } }, calls = { added: [], removed: [], rendered: 0, refreshed: 0 };
  const ctx = vm.createContext({
    esc, ic: () => '', location: { origin: ORIGIN }, document: { getElementById: (id) => els[id] || null },
    window: { EODB_LOOPBACK: isLoopbackRoute }, EODB_MAILBOX: { mailboxCarrier, parseMailboxRoute }, DEFAULT_ROUTES: ['relay:https://default.example'],
    ENGINE: { routeList: () => routes, addLocalRoute: addLocalRoute || (async (...a) => { calls.added.push(a); }), removeLocalRoute: async (u) => { calls.removed.push(u); } },
    refreshLog: () => { calls.refreshed++; }, fold: () => ({}), render: () => { calls.rendered++; }, confirm: () => confirmYes, D: null,
  });
  vm.runInContext(source, ctx);
  return { ctx, els, calls, say: () => els.bmsg.textContent, type: (v) => { els.broute.value = v; } };
}

test('the card says what a bridge is, gives both commands with this page\'s own address, and lists only this device\'s own routes, each with a way to remove it', () => {
  const none = pageWith().ctx.vBridge();
  assert.match(none, /BRIDGE ON THIS COMPUTER/); assert.match(none, /never put in a link or shown to anyone else/);
  assert.ok(none.includes(`mailbox-bridge.mjs --dest &lt;hash&gt; --spawn --cors ${ORIGIN}`), 'the Reticulum command names this page\'s address'); assert.ok(none.includes(`rclone-bridge.mjs --remote &lt;remote&gt;:&lt;folder&gt; --cors ${ORIGIN}`));
  assert.ok(!none.includes('Remove'), 'nothing to remove when there is no bridge');
  const routes = [{ uri: 'relay:https://r.example', ok: true }, { uri: 'mailbox:http://127.0.0.1:8854#secret-tok-9', ok: true, local: true }, { uri: 'relay:https://r2.example', ok: true }, { uri: 'mailbox:http://127.0.0.1:9#secret-tok-9', ok: false, error: 'no answer', local: true }];
  const h = pageWith({ routes }).ctx.vBridge();
  assert.equal((h.match(/Bridge on this computer/g) || []).length, 2, 'two of this device\'s own');   // regex-ok: counting a heading
  assert.ok(h.includes('bridgeRemove(1)') && h.includes('bridgeRemove(3)') && !h.includes('bridgeRemove(0)') && !h.includes('bridgeRemove(2)'), 'remove is by the route\'s place in the list, and only for the local ones');
  assert.match(h, /Working\. Only this device uses it/); assert.match(h, /Not working: no answer/);
  assert.ok(!h.includes('secret-tok-9') && !h.includes('127.0.0.1:9#'), 'the route, with its token, is not printed in the card');
});

test('pasting what a bridge printed: checked against the bridge itself, then added for this device only, with the default places as the first routes', async () => {
  const b = await bridge(), p = pageWith(); p.type(b.route);
  await p.ctx.bridgeConnect();
  assert.deepEqual(p.calls.added, [[b.route, ['relay:https://default.example']]]); assert.equal(p.els.broute.value, '', 'the box is cleared'); assert.ok(p.calls.rendered === 1 && p.calls.refreshed === 1);
});

test('every way it can go wrong says what to do, and adds nothing', async () => {
  const b = await bridge(), wrongToken = b.route.replace(/#.*/, '#not-the-token'), gone = `mailbox:http://127.0.0.1:${await freePort()}#t`;
  const broken = await bridge({ list: async () => { throw new Error('the link is down'); }, get: async () => null, put: async () => 'created' });
  const cases = [
    [wrongToken, /refused the token.*after the #/], [gone, new RegExp(`Could not reach the bridge.*--cors ${ORIGIN.replaceAll('.', '\\.')}`)],
    [broken.route, /cannot reach what it keeps things in/], ['mailbox:http://example.org#t', /not a bridge on this computer/], ['relay:http://127.0.0.1:8853', /not a bridge on this computer/], ['', /not a bridge on this computer/], ['nonsense', /not a bridge on this computer/],
  ];
  for (const [route, want] of cases) { const p = pageWith(); p.type(route); await p.ctx.bridgeConnect(); assert.match(p.say(), want, route); assert.equal(p.calls.added.length, 0, `${route}: nothing added`); assert.equal(p.calls.rendered, 0); }
  const refused = pageWith({ addLocalRoute: async () => { throw new Error('only for this computer'); } }); refused.type(b.route); await refused.ctx.bridgeConnect();
  assert.match(refused.say(), /answers, but it was not added: only for this computer/);
});

test('removing asks first, and removes only a route that is this device\'s own', async () => {
  const routes = [{ uri: 'relay:https://r.example', ok: true }, { uri: 'mailbox:http://127.0.0.1:8854#t', ok: true, local: true }];
  const no = pageWith({ routes, confirmYes: false }); await no.ctx.bridgeRemove(1); assert.deepEqual(no.calls.removed, [], 'declined');
  const shared = pageWith({ routes }); await shared.ctx.bridgeRemove(0); assert.deepEqual(shared.calls.removed, [], 'a shared route is not removed by this card');
  await shared.ctx.bridgeRemove(7); assert.deepEqual(shared.calls.removed, []);
  await shared.ctx.bridgeRemove(1); assert.deepEqual(shared.calls.removed, ['mailbox:http://127.0.0.1:8854#t']); assert.equal(shared.calls.rendered, 1);
});

test('the page keeps a device-only route out of its shared list, and the card is on the Backup page for guests too', () => {
  const list = page.slice(page.indexOf('function vRoutes('), page.indexOf('/* a masked box for one secret', page.indexOf('function vRoutes(')));
  assert.ok(list.includes("r.uri.startsWith('webrtc:')||r.local"), 'vRoutes skips it'); assert.ok(page.includes('backup:keepingCard()+(typeof storageCard===\'function\'?storageCard():\'\')+(typeof othersCard===\'function\'?othersCard():\'\')+(typeof outliveCard===\'function\'?outliveCard():\'\')+P.routes+bigCard()+vBridge()+vRadio()+vSharing()+P.byfile'), 'and the card sits in Copies and files, not inside the founder-only list');
});

test('a bridge that is still connecting over the mesh is added, not rejected: it is there and the token is right, and the card says it can take half a minute', async () => {
  const connecting = await bridge({ list: async () => { throw Object.assign(new Error('still dialing'), { httpStatus: 503, say: 'connecting over Reticulum: try again in a moment' }); }, get: async () => null, put: async () => 'created' });
  const p = pageWith(); p.type(connecting.route); await p.ctx.bridgeConnect();
  assert.deepEqual(p.calls.added.map((a) => a[0]), [connecting.route], 'added'); assert.match(p.say(), /Added\. The bridge is still connecting.*half a minute/); assert.equal(p.calls.rendered, 1);
  const wrong = pageWith(); wrong.type(connecting.route.replace(/#.*/, '#nope')); await wrong.ctx.bridgeConnect();
  assert.equal(wrong.calls.added.length, 0, 'a wrong token is still refused: only "connecting" is let through'); assert.match(wrong.say(), /refused the token/);
});
