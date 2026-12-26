// The screens for adding a device beside this one, in the page: against stand-ins for the engine, the camera and the page's own helpers. What is attacked: that a browser that cannot connect straight
// is told so before anything is made; that a wrong reply says what is wrong and leaves the code usable; that a code read by the camera is taken once and the camera let go; that closing the sheet
// stops the pairing; that the new device's paste box takes our code and nothing else; and that the words are plain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as NetUI from '../network-ui.mjs';
import { COPY, JARGON, besideHtml, joinHtml, besideShowHtml } from '../network-ui.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const slice = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `markers: ${a}`); return page.slice(i, j); };
const glue = slice('/* adding a device beside this one (beside.mjs', 'async function netMakeLink()');
const paste = slice('function besideGo(text', 'function pasteLink()');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: reading our own rendered markup
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function el(extra = {}) { return { innerHTML: '', textContent: '', hidden: false, src: '', value: '', focus() { this.focused = true; }, ...extra }; }
function app({ direct = { ok: true }, scan = true, startFails = null, wait = null, replyFails = null, cameraFails = null, name = '', usable = (t) => t.startsWith('FBQ1.') } = {}) {
  const calls = [], alerts = [], els = {}, sheets = []; let closed = 0, cameraOnText = null, cameraStopped = 0, doneOk, doneNo, networkOpened = 0, shown = [];
  const get = (id) => (els[id] ||= el());
  const handle = { code: 'FBQ1.CODE', cancel: () => calls.push(['cancel']), reply: async (t) => { calls.push(['reply', t]); if (replyFails) throw new Error(replyFails); }, done: new Promise((ok, no) => { doneOk = ok; doneNo = no; }) };
  const ctx = vm.createContext({
    DEFAULT_ROUTES: [], askFor: async () => name,
    codeReady: async () => { if (wait) await wait; },
    ENGINE: { besideStart: async () => { calls.push(['start']); if (startFails) throw new Error(startFails); return handle; } },
    EODB_NETUI: NetUI, EODB_SCAN: { canScan: () => scan, startScan: async (video, onText) => { calls.push(['camera']); if (cameraFails) throw Object.assign(new Error('no'), { name: cameraFails }); cameraOnText = onText; return { stop: () => { cameraStopped++; } }; } },
    esc, ic: () => '', canCapture: () => true /* the page's word (index.html): a browser, not the Android app */, feat: () => ({ direct }), qrUrl: async (t, o) => `qr:${t}:${o.errorCorrectionLevel}`, NETC: { x: 1 }, usePasted: (t) => { calls.push(['usePasted', t]); return usable(t); },
    openNetwork: () => { networkOpened++; }, closeM: () => { closed++; }, openSheet: (h) => { sheets.push(h); }, alert: (m) => alerts.push(m), bootScreen: (h) => shown.push(h),
    document: { getElementById: (id) => get(id) }, navigator: { clipboard: { writeText: async (t) => { calls.push(['copy', t]); } } }, setTimeout, window: {}, Promise,
  });
  ctx.window = ctx; vm.runInContext(glue, ctx);
  return { ctx, calls, alerts, els, get, sheets, shown, closed: () => closed, handle, cameraText: (t) => cameraOnText(t), cameraStopped: () => cameraStopped, done: (ok, err) => (ok ? doneOk() : doneNo(err)), networkOpened: () => networkOpened };
}

test('a browser that cannot connect straight is told why before anything is made', async () => {
  const a = app({ direct: { ok: false, why: 'This browser makes no direct connections.', instead: 'Your devices still sync through the relay.' } });
  await a.ctx.besideOpen(); assert.deepEqual(a.calls, [], 'nothing started'); assert.deepEqual(a.alerts, ['This browser makes no direct connections. Your devices still sync through the relay.']); assert.equal(a.sheets.length, 0);
});

