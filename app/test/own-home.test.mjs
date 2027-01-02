// A page opened on a phone through the computer it was added from (own-home.mjs), with no "My devices, as one" set up: real engines, a real relay for the Foldbase, the real pipe for the line, a stand-in for the site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { serve } from '../pipe/server.mjs';
import { ownHome } from '../own-home.mjs';
import { homeEnd, homeThrough } from '../home-line.mjs';

Object.assign(globalThis, { window: globalThis, location: { protocol: 'https:', hostname: 'app.example', host: 'app.example', origin: 'https://app.example', href: 'https://app.example/' } });
const SN = await import('../sealed-net.mjs');
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), closers = [];
test.after(async () => { for (const c of closers.reverse()) await c(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), enc = (s) => new TextEncoder().encode(s), skip = typeof WebSocket === 'function' ? false : 'no WebSocket in this Node';
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); closers.push(() => s.close()); return s; };
const sync = async (...all) => { for (let i = 0; i < 4; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
class Page extends WebSocket { constructor(u) { super(u, { headers: { Origin: 'https://app.example' } }); } }

/** a computer that made the Foldbase, and a phone it added by a one-device code */
async function pair() {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close()); const R = [`relay:${relay.url}`];
  const mac = await open(); await mac.share({ routes: R }); mac.append('ws+', { id: 'w1', name: 'db' }); await mac.settle(); await mac.syncOnce();
  const phone = await open({ join: await mac.deviceLink({ routes: R, name: 'My phone' }) }); await sync(phone, mac);
  mac.setAbout({ computer: 'My Mac', kind: 'computer', system: 'macOS' }); phone.setAbout({ computer: 'My phone', kind: 'phone', system: 'Android' }); await sync(mac, phone, mac, phone);
  return { mac, phone, R };
}
function asks(Hop, words) { return new Promise((resolve) => { const h = new Hop('wss://home.invalid/a-site.example:443'); h.onopen = () => h.send(enc(words)); h.onmessage = (e) => { resolve(Buffer.from(e.data).toString()); h.close(); }; h.onerror = () => resolve('no line'); setTimeout(() => resolve('no answer'), 9000).unref(); }); }

test('a phone added by a code opens a site through the computer; a guest\u2019s device does not, and another person in the Foldbase ends it', { skip, timeout: 60000 }, async () => {
  const { mac, phone, R } = await pair(), onPhone = ownHome(phone), onMac = ownHome(mac);
  assert.ok(onPhone && onMac, JSON.stringify([phone.ownDevices(), phone.onOwnList(), phone.audience()]));
  assert.equal(onPhone.home, mac.devicePub, 'the phone finds the computer'); assert.equal(onMac.home, '', 'the computer is not sent through a phone');
  assert.equal(onPhone.acct, onMac.acct); assert.ok(onMac.own.includes(phone.devicePub) && onPhone.own.includes(mac.devicePub));
  const P = await serve({ homes: true, origins: ['https://app.example'] }); closers.push(P.close); const at = `ws://127.0.0.1:${P.port}/`;
  const site = net.createServer((c) => { c.on('error', () => {}); c.on('data', (d) => c.write('site says ' + d)); }); await new Promise((r) => site.listen(0, '127.0.0.1', r)); closers.push(() => site.close());
  const dialed = [], dial = (where, { data, end }) => new Promise((res) => { dialed.push(where); const s = net.connect(site.address().port, '127.0.0.1'); s.on('connect', () => res({ send: (u) => s.write(u), close: () => s.destroy() })); s.on('data', (d) => data(new Uint8Array(d))); s.on('close', end); s.on('error', () => res(null)); });
  const E = homeEnd({ relay: at, acct: onMac.acct, me: onMac.me, sign: (t) => mac.signStatement(t), own: () => ownHome(mac)?.own || [], dial, WS: WebSocket, waiting: 2, againMs: 100 }); closers.push(() => E.stop()); await wait(400);
  const line = (who, o) => homeThrough({ relay: at, acct: onPhone.acct, home: mac.devicePub, me: who.devicePub, own: () => o, sign: (t) => who.signStatement(t), WS: Page, ms: 6000 });
  assert.equal(await asks(line(phone, onPhone.own), 'hello'), 'site says hello'); assert.deepEqual(dialed, ['a-site.example:443']);
  const stranger = await open(); assert.notEqual(await asks(line(stranger, [stranger.devicePub, mac.devicePub]), 'let me in'), 'site says let me in'); assert.equal(dialed.length, 1, 'a device that is not the person\u2019s opens nothing');
  // somebody else is let in: neither end takes anything here for the person's own any more
  const friend = await open({ join: await mac.share({ routes: R }) }); await sync(friend, mac, phone);
  assert.ok(mac.ownDevices().others.length, 'the friend is another person'); assert.equal(ownHome(mac), null); assert.equal(ownHome(friend), null);
  assert.notEqual(await asks(line(phone, onPhone.own), 'again'), 'site says again'); assert.equal(dialed.length, 1);
});

test('a computer found by itself carries only what the person sent through it', () => {
  const me = 'a'.repeat(64), home = 'b'.repeat(64), w = (ask) => ({ EODB_PIPE_WIDE: 'wss://matrix.foldbase.org/pipe/', EODB_HOME: { acct: 'c'.repeat(64), home, me, own: [me, home], sign() {}, ask } });
  assert.equal(SN.homeWay(w(true)), false); assert.equal(SN.homeWay(w(true), true), true); assert.equal(SN.homeWay(w(false)), true);
});
