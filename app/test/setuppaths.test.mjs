// setuppaths.js: putting Foldbase on a device, dead simple. One row for this device (a button where the browser gives one, a plain sentence where it does not, a statement where it is already an app), the "Add a device" card above
// it for any other device, and nothing technical shown: no commands, no lists, no statuses. Run as the page runs it (a vm).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
function load(extra = {}) {
  const listeners = {}, win = { addEventListener: (t, f) => { listeners[t] = f; } };
  const ctx = vm.createContext({ esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, Boolean, String, Object, JSON, window: win, U: { sel: 'profile' }, render: () => { ctx.draws = (ctx.draws || 0) + 1; }, ...extra });
  vm.runInContext(read('setuppaths.js') + '\n;globalThis.api = { setupHere, setupHtml, suHomeHtml, suInstall, get SU_PROMPT() { return SU_PROMPT; } };', ctx);
  return { api: ctx.api, ctx, listeners };
}

test('what this device can do is read from the page itself: the desktop or Android app, an installed app window, a browser button, Share on an iPhone, or the browser\'s own menu', () => {
  const { api } = load(), at = (w, p) => plain(api.setupHere(w, p));
  assert.deepEqual(at({ foldbaseHost: {} }, null), { kind: 'app', text: 'You are using the Foldbase app.' }); assert.equal(at({ EODB_SHELL: {} }, null).kind, 'app');
  assert.equal(at({ matchMedia: () => ({ matches: true }) }, null).text, 'Foldbase is installed on this device.'); assert.equal(at({ navigator: { standalone: true } }, null).kind, 'installed', 'an iPhone\'s home-screen app says so its own way');
  assert.deepEqual(at({}, {}), { kind: 'prompt', text: 'Open Foldbase in a window of its own, like any app.', button: 'Install on this device' });
  assert.equal(at({ navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Safari' } }, null).kind, 'ios'); assert.match(at({ navigator: { userAgent: 'Mozilla/5.0 (iPad)' } }, null).text, /Share, then Add to Home Screen/);
  const menu = at({ navigator: { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/158' } }, null); assert.equal(menu.kind, 'menu'); assert.match(menu.text, /In your browser’s menu, choose Install/);
  assert.equal(at({ matchMedia() { throw new Error('no'); } }, null).kind, 'menu', 'a browser that will not say is just a browser');
  assert.equal(at({ foldbaseHost: {}, matchMedia: () => ({ matches: true }) }, {}).kind, 'app', 'the app comes first, then an installed window, then a button');
});

test('the card is one row and a line: the button only where the browser gave one, no commands, no lists, no statuses, and the other devices are the Add a device card above, not repeated here', () => {
  const { api } = load(), button = api.setupHtml({}, {}), menu = api.setupHtml({ navigator: { userAgent: 'x' } }, null), done = api.setupHtml({ matchMedia: () => ({ matches: true }) }, null);
  assert.match(button, /FOLDBASE AS AN APP/); assert.match(button, /<b>On this device<\/b>/); assert.match(button, /<button type="button" class="b p" onclick="suInstall\(\)">Install on this device<\/button>/);
  assert.ok(!menu.includes('suInstall') && !done.includes('suInstall'), 'no button where there is nothing for it to do'); assert.match(done, /Foldbase is installed on this device\./);
  for (const html of [button, menu, done]) { assert.ok(!html.includes('<code') && !html.includes('<details') && !html.includes('<ol') && !html.includes('showSignIn'), 'nothing technical, nothing folded, nothing repeated'); assert.equal([...html.matchAll(/class="mrow"/g)].length, 1); assert.match(html, /for the people who build it: <a href="https:\/\/github\.com\/scores-patch-points\/Foldbase\/blob\/main\/app\/INSTALL\.md" target="_blank" rel="noopener noreferrer">the list<\/a>/); }
});

test('the browser\'s install prompt is held until the button is pressed, shown once, and the card draws again whatever was answered; an app installed some other way clears it', async () => {
  const t = load(), prompts = []; assert.equal(t.api.SU_PROMPT, null);
  const ev = { prevented: false, preventDefault() { this.prevented = true; }, async prompt() { prompts.push('shown'); }, userChoice: Promise.resolve({ outcome: 'accepted' }) };
  t.listeners.beforeinstallprompt(ev); assert.equal(ev.prevented, true, 'the browser\'s own bar does not appear by itself'); assert.ok(t.api.SU_PROMPT); assert.equal(t.ctx.draws, 1, 'Settings is drawn again so the button is there');
  await t.api.suInstall(); assert.deepEqual(prompts, ['shown']); assert.equal(t.api.SU_PROMPT, null, 'a prompt can be shown once'); assert.equal(t.ctx.draws, 2); await t.api.suInstall(); assert.equal(prompts.length, 1, 'pressing again with none held does nothing');
  const bad = load(); bad.listeners.beforeinstallprompt({ preventDefault() {}, async prompt() { throw new Error('dismissed'); } }); await bad.api.suInstall(); assert.equal(bad.api.SU_PROMPT, null);
  const done = load(); done.listeners.beforeinstallprompt({ preventDefault() {}, prompt() {} }); done.listeners.appinstalled(); assert.equal(done.api.SU_PROMPT, null);
  const away = load({ U: { sel: 'notes' } }); away.listeners.beforeinstallprompt({ preventDefault() {}, prompt() {} }); assert.equal(away.ctx.draws || 0, 0, 'nothing is drawn when Settings is not what is shown');
});

test('the page loads it in Settings > Devices after Add a device, with only the theme\'s colours; the list, its commands and its styles are gone, and it asks nothing of anyone', () => {
  const page = read('index.html'), src = read('setuppaths.js');
  assert.match(page, /<script src="\.\/setuppaths\.js"><\/script>/); assert.ok(page.includes("P.device+P.link+(typeof setupHtml==='function'?setupHtml():'')+P.devices"), 'right after Add a device');
  for (const gone of ['.su{', '.su-st', '.su-cmd', '.su-all', 'SETUP_PATHS', 'install-mac', 'bun run']) assert.ok(!page.includes(gone) && !src.includes(gone), `${gone} is not left behind`);
  assert.ok(!/\b(fetch|XMLHttpRequest)\(/.test(src), 'it asks nothing of anyone'); assert.ok(read('installs.mjs').includes("'app/setuppaths.js'"));   // regex-ok: reading our own source for a call
  assert.ok(read('INSTALL.md').includes('[Mac app window (Brave, Chrome or Edge)](#mac-app)'), 'the commands live in the generated list the card points to');
});

test('on an Android browser the app is one press away, on Home and in Settings; nowhere else, and not once it is installed or put away', () => {
  const { api, ctx } = load(), droid = { navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/158 Mobile' } }, apk = /href="https:\/\/github\.com\/scores-patch-points\/Foldbase\/releases\/latest\/download\/foldbase\.apk"/;
  assert.match(api.suHomeHtml(droid), apk); assert.match(api.setupHtml(droid, null), apk);
  for (const w of [{}, { navigator: { userAgent: 'Mozilla/5.0 (iPhone)' } }, { ...droid, EODB_SHELL: {} }, { ...droid, matchMedia: () => ({ matches: true }) }]) assert.equal(api.suHomeHtml(w), '');
  assert.doesNotMatch(api.setupHtml({ ...droid, EODB_SHELL: {} }, null), apk, 'the app does not offer itself');
  ctx.localStorage = { getItem: () => '1' }; assert.equal(api.suHomeHtml(droid), '', 'Not now is remembered');
});