test('opening: the code is drawn as a picture, closing the sheet any way stops it, and connecting says so and goes back to the network window', async () => {
  const a = app(); await a.ctx.besideOpen();
  assert.deepEqual(a.calls, [['start']]); assert.equal(a.sheets.length, 2, 'a note while the code is made, then the sheet'); assert.equal(text(a.sheets[0]), COPY.beside.making);
  assert.equal(a.get('besideqr').src, 'qr:FBQ1.CODE:M'); assert.equal(typeof a.ctx.window.KEEP_CLOSE ?? vm.runInContext('window.KEEP_CLOSE', a.ctx), 'function');
  a.done(true); await sleep(30); assert.equal(text(a.get('besidesays').innerHTML), COPY.beside.connected);
  await sleep(1900); assert.equal(a.networkOpened(), 1, 'back to the network window, where the new device is listed');
  const b = app(); await b.ctx.besideOpen(); b.ctx.besideClose(); assert.deepEqual(b.calls, [['start'], ['cancel']]); assert.equal(b.closed(), 1);
  const d = app(); await d.ctx.besideOpen(); d.done(false, new Error('webrtc: connection failed')); await sleep(30);
  assert.equal(text(d.get('besidesays').innerHTML), `${COPY.beside.failed}: webrtc: connection failed. ${COPY.beside.stuck}`, 'a failed connection says what happened and what to try'); assert.equal(d.networkOpened(), 0);
  const c = app(); await c.ctx.besideOpen(); vm.runInContext('window.KEEP_CLOSE()', c.ctx); assert.deepEqual(c.calls, [['start'], ['cancel']], 'closing the sheet by the backdrop stops it too');
});

test('the new device is named before the code is shown, and leaving the question makes nothing', async () => {
  const a = app({ name: 'My phone' }); let asked = null; a.ctx.ENGINE.besideStart = async (o) => { asked = o; return a.handle; };
  await a.ctx.besideOpen(); assert.equal(asked.name, 'My phone');
  const b = app({ name: null }); await b.ctx.besideOpen(); assert.deepEqual(b.calls, []); assert.equal(b.sheets.length, 0);
});

test('closing the sheet while this computer\u2019s own address is waited for ends it: no code comes up afterwards', async () => {
  let go; const a = app({ wait: new Promise((r) => { go = r; }) }), opening = a.ctx.besideOpen(); await sleep(0); a.ctx.besideClose(); go(); await opening; assert.deepEqual(a.calls, []); assert.equal(a.sheets.length, 1, 'only the first line'); assert.equal(a.alerts.length, 0);
});
test('a code too dense at the usual correction is drawn at the lower one; failing to start says so and leaves nothing open', async () => {
  const a = app(); a.ctx.qrUrl = async (t, o) => { if (o.errorCorrectionLevel === 'M') throw new Error('too big'); return `qr:${o.errorCorrectionLevel}`; };
  await a.ctx.besideOpen(); assert.equal(a.get('besideqr').src, 'qr:L');
  const b = app({ startFails: 'no direct connections here' }); await b.ctx.besideOpen(); assert.equal(b.alerts.length, 1); assert.ok(b.alerts[0].startsWith(COPY.beside.failed) && b.alerts[0].includes('no direct connections here')); assert.equal(b.closed(), 1);
});

test('a reply that does not check out says what is wrong and leaves the sheet as it was; the right one connects', async () => {
  const a = app({ replyFails: 'that reply was not made from the code on this screen' }); await a.ctx.besideOpen();
  assert.equal(await a.ctx.besideReply('FBH1.wrong'), false); assert.equal(text(a.get('besidesays').innerHTML), 'that reply was not made from the code on this screen'); assert.ok(a.get('besidesays').innerHTML.includes('wwarn'));
  a.get('besidein').value = 'FBH1.typed'; const b = app(); await b.ctx.besideOpen(); b.get('besidein').value = ' FBH1.typed '; assert.equal(await b.ctx.besideReply(), true); assert.deepEqual(b.calls.at(-1), ['reply', ' FBH1.typed '], 'the box is what is sent');
  const none = app(); assert.equal(await none.ctx.besideReply('FBH1.x'), false, 'nothing to reply to when no code is on screen'); assert.deepEqual(none.calls, []);
});

