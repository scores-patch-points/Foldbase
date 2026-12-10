// What this browser can do, found by looking at what it has. A Tor Browser, a private window and a hardened Firefox are not told apart by name: each simply lacks some things, and each missing
// thing says why and what to use instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../features.mjs';
import * as Drive from '../gdrive.mjs';
import * as GShare from '../gshare.mjs';
import { explain } from '../google-setup-help.mjs';

/** the global object of a browser that has everything. `navigator` throws if anything but the two features is read, so a check that sniffs the browser by name fails here. */
function browser(over = {}) {
  const nav = { credentials: {}, serviceWorker: {}, ...(over.navigator || {}) };
  const navigator = new Proxy(nav, { get(t, k) { if (!(k in t)) throw new Error(`read navigator.${String(k)}: the check must look at features, not ask what the browser is`); return t[k]; } });
  return { PublicKeyCredential: class {}, isSecureContext: true, location: { hostname: 'app.example.org' }, RTCPeerConnection() {}, WebAssembly: {}, ...over, navigator };
}
const say = (a) => `${a.why} ${a.instead}`;

test('a browser that has everything is offered everything, and nothing is listed as switched off', () => {
  const f = F.look(browser());
  for (const id of ['passkey', 'direct', 'video', 'wasm', 'google']) assert.equal(f[id].ok, true, id);
  assert.deepEqual(F.limits(f), []); assert.equal(f.google.warn, undefined);
});

test('passkeys: three different causes give three different reasons, and each says what to use instead', () => {
  const none = F.look(browser({ PublicKeyCredential: undefined })).passkey, noApi = F.look(browser({ navigator: { credentials: undefined } })).passkey;
  const insecure = F.look(browser({ isSecureContext: false })).passkey, address = F.look(browser({ location: { hostname: '127.0.0.1' } })).passkey;
  for (const p of [none, noApi, insecure, address]) { assert.equal(p.ok, false); assert.ok(p.why.endsWith('.') && p.instead.endsWith('.')); assert.match(say(p), /recovery key/i); }
  assert.match(none.why, /does not offer passkeys/); assert.deepEqual(none, noApi);
  assert.match(insecure.why, /secure page/); assert.match(address.why, /web name/);
  assert.equal(new Set([none.why, insecure.why, address.why]).size, 3, 'the reasons are not the same sentence');
  assert.equal(F.look(browser({ location: { hostname: 'localhost' } })).passkey.ok, true, 'localhost is a name');
  assert.deepEqual([none.cause, noApi.cause, insecure.cause, address.cause], ['browser', 'browser', 'address', 'address'], 'a browser without passkeys is the browser\'s doing; a page it will not give them to is the address\'s');
});

test('direct connections and videos kept on another device: each needs what it needs, and says so', () => {
  const noRtc = F.look(browser({ RTCPeerConnection: undefined })), noWorker = F.look(browser({ navigator: { serviceWorker: undefined } }));
  assert.equal(noRtc.direct.ok, false); assert.match(say(noRtc.direct), /relay/, 'devices still sync through the relay');
  assert.equal(noRtc.video.ok, false, 'a video from another device needs a direct connection');
  assert.equal(noWorker.direct.ok, true); assert.equal(noWorker.video.ok, false, 'and a background worker');
  assert.match(say(noWorker.video), /kept on this device still play/);
  assert.equal(F.look(browser({ WebAssembly: undefined })).wasm.ok, false); assert.match(F.look(browser({ WebAssembly: undefined })).wasm.why, /Standard under the shield/);
});

test('the check looks only at features: it never reads what the browser calls itself', () => {
  assert.doesNotThrow(() => F.look(browser()));   // browser() throws on any navigator property but credentials and serviceWorker
  assert.throws(() => browser().navigator.userAgent, /look at features/, 'the stand-in does catch a sniffing check');
  // the same missing features under two different names, and a browser that calls itself Tor but has everything: only what is missing decides
  const named = (userAgent, over) => browser({ ...over, navigator: { userAgent } }), missing = { PublicKeyCredential: undefined, RTCPeerConnection: undefined };
  const ids = (g) => F.limits(F.look(g)).map((x) => x.id);
  assert.deepEqual(ids(named('Mozilla/5.0 Firefox/128.0 Tor Browser', missing)), ['passkey', 'direct', 'video']);
  assert.deepEqual(ids(named('Mozilla/5.0 Chrome/130.0 Safari/537.36', missing)), ['passkey', 'direct', 'video'], 'a private window that lacks the same things gets the same answers');
  assert.deepEqual(ids(named('Mozilla/5.0 Firefox/128.0 Tor Browser', {})), [], 'a Tor Browser set to Standard has them back, and is offered them');
});

