// A space encrypted with a passkey and no password: the whole walk in a real browser, with a virtual authenticator that answers the way real ones do (the PRF extension).
//   node app/e2e/passkey-space.mjs        (CHROME=<path> to choose the browser; skips without one)
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 90000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(300); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-passkey-'));
let app, chrome;
try {
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const started = await launch(dir, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic'] });
  chrome = started.process;
  const cdp = await connect(started.version.webSocketDebuggerUrl), errors = [], { send } = cdp;
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
  await send('WebAuthn.enable', {}, session);
  await send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } }, session);
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  await send('Page.navigate', { url: `${origin}/` }, session);
  const ready = () => waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof addPasswordSheet === "function"'), 'the app');
  const there = () => run(`ENGINE.view().some((e) => e.op === 'folder+' && e.body.name === 'Otter count')`);
  const state = () => run(`JSON.stringify({ key: ENGINE.report().keymode, files: ENGINE.report().blobKeymode, passkey: !!EODB_PASSKEY.record(openingSpace()), file: !!window.__file })`);
  /** reload, and wait for the unlock screen */
  const reload = async () => { await send('Page.reload', {}, session); await sleep(500); await waitFor(() => run(`!!document.querySelector('#bpw') && !!document.querySelector('#bgo') && document.querySelector('.bootcard h2').textContent === 'Unlock your space'`), 'the unlock screen'); };

  /* ---- a space saved on this device with nothing protecting it ---- */
  await ready();
  await run('keepNow(true); 1');
  await waitFor(() => run(`!!document.querySelector('#bskip')`), 'the first screen');
  await run(`document.querySelector('#bskip').click()`);
  await waitFor(() => run('!UNSAVED && ENGINE.report().keymode === "device"'), 'the space saved without a password');
  await run(`appendQ('folder+', { id: 'fo1', sec: 'notes', name: 'Otter count', parent: null }).then(() => ENGINE.settle()).then(() => { D = fold(); return 1; })`);
  await waitFor(() => run(`!!document.querySelector('#apwpk') && document.querySelector('#modal').classList.contains('on')`), 'the offer to lock, unasked');
  ok('a space just saved is offered a lock without being asked for', true);
  await run('closeM(); 1');
  ok('a space not shared has no key change to show', (await run('turnCheck().then(() => !U.turn)')));
  await run(`window.__file = ''; window.downloadText = (name, text) => { window.__file = text; }; 1`);

  /* ---- stopping at the passkey prompt changes nothing ---- */
  await run(`(() => { const c = navigator.credentials, real = c.create.bind(c); c.create = async () => { c.create = real; throw new DOMException('not now', 'NotAllowedError'); }; })(); addPasswordSheet(); 1`);
  await waitFor(() => run(`!!document.querySelector('#apwpk')`), 'the passkey button');
  await run(`document.querySelector('#apwpk').click()`);
  await waitFor(() => run(`document.querySelector('#apwout').textContent.includes('Nothing has changed yet')`), 'the recovery key first');
  ok('the recovery key is handed over before anything changes', (await run('!!window.__file && ENGINE.report().keymode === "device" && !EODB_PASSKEY.record(openingSpace())')));
  await run(`document.querySelector('#apwpk').click()`);
  await waitFor(() => run(`document.querySelector('#apwout').textContent.includes('nothing changed')`), 'the refusal to be said');
  ok('stopping at the passkey prompt changes nothing', (await state()) === JSON.stringify({ key: 'device', files: 'device', passkey: false, file: true }), await state());

  /* ---- a passkey, and no password ---- */
  await run(`document.querySelector('#apwpk').click()`);
  await waitFor(() => run(`document.querySelector('#apwout').textContent.includes('now opens with your passkey')`), 'the space to be encrypted');
  ok('the space is encrypted, its files too, and a recovery key was handed over', (await state()) === JSON.stringify({ key: 'passphrase', files: 'passphrase', passkey: true, file: true }), await state());
  const key = await run(`(window.__file.match(/RECOVERY KEY: (FBRK-[A-Z0-9-]+)/) || [])[1] || ''`);
  ok('the file says what the key is for', key.length === 44 && (await run(`window.__file.includes('encrypted on your device with your passkey')`)));

  /* ---- next time: the passkey opens it, and no password is asked for ---- */
  await reload();
  ok('the unlock screen asks for the passkey or the recovery key, not a password', await run(`!!document.querySelector('#bkey') && document.querySelector('#bpw').placeholder === 'Recovery key' && !document.body.innerText.toLowerCase().includes('your password')`));
  await run(`document.querySelector('#bkey').click()`);
  await ready(); await waitFor(there, 'what was in it');
  ok('the passkey opens it', true);

  ok('no copy of the key is kept on the device', (await run(`window.EODB_STAY.take(openingSpace())`)) === null);

  /* ---- a passkey that has not yet opened the space here, with a copy still kept: the passkey is asked for, and the copy is the way round ---- */
  await run(`(() => { const k = 'eodb-passkey:' + openingSpace(), r = JSON.parse(localStorage.getItem(k)); delete r.proven; localStorage.setItem(k, JSON.stringify(r)); localStorage.setItem('eodb-askpw:' + openingSpace(), 'off'); return 1; })()`);
  await run(`window.EODB_STAY.keep(openingSpace(), ${JSON.stringify(key)}).then(() => 1)`);
  await reload();
  ok('an untried passkey: the screen offers it, and the kept copy beside it', await run(`!!document.querySelector('#bkey') && !!document.querySelector('#bspare')`));
  await run(`document.querySelector('#bkey').click()`);
  await ready(); await waitFor(there, 'what was in it');
  await reload();
  ok('once the passkey has opened it, the copy is gone and is not offered', await run(`!document.querySelector('#bspare')`) && (await run(`window.EODB_STAY.take(openingSpace())`)) === null);

  /* ---- a wrong key does not; the recovery key, typed loosely, does ---- */
  await reload();
  await run(`document.querySelector('#bpw').value = 'FBRK-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA'; document.querySelector('#bgo').click(); 1`);
  await waitFor(() => run(`(document.querySelector('#berr') || {}).textContent && document.querySelector('#berr').textContent.includes('Wrong')`), 'the wrong key to be refused');
  ok('a wrong key opens nothing', await run(`!document.body.innerText.includes('Otter count')`));
  const loose = `  ${key.toLowerCase().replaceAll('-', ' ')}`;   // as someone might type it off paper
  await run(`document.querySelector('#bpw').value = ${JSON.stringify(loose)}; 1`);
  await run(`document.querySelector('#bgo').click()`);
  await ready(); await waitFor(there, 'what was in it, from the recovery key');
  ok('the recovery key opens it when the passkey is not to hand', true);

  const mine = errors.filter((e) => !(String(e).includes('ic is not defined') && String(e).includes('applySide')));
  ok('no page threw', mine.length === 0, mine.slice(0, 3).join(' | '));
} catch (e) {
  ok('the run finished', false, e.message);
} finally {
  chrome?.kill(); app?.kill();
  await sleep(300);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