test('the camera: another kind of code is told so and reading goes on; ours is taken once and the camera let go; a refused camera says so', async () => {
  const a = app(); await a.ctx.besideOpen(); await a.ctx.besideScan(); assert.deepEqual(a.calls.at(-1), ['camera']); assert.equal(a.get('besidecam').hidden, false);
  assert.equal(await a.cameraText('https://example.com'), false); assert.equal(text(a.get('besidesays').innerHTML), COPY.beside.notOurs); assert.ok(!a.calls.some((c) => c[0] === 'reply'));
  assert.equal(await a.cameraText('FBH1.good'), true); assert.deepEqual(a.calls.at(-1), ['reply', 'FBH1.good']); assert.equal(a.get('besidecam').hidden, true);
  await a.ctx.besideScan(); a.ctx.besideScan(); await a.ctx.besideScan();   // the button again: starts, then stops
  const b = app({ cameraFails: 'NotAllowedError' }); await b.ctx.besideOpen(); await b.ctx.besideScan(); assert.equal(text(b.get('besidesays').innerHTML), COPY.beside.cameraRefused); assert.equal(b.get('besidecam').hidden, true);
  const c = app({ cameraFails: 'NotFoundError' }); await c.ctx.besideOpen(); await c.ctx.besideScan(); assert.equal(text(c.get('besidesays').innerHTML), COPY.beside.noCamera);
});

test('the new device: the box takes our code or a link and says so for anything else; the camera hands what it reads to the same box', async () => {
  const a = app(); a.ctx.joinOpen(); assert.ok(a.sheets[0].includes('id="joinin"') && a.sheets[0].includes('joinScan()'));
  a.get('joinin').value = 'FBQ1.hello'; assert.equal(a.ctx.joinGo(), true); assert.deepEqual(a.calls.at(-1), ['usePasted', 'FBQ1.hello']);
  assert.equal(a.ctx.joinGo('nonsense'), false); assert.equal(text(a.get('joinsays').innerHTML), COPY.join.notOurs);
  await a.ctx.joinScan(); assert.equal(a.cameraText('QR of a shop'), false); assert.equal(text(a.get('joinsays').innerHTML), COPY.join.notOurs); assert.equal(a.cameraText('FBQ1.fromcamera'), true);
  const nocam = app({ scan: false }); nocam.ctx.joinOpen(); assert.ok(!nocam.sheets[0].includes('joinScan()'), 'no camera button where the browser cannot read a code');
  assert.ok(!besideHtml({ canScan: false }).includes('besideScan()') && besideHtml({ canScan: true }).includes('besideScan()'));
});