test('limits lists what is switched off, in the order a person meets it, with a title, a reason and what to do instead', () => {
  const l = F.limits(F.look(browser({ PublicKeyCredential: undefined, RTCPeerConnection: undefined, navigator: { serviceWorker: undefined }, WebAssembly: undefined })));
  assert.deepEqual(l.map((x) => x.id), ['passkey', 'direct', 'video', 'wasm']);
  for (const x of l) { assert.ok(x.title && x.why.length > 20, x.id); assert.equal(typeof x.instead, 'string'); }
  assert.deepEqual(F.limits(F.look(browser({ RTCPeerConnection: undefined }))).map((x) => x.id), ['direct', 'video']);
});

test('Google is never hidden by a feature check, but the page\'s own address is checked before someone spends five minutes on setup', () => {
  const at = (hostname) => F.look(browser({ location: { hostname } })).google;
  for (const h of ['app.example.org', 'localhost', 'dev.localhost']) assert.deepEqual(at(h), { ok: true }, h);
  assert.match(at('abcdefghijklmnop.onion').warn, /\.onion address/); assert.match(at('abcdefghijklmnop.onion').warn, /most likely/, 'that one is our inference, so it is worded as one');
  assert.match(at('127.0.0.1').warn, /127\.0\.0\.1/); assert.match(at('myserver').warn, /myserver/);
  for (const h of ['abcdefghijklmnop.onion', '127.0.0.1', 'myserver', '[::1]']) assert.equal(at(h).ok, true, `${h}: still offered, with the warning`);
});

test('when Google\'s own script cannot be fetched, the person is told what that usually means and what else they can do, not a bare error', async () => {
  const had = globalThis.document;
  globalThis.document = { createElement: () => ({}), head: { appendChild: (s) => queueMicrotask(() => s.onerror()) } };
  try {
    for (const mod of [Drive, GShare]) {
      const err = await mod.signIn('1-a.apps.googleusercontent.com').then(() => null, (e) => e);
      assert.equal(err && err.code, 'no_script', 'the loader names what failed');
      const x = explain({ stage: 'sign-in', error: err, origin: 'https://app.example.org' });
      assert.match(x.say, /hide your connection/); assert.match(x.say, /Tor Browser/); assert.match(x.say, /relay or on another device/);
      assert.equal(x.step, undefined, 'there is no setup step to redo');
    }
  } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had; }
});

// ---- "no lifeguard on duty": the thin strip shown while anything is switched off ----
test('the strip appears when anything is switched off, says it makes no promises, does not say the browser is Tor, and stays closed until what is missing changes', () => {
  assert.equal(F.lifeguard(F.look(browser())), null, 'a browser with everything is not told it is on its own');
  const off = F.lifeguard(F.look(browser({ RTCPeerConnection: undefined })));
  assert.equal(off.title, 'NLGD: no lifeguard on duty.'); assert.match(off.say, /no promises/); assert.ok(!/tor/i.test(off.title + off.say), 'it never claims to know the browser is Tor');
  assert.equal(off.key, 'direct,video');
  assert.equal(F.lifeguard(F.look(browser({ RTCPeerConnection: undefined })), 'direct,video'), null, 'closed once, closed');
  const more = F.lifeguard(F.look(browser({ RTCPeerConnection: undefined, PublicKeyCredential: undefined })), 'direct,video');
  assert.equal(more.key, 'passkey,direct,video', 'a new thing switched off brings it back');
});

