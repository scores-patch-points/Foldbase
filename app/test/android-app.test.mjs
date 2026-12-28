// What the page offers and says inside the Android app (android/web/config.js sets window.EODB_SHELL), where Android gives it less than a browser does.
// The page's own code is cut out of its files and run against stand-ins. Android itself is not run here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { canScan } from '../scan.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const page = read('index.html'), nearby = read('nearby-ui.js'), drive = read('drive.js'), radio = read('../android/src/app/foldbase/Radio.java');
const between = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return text.slice(a, b); };

test('Android asks for Bluetooth only once the person has chosen to reach a phone, with the reason on screen', () => {
  const start = between(radio, 'public void start() {', 'public void stop()');
  assert.ok(!start.includes('request()'), 'opening a shared space does not by itself make Android ask');
  assert.ok(radio.includes('return asked() ? "denied" : "unasked";'), 'not asked yet is not the same as refused');
  assert.ok(/getSharedPreferences\("radio"[^;]*\)\.edit\(\)\.putBoolean\("asked", true\)/.test(radio), 'and that it was asked is kept across a restart');   // regex-ok: Java source
  const asks = [], said = []; let st = { wanted: true, radio: 'stopped', phones: 0 }, watch = null;
  const hub = { status: () => st, ask: () => asks.push(st.radio), onStatus: (f) => { watch = f; return () => {}; } };
  const ctx = vm.createContext({ window: { EODB_SHELL: {}, EODB_NEARBY: hub }, document: { getElementById: () => null }, ic: () => '', linkBase: () => null, NO_LINK: 'x', said });
  vm.runInContext(nearby, ctx); vm.runInContext('nearbyWatch(window.EODB_NEARBY)', ctx);
  const radioIs = (r) => { st = { ...st, radio: r }; watch(); };
  radioIs('unasked'); assert.deepEqual(asks, [], 'a space that is shared, and no phone chosen: nothing asked');
  const [why, button] = vm.runInContext("nearbySays({ wanted: true, radio: 'unasked' })", ctx); assert.match(why, /Bluetooth/); assert.equal(button, 'Allow');
  assert.equal(vm.runInContext("joinUrl('eodb-join:1:abc')", ctx), 'https://foldbase.org/link.html#join=eodb-join:1:abc'); assert.deepEqual(asks, ['unasked'], 'a link made for a phone: asked once');
  radioIs('unasked'); assert.deepEqual(asks, ['unasked'], 'not again by itself');
  radioIs('denied'); vm.runInContext("joinUrl('eodb-join:1:abc')", ctx); assert.deepEqual(asks, ['unasked'], 'refused: the person presses Allow, which leads to the settings');
});

test('the link the page makes by itself on opening a shared space does not make Android ask', () => {
  const asks = []; let st = { wanted: true, radio: 'unasked', phones: 0 }, watch = null;
  const hub = { status: () => st, ask: () => asks.push(st.radio), onStatus: (f) => { watch = f; return () => {}; } };
  const ctx = vm.createContext({ window: { EODB_SHELL: {}, EODB_NEARBY: hub }, document: { getElementById: () => null }, ic: () => '', linkBase: () => null, NO_LINK: 'x' });
  vm.runInContext(nearby, ctx); vm.runInContext('nearbyWatch(window.EODB_NEARBY)', ctx); watch();
  const line = page.split('\n').find((l) => l.includes("ENGINE.role==='founder'&&ENGINE.sharing&&!ENGINE.byHandOnly)ENGINE.share("));
  assert.ok(line, 'the quiet link on opening is no longer there');
  const call = /U\.shareLink=l&&!guard\('ask'\)\?(joinUrl\([^)]*\))/.exec(line);   // regex-ok: a fixed piece of the page
  assert.ok(call, line.slice(0, 200));
  vm.runInContext(`var l='eodb-join:1:abc'; ${call[1]}`, ctx);
  assert.deepEqual(asks, [], 'opening the space asked nothing');
});