test('a code made for adding a device sends the page to open the network from the link inside it, with the code beside it; a link and a bad code are told apart', () => {
  const calls = []; let url = '';
  const BesideCode = NetUI && null; void BesideCode;
  return import('../keys/ins-figure/beside.mjs').then(({ inviteText }) => {
    const link = 'eodb-join:2:AbCd_-123', code = inviteText({ link, secret: 'ab'.repeat(16), offer: new Uint8Array([1, 2, 3]) });
    const ctx = vm.createContext({ EODB_BESIDE: { readInvite: (t) => (String(t).trim().startsWith('FBQ1.') ? { link } : null) }, EODB_LINK: { readPasted: (t) => (t.includes('eodb-join') ? { join: t } : null) },
      history: { replaceState: (a, b, u) => { url = u; } }, location: { pathname: '/app', search: '', reload: () => calls.push('reload') }, goJoin: (l) => calls.push(['goJoin', l]), Promise });
    vm.runInContext(paste + '\nglobalThis.usePasted = usePasted;', ctx);
    assert.equal(ctx.usePasted(`  ${code.slice(0, 10)}\n${code.slice(10)} `), true); assert.deepEqual(calls, ['reload']); assert.equal(url, `/app#join=${link}&beside=${code}`, 'the link and the code, the whitespace of a wrapped paste gone');
    calls.length = 0; assert.equal(ctx.usePasted('FBQ1.'), true, 'readInvite is the one that decides: its stand-in here says yes to the prefix');
    const bad = vm.createContext({ EODB_BESIDE: { readInvite: () => null }, EODB_LINK: { readPasted: () => null }, history: { replaceState() { throw new Error('must not move'); } }, location: { pathname: '/', search: '', reload() { throw new Error('must not reload'); } }, goJoin() {}, Promise });
    vm.runInContext(paste + '\nglobalThis.usePasted = usePasted;', bad); assert.equal(bad.usePasted('FBQ1.garbled'), false, 'a code that does not read moves nothing');
    calls.length = 0; assert.equal(ctx.usePasted('eodb-join:2:XYZ'), true); assert.deepEqual(calls, [['goJoin', 'eodb-join:2:XYZ']], 'a plain link goes the way it always did');
  });
});

test('what the new device shows while it connects: its code as a picture, a way to copy it, plain words', async () => {
  const a = app(); await a.ctx.EODB_BESIDE_SHOWN('FBH1.REPLY'); assert.equal(a.shown.length, 1); assert.ok(a.shown[0].includes('besideqr2')); assert.equal(a.get('besideqr2').src, 'qr:FBH1.REPLY:M');
  a.ctx.besideCopy('reply'); assert.deepEqual(a.calls.at(-1), ['copy', 'FBH1.REPLY']);
  const b = app(); await b.ctx.besideOpen(); b.ctx.besideCopy('first'); assert.deepEqual(b.calls.at(-1), ['copy', 'FBQ1.CODE']);
});