test('the page shows one strip, closes it for good, and shows it again only when what is missing changes', async () => {
  const fs = await import('node:fs'), vm = await import('node:vm'), page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const cut = (from, to) => { const i = page.indexOf(from); assert.ok(i >= 0, from); return page.slice(i, page.indexOf(to, i)); };
  const src = cut('function nlgdBar(', '\nfunction nlgdSize') + '\n' + cut('function nlgdSize(', '\nfunction nlgdWhat') + '\n' + cut('function nlgdClose(', '\n');
  const heights = [];   // what the page tells its CSS: the strip's height, and 0 when there is none
  let bar = null, made = 0, g = browser(); const kept = new Map();
  const ctx = vm.createContext({
    esc: String, addEventListener() {}, window: { EODB_FEATURES: { lifeguard: (a, c) => F.lifeguard(F.look(g), c) } },
    localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
    document: { getElementById: (id) => (bar && id === 'nlgd' ? bar : null), documentElement: { style: { setProperty: (k, v) => heights.push([k, v]) } }, createElement: () => { made++; return { dataset: {}, offsetHeight: 35, setAttribute() {}, remove() { bar = null; } }; }, body: { firstChild: null, insertBefore: (el) => { bar = el; } } },
  });
  vm.runInContext(src, ctx);
  ctx.nlgdBar(); assert.equal(bar, null, 'nothing is switched off, so there is no strip');
  g = browser({ RTCPeerConnection: undefined }); ctx.nlgdBar(); assert.ok(bar && bar.id === 'nlgd' && bar.innerHTML.includes('NLGD: no lifeguard on duty.'));
  assert.match(bar.innerHTML, /What is off/); assert.match(bar.innerHTML, /aria-label="Close/);
  ctx.nlgdBar(); ctx.nlgdBar(); assert.equal(made, 1, 'one strip, however often the page is drawn');
  assert.deepEqual(heights.at(-1), ['--nlgd-h', '35px'], 'the CSS is told how tall the strip is, so full-height things leave room for it');
  ctx.nlgdClose(); assert.equal(bar, null); assert.equal(kept.get('eodb-nlgd'), 'direct,video'); assert.deepEqual(heights.at(-1), ['--nlgd-h', '0px'], 'and that it is gone');
  ctx.nlgdBar(); assert.equal(bar, null, 'closed stays closed');
  g = browser({ RTCPeerConnection: undefined, PublicKeyCredential: undefined }); ctx.nlgdBar(); assert.ok(bar, 'a new thing switched off brings it back');
  g = browser(); ctx.nlgdBar(); assert.equal(bar, null, 'and it goes when nothing is switched off');
});

test('an address that cannot do something is not a limited browser: no strip, and Settings still lists it, as the address\'s', () => {
  const at = (hostname, over = {}) => F.look(browser({ location: { hostname }, ...over }));
  // the desktop app is opened at 127.0.0.1, and a bare address cannot have a passkey; the browser is fine
  assert.equal(F.lifeguard(at('127.0.0.1')), null, 'no strip for an address');
  assert.deepEqual(F.limits(at('127.0.0.1')).map((x) => [x.id, x.cause]), [['passkey', 'address']], 'but it is listed, with its cause');
  assert.equal(F.lifeguard(at('192.168.1.20')), null, 'any bare address');
  // a plain http page: a real browser hides passkeys, the worker and more from it, and that is the page's doing, not a browser that is limited
  const plainHttp = at('192.168.1.20', { isSecureContext: false, PublicKeyCredential: undefined, navigator: { credentials: undefined, serviceWorker: undefined } });
  assert.equal(F.lifeguard(plainHttp), null);
  assert.deepEqual(F.limits(plainHttp).map((x) => [x.id, x.cause]), [['passkey', 'address'], ['video', 'address']]);
  assert.match(plainHttp.passkey.why, /secure page/, 'and the reason names the page, not the browser');
});

test('a browser that really lacks things still gets the strip, and the address does not change that', () => {
  for (const host of ['127.0.0.1', 'localhost', 'app.example.org']) {
    const tor = F.look(browser({ location: { hostname: host }, PublicKeyCredential: undefined, RTCPeerConnection: undefined }));
    assert.equal(F.lifeguard(tor).key, 'passkey,direct,video', host);
  }
  assert.equal(F.lifeguard(F.look(browser({ WebAssembly: undefined }))).key, 'wasm');
  // both at once: only the browser's own are in what the strip says it is closed on
  const both = F.look(browser({ location: { hostname: '127.0.0.1' }, RTCPeerConnection: undefined }));
  assert.deepEqual(F.limits(both).map((x) => [x.id, x.cause]), [['passkey', 'address'], ['direct', 'browser'], ['video', 'browser']]);
  assert.equal(F.lifeguard(both).key, 'direct,video');
  assert.equal(F.lifeguard(both, 'direct,video'), null, 'closing it holds while only an address problem is added');
});

test('Settings separates what the browser lacks from what the address lacks', async () => {
  const fs = await import('node:fs'), vm = await import('node:vm'), page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const a = page.indexOf('function vBrowser('); assert.ok(a >= 0); const src = page.slice(a, page.indexOf('\nfunction googleWarn', a));
  const card = (g) => { const ctx = vm.createContext({ esc: String, ic: () => '', window: { EODB_FEATURES: { limits: () => F.limits(F.look(g)) } } }); vm.runInContext(src, ctx); return ctx.vBrowser(); };
  const onlyAddress = card(browser({ location: { hostname: '127.0.0.1' } }));
  assert.match(onlyAddress, /THIS ADDRESS/); assert.ok(!/THIS BROWSER/.test(onlyAddress), 'an address problem is not called a browser problem'); assert.match(onlyAddress, /Nothing is wrong with the browser/); assert.match(onlyAddress, /localhost/);
  const onlyBrowser = card(browser({ RTCPeerConnection: undefined }));
  assert.match(onlyBrowser, /THIS BROWSER/); assert.ok(!/THIS ADDRESS/.test(onlyBrowser));
  const both = card(browser({ location: { hostname: '127.0.0.1' }, RTCPeerConnection: undefined }));
  assert.ok(both.indexOf('THIS BROWSER') >= 0 && both.indexOf('THIS ADDRESS') > both.indexOf('THIS BROWSER'));
  assert.equal(card(browser()), '', 'nothing off, nothing shown');
});