test('the app offers no voice note, listening or scanning, which need a camera or microphone Android does not give it', () => {
  const g = (shell) => ({ EODB_SHELL: shell, navigator: { mediaDevices: { getUserMedia() {} } }, BarcodeDetector: function () {} });
  assert.equal(canScan(g(undefined)), true); assert.equal(canScan(g({})), false); assert.equal(canScan(g({ capture: true })), true);
  const can = (shell) => vm.runInNewContext(between(page, 'function canCapture(){', '\n') + '\ncanCapture()', { window: { EODB_SHELL: shell } });
  assert.deepEqual([can(undefined), can({}), can({ capture: true })], [true, false, true]);
  const rec = [...page.matchAll(/onclick="recStart\(\)"/g)];   // regex-ok: a fixed piece of the page
  assert.ok(rec.length >= 3); for (const m of rec) assert.ok(page.slice(m.index - 120, m.index).includes('canCapture()?'), 'a record button is offered only where it can record');
  assert.ok(page.includes("(canCapture()?mi('voice'") && page.includes("(x[0]!=='voice'||canCapture())") && page.includes('canListen:canCapture()&&'));
  const cfg = {}; new Function('window', read('../android/web/config.js'))({ addEventListener() {}, set EODB_SHELL(v) { cfg.shell = v; }, set EODB_ROUTES(v) {} });
  assert.equal(cfg.shell.capture, undefined, 'the app says so until Android is asked for them');
  const join = between(page, 'function joinOpen(){', '\n');
  assert.ok(join.includes('if(canCapture()&&(window.AudioContext'), 'the Join sheet does not start listening by itself where there is no microphone');
  const cap = (shell) => vm.runInNewContext(read('capture.js') + `\n;function canCapture(){return !window.EODB_SHELL||!!window.EODB_SHELL.capture;}\ncapSupported('camera')`, { window: { EODB_SHELL: shell }, navigator: { mediaDevices: { getUserMedia() {}, getDisplayMedia() {} } }, MediaRecorder: function () {} });
  assert.deepEqual([cap(undefined), cap({}), cap({ capture: true })], [true, false, true], 'no Camera recording on the Videos page in the app');
});

test('Send in the app, which has no share sheet, says the link was copied', async () => {
  const said = [], ctx = vm.createContext({ navigator: { clipboard: { writeText: async () => {} } }, snack: (t) => said.push(t), ENGINE: {}, U: {} });
  vm.runInContext(between(page, 'async function sendShare(', 'async function shareFileLink('), ctx);
  await vm.runInContext("sendShare('F', 'foldbase://link').then(sentSaid)", ctx); assert.deepEqual(said, ['Link copied']);
  ctx.navigator.clipboard.writeText = async () => { throw new Error('no'); }; await vm.runInContext("sendShare('F', 'foldbase://link').then(sentSaid)", ctx); assert.match(said[1], /^Not copied/);
  ctx.navigator.share = async () => {}; await vm.runInContext("sendShare('F', 'foldbase://link').then(sentSaid)", ctx); assert.equal(said.length, 2, 'a share sheet speaks for itself');
});

test('Add offers no Folder in the app, whose picker chooses files only', () => {
  for (const [shell, there] of [[undefined, true], [{}, false]]) {
    const els = {}, el = (id) => (els[id] ||= { id, classList: { add() {}, toggle() {}, remove() {} }, focus() {} });
    let html = ''; const ctx = vm.createContext({ window: { EODB_SHELL: shell }, ENGINE: {}, U: {}, esc: (x) => x, ic: () => '', openSheet: (h) => { html = h; }, matchMedia: () => ({ matches: true }), focusId() {}, folderOf: () => '', pathOf: () => [],
      document: { getElementById: (id) => (id === 'adddir' && !html.includes('id="adddir"') ? null : el(id)) } });
    vm.runInContext(between(drive, 'const PICKIN =', 'function addToFiles()') + between(drive, 'function addToFiles()', '\n}\n') + '\n}\naddToFiles()', ctx);
    assert.equal(html.includes('webkitdirectory'), there); assert.ok(html.includes('id="addfiles"'));
  }
});

test('the app does not say the recovery key is downloaded: it is shown, to be copied', () => {
  for (const [shell, words] of [[undefined, /Download it[\s\S]*Download</], [{}, /Copy it[\s\S]*Show</]]) {
    const h = vm.runInNewContext(between(page, 'function vRecoveryKey(){', '\nasync function downloadRecoveryKey') + '\nvRecoveryKey()', { window: { EODB_SHELL: shell, EODB_KEYLOGIN: {} }, ENGINE: { role: 'founder' }, keepRelay: () => 'https://r.example', esc: (x) => x, ic: () => '', NO_KEEP: '' });
    assert.match(h, words); if (shell) assert.ok(!h.split('<').map((x) => x.slice(x.indexOf('>') + 1)).join('').includes('ownload'), h);
  }
  assert.ok(between(page, 'async function attachKeyLogin(', '\n/* a small box').split('alert(').length - 1 === between(page, 'async function attachKeyLogin(', '\n/* a small box').split('if(!window.EODB_SHELL)alert(').length - 1, 'no "downloaded" alert in the app');
});

test('a code from a phone is an address Android hands only to the app signed with our key', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const [{ target }] = JSON.parse(read('../.well-known/assetlinks.json')), manifest = read('../../android/AndroidManifest.xml');
  assert.equal(target.package_name, /package="([^"]+)"/.exec(manifest)[1]);
  assert.match(target.sha256_cert_fingerprints[0], /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.match(manifest, /autoVerify="true"[\s\S]*?android:scheme="https" android:host="foldbase\.org" android:path="\/link\.html"/);
  assert.match(read('../link.html'), /location\.replace\('\.\/' \+ location\.hash\)/);
});