test('the words are plain, every button calls something the page defines, and the sheets say what they hold', () => {
  const all = [...Object.values(COPY.beside), ...Object.values(COPY.join)].flat().join(' ').toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy to lint it
  assert.deepEqual(JARGON.filter((j) => !j.includes(' ') && all.includes(j)), []);
  const html = besideHtml({ canScan: true }) + joinHtml({ canScan: true }) + besideShowHtml(), called = new Set([...html.matchAll(/on(?:click|keydown)="([^"]+)"/g)].flatMap((m) => [...m[1].replace(/event\.key/g, '').matchAll(/([A-Za-z]+)\(/g)].map((x) => x[1])));   // regex-ok: function names in our own markup
  const defined = new Set([...glue.matchAll(/(?:async )?function (\w+)\(/g)].map((m) => m[1]));   // regex-ok: function names in our own page code
  assert.deepEqual([...called].filter((n) => !defined.has(n) && !['if'].includes(n)), [], 'every function a button calls is in the page');
  assert.ok(text(besideHtml()).includes('same Wi-Fi'), 'with no short code there is no other way to meet, and the sheet says it needs the same Wi-Fi');
  assert.ok(!text(besideHtml() + besideHtml({ short: true })).includes('VPN'), 'nobody is warned off before it has been tried');
});

/* the short code: an address a phone's camera opens, with the invite and the answer waiting on a real relay between the two */
test('the short code: what is on the screen is a short address, the answer comes back by itself, and each drop opens once', async () => {
  const { startRelay } = await import('../relay.mjs');
  const L = await import('../keys/ins-figure/link.mjs');
  const relay = await startRelay({}), base = relay.url || `http://127.0.0.1:${(relay.server || relay).address().port}`;
  try {
    const a = app();
    Object.assign(a.ctx, { URL, clearTimeout, linkBase: () => 'https://foldbase.org/', relayAt: () => base, EODB_LINK: L });
    a.ctx.ENGINE.relayHeaders = async () => ({});
    const invite = 'FBQ1.' + 'a'.repeat(1270); a.handle.code = invite;
    await a.ctx.besideOpen();
    const drawn = a.get('besideshort').src;
    assert.ok(drawn.startsWith('qr:https://foldbase.org/#p='), drawn);
    assert.ok(drawn.length < 'qr::M'.length + 60, 'short enough for a coarse code');
    assert.ok(a.sheets.at(-1).includes('id="besideshort"') && a.sheets.at(-1).includes(COPY.beside.offline), 'the long way is still there, folded');
    const code = drawn.slice('qr:https://foldbase.org/#p='.length, -2);
    assert.equal(await L.takeCode(code, base), invite, 'the other device collects the invite');
    await assert.rejects(L.takeCode(code, base), /already used/, 'and nobody can a second time');
    assert.equal(await L.takeReply(code, base), null, 'no answer yet');
    await L.offerReply(code, 'FBH1.the-answer', base);
    for (let i = 0; i < 60 && !a.calls.some((c) => c[0] === 'reply'); i++) await sleep(100);
    assert.deepEqual(a.calls.find((c) => c[0] === 'reply'), ['reply', 'FBH1.the-answer'], 'the first device took it with nobody scanning or pasting');
    assert.equal(await L.takeReply(code, base), null, 'it is gone once taken');
    a.ctx.besideClose();
  } finally { await (relay.close ? relay.close() : relay.server.close()); }
});

test('an answer opens only with its own code', async () => {
  const { startRelay } = await import('../relay.mjs');
  const L = await import('../keys/ins-figure/link.mjs');
  const relay = await startRelay({}), base = relay.url || `http://127.0.0.1:${(relay.server || relay).address().port}`;
  try {
    const mine = await L.offerCode('one', base), other = await L.offerCode('two', base);
    await L.offerReply(mine, 'for mine', base);
    assert.equal(await L.takeReply(other, base), null);
    assert.equal(await L.takeReply(mine, base), 'for mine');
  } finally { await (relay.close ? relay.close() : relay.server.close()); }
});

test('with no internet, or a relay that will not hold it, the long code is shown as before', async () => {
  const a = app();
  Object.assign(a.ctx, { URL, clearTimeout, linkBase: () => 'https://foldbase.org/', relayAt: (o) => o, EODB_LINK: { offerCode: async () => { throw new TypeError('Failed to fetch'); } } });
  a.ctx.ENGINE.relayHeaders = async () => ({});
  await a.ctx.besideOpen();
  assert.equal(a.get('besideqr').src, 'qr:FBQ1.CODE:M');
  assert.ok(!a.sheets.at(-1).includes('besideshort'));
});

test('a device that came by a short code sends its answer back, and shows it only if it could not', async () => {
  for (const works of [true, false]) {
    const a = app(), sent = [];
    Object.assign(a.ctx, { location: { origin: 'https://foldbase.org' }, relayAt: (o) => o, EODB_LINK: { offerReply: async (...x) => { sent.push(x); if (!works) throw new Error('no'); } } });
    await a.ctx.window.EODB_BESIDE_SHOWN('FBH1.mine', 'thecode');
    assert.deepEqual(sent, [['thecode', 'FBH1.mine', 'https://foldbase.org']]);
    assert.equal(a.shown.at(-1).includes('besideqr2'), !works);
  }
});

test('a device that is already in by another way sends its answer back without putting a screen over the app', async () => {
  const a = app(), sent = [];
  Object.assign(a.ctx, { location: { origin: 'https://foldbase.org' }, relayAt: (o) => o, EODB_LINK: { offerReply: async (...x) => { sent.push(x); } } });
  await a.ctx.window.EODB_BESIDE_SHOWN('FBH1.mine', 'thecode', { in: true });
  assert.deepEqual(sent, [['thecode', 'FBH1.mine', 'https://foldbase.org']]);
  assert.deepEqual(a.shown, []);
});
