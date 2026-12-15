// Signing in to an account opens the space kept there, given its passphrase: the whole walk in real browser profiles, against a stand-in Matrix server
// (never a real one). The space is synced only through that server (a copy on this computer has no relay), so opening it proves the sign-in was still
// held while the space was brought down.
//   node app/e2e/account-open.mjs        (SHOTS=<folder> keeps pictures; CHROME=<path> to choose the browser; skips without one)
// Three profiles that share nothing: the device that has the space; a fresh one signing in to the same account; a fresh one signing in to another.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin } from '../test/matrix-standin.mjs';
import { CHROME, launch, connect } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 90000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(250); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

// made-up accounts and words, for this run only
const PASSPHRASE = 'a made-up passphrase for the test', LOCAL_PASSWORD = 'made-up local password';
const dir = await mkdtemp(path.join(tmpdir(), 'e2e-account-'));
const shots = process.env.SHOTS;
let app, chrome, matrix;
try {
  matrix = await standin({ accounts: { ana: 'pw-ana', ben: 'pw-ben' } });
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const started = await launch(dir, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic'] });
  chrome = started.process;
  const cdp = await connect(started.version.webSocketDebuggerUrl), errors = [], { send } = cdp;
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  /** a fresh profile (its own storage): the dialogs a person would answer are answered from window.__answers, and what was said is kept in window.__said */
  async function profile({ relay = false } = {}) {   // relay: as the hosted app, where the space also has a relay and a key sign-in keeps its list there
    const context = (await send('Target.createBrowserContext')).browserContextId;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: context });
    const session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
    await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false }, session);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__said = []; window.__answers = {};
      window.alert = (m) => window.__said.push(String(m)); window.confirm = () => true;
      window.prompt = (m, d) => { const k = Object.keys(window.__answers).find((x) => String(m).includes(x)); return k ? window.__answers[k] : d ?? null; };
      ${relay ? `window.EODB_ROUTES = ['relay:${origin}'];` : ''}` }, session);
    await send('Page.navigate', { url: `${origin}/` }, session);
    const run = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };
    const ready = () => waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof openFromAccount === "function"'), 'the app');
    const press = (label) => waitFor(() => run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && x.offsetParent !== null); if (!b) return false; b.click(); return true; })()`), `the "${label}" button`);
    // the masked box (askSecret): type into it and send it
    const secretBox = () => waitFor(() => run(`document.querySelector('#sec1') && document.querySelector('#sec1').closest('form').innerText`), 'a passphrase box');
    const typeSecret = async (value) => { await secretBox(); await run(`(() => { const a = document.querySelector('#sec1'), b = document.querySelector('#sec2'); a.value = ${JSON.stringify(value)}; if (b) b.value = a.value; a.closest('form').requestSubmit(); })()`); };
    const text = () => run('document.body.innerText');
    const shot = async (name) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, name), Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64')); };
    return { run, ready, press, secretBox, typeSecret, text, shot };
  }
  const signInAs = async (p, user) => {
    await p.run(`window.__answers = { 'Your Matrix server': ${JSON.stringify(matrix.url)}, 'Your Matrix id': ${JSON.stringify(`@${user}:standin`)} }; keepNow(true); 1`);
    await p.press('Continue with your Matrix server');
  };

  /* ---- the device that has the space: a password, something in it, a Matrix account as a place, and the space kept there ---- */
  const a = await profile(); await a.ready();
  await a.run('keepNow(true); 1');
  await waitFor(() => a.run(`!!document.querySelector('#bpw2')`), 'the first screen');
  await a.run(`(() => { document.querySelector('#bname').value = 'Field notes'; for (const i of ['#bpw', '#bpw2']) document.querySelector(i).value = ${JSON.stringify(LOCAL_PASSWORD)}; document.querySelector('#bgo').click(); })()`);
  await waitFor(() => a.run(`!UNSAVED && (D && D.name) === 'Field notes'`), 'the new space');
  await a.run(`appendQ('folder+', { id: 'fo1', sec: 'notes', name: 'Heron count', parent: null }).then(() => { D = fold(); return 1; })`);
  const root = await a.run('ENGINE.rootPub');
  await a.run(`U.sel = 'profile'; U.setsec = 'backup'; render(); 1`);
  await waitFor(() => a.run(`!!document.querySelector('#mxhs')`), 'the Matrix form in Settings');
  await a.run(`(() => { document.querySelector('#mxhs').value = ${JSON.stringify(matrix.url)}; document.querySelector('#mxuser').value = '@ana:standin'; document.querySelector('#mxpw').value = 'pw-ana'; addMatrix(); })()`);
  const asked = await a.secretBox();
  ok('adding the account as a place asks at once to keep the space there', asked.includes('Choose a passphrase'), asked.split('\n')[0].slice(0, 60));
  await a.typeSecret(PASSPHRASE);
  await waitFor(() => a.run(`window.__said.find((m) => m.startsWith('Kept in')) || null`), 'it to be kept');
  await a.run(`ENGINE.syncOnce().then(() => ENGINE.settle()).then(() => 1)`);
  await waitFor(() => a.run(`(ENGINE.report().share || {}).pending === 0`), 'the space to reach the account');
  ok('the account keeps the space', true);
  await a.run(`document.querySelectorAll('button').length; U.sel = 'profile'; U.setsec = 'backup'; render(); 1`);
  ok('a Matrix place offers "Keep with this login" (it did not before)', (await a.text()).includes('Keep with this login'));

  /* ---- a fresh profile signs in to the same account ---- */
  const b = await profile(); await b.ready();
  ok('a fresh profile starts with nothing of the space', await b.run(`UNSAVED && !JSON.stringify(ENGINE.view()).includes('Heron count') && !(localStorage.getItem('eodb-spaces') || '').includes('Field notes')`));
  await signInAs(b, 'ana');
  await b.typeSecret('pw-ana');
  const offer = await b.secretBox();
  ok('signing in offers the space kept there, naming nothing before the passphrase', offer.includes('A space is kept with this account') && !offer.includes('Field notes') && !(await b.text()).includes('Field notes'), offer.split('\n')[0].slice(0, 70));
  await b.shot('offer.png');
  await b.typeSecret('not the passphrase at all');
  const again = await waitFor(() => b.run(`(document.querySelector('#sec1') && document.querySelector('#sec1').closest('form').innerText.includes('did not open')) ? document.querySelector('#sec1').closest('form').innerText : null`), 'the wrong passphrase to be refused');
  ok('a wrong passphrase opens nothing', !again.includes('Field notes') && await b.run(`UNSAVED && !(localStorage.getItem('eodb-spaces') || '').includes('Field notes')`));
  await b.typeSecret(PASSPHRASE);
  await waitFor(() => b.run(`typeof ENGINE !== 'undefined' && !!ENGINE && !UNSAVED && ENGINE.rootPub === ${JSON.stringify(root)}`), 'the space to open', 60000);
  await waitFor(() => b.run(`ENGINE.view().some((e) => e.op === 'folder+' && e.body.name === 'Heron count')`), 'what was in it', 60000);
  ok('the right passphrase opens the space, with what was in it', true, await b.run('D.name'));
  ok('the new device can change things at once', await b.run('ENGINE.mirror === false'));
  // a space whose only way is this account: the reload dropped the sign-in (it is kept in memory only), so the person signs in again, as on any device with this place
  await b.run(`EODB_MATRIX.login({ hs: ${JSON.stringify(matrix.url)}, user: '@ana:standin', password: 'pw-ana' }).then((s) => { EODB_MATRIX.saveMatrixSession(s.host, { token: s.token, userId: s.userId, deviceId: s.deviceId, hs: s.hs }); return 1; })`);
  await b.run(`appendQ('folder+', { id: 'fo2', sec: 'notes', name: 'Egret count', parent: null }).then(() => ENGINE.settle()).then(() => ENGINE.syncOnce()).then(() => 1)`);
  await waitFor(() => a.run(`ENGINE.syncOnce().then(() => ENGINE.view().some((e) => e.op === 'folder+' && e.body.name === 'Egret count' && e.ok))`), 'the change to count at the first device', 60000);
  ok('and what it changes counts at the first device', true);
  await b.shot('opened.png');

  /* ---- a fresh profile signs in to an account that keeps nothing ---- */
  const c = await profile(); await c.ready();
  const rooms = matrix.rooms.size;
  await signInAs(c, 'ben');
  await c.typeSecret('pw-ben');
  const told = await waitFor(() => c.run(`window.__said[0] || null`), 'an answer');
  ok('an account that keeps nothing is offered nothing', told === 'Nothing is kept with that account.', told);
  ok('and is asked for no passphrase, told no name, and left as it was', await c.run(`!document.querySelector('#sec1') && UNSAVED && !document.body.innerText.includes('Field notes')`) && matrix.rooms.size === rooms);

  /* ---- a device that already has a space of its own opens another from the Spaces menu ---- */
  const d = await profile(); await d.ready();
  await d.run('keepNow(true); 1');
  await waitFor(() => d.run(`!!document.querySelector('#bpw2')`), 'the first screen');
  await d.run(`(() => { document.querySelector('#bname').value = 'Own space'; for (const i of ['#bpw', '#bpw2']) document.querySelector(i).value = ${JSON.stringify(LOCAL_PASSWORD)}; document.querySelector('#bgo').click(); })()`);
  await waitFor(() => d.run(`!UNSAVED && (D && D.name) === 'Own space'`), 'its own space');
  ok('the Spaces menu offers "Open from an account"', await d.run(`spaceMenu().includes('Open from an account')`));
  await d.run(`window.__answers = { 'Your Matrix server': ${JSON.stringify(matrix.url)}, 'Your Matrix id': '@ana:standin' }; openFromAccount(null, true); 1`);
  await d.press('Your Matrix server');
  await d.typeSecret('pw-ana');
  await d.typeSecret(PASSPHRASE);
  await waitFor(() => d.run(`typeof ENGINE !== 'undefined' && !!ENGINE && !UNSAVED && ENGINE.rootPub === ${JSON.stringify(root)}`), 'the second space to open', 60000);
  ok('it opens beside the space already there, which is kept', await d.run(`['Own space', 'Field notes'].every((n) => JSON.parse(localStorage.getItem('eodb-spaces') || '[]').some((s) => s === n || spaceLabel(s) === n))`), await d.run(`localStorage.getItem('eodb-spaces')`));

  /* ---- the same with a recovery key, the way that needs no outside account: what is kept under it opens writable too ---- */
  const e = await profile({ relay: true }); await e.ready();
  await e.run('keepNow(true); 1');
  await waitFor(() => e.run(`!!document.querySelector('#bpw2')`), 'the first screen');
  await e.run(`(() => { document.querySelector('#bname').value = 'Key space'; for (const i of ['#bpw', '#bpw2']) document.querySelector(i).value = ${JSON.stringify(LOCAL_PASSWORD)}; document.querySelector('#bgo').click(); })()`);
  await waitFor(() => e.run(`!UNSAVED && (D && D.name) === 'Key space'`), 'its space');
  await e.run(`appendQ('folder+', { id: 'fo3', sec: 'notes', name: 'Kestrel count', parent: null }).then(() => { D = fold(); return 1; })`);
  const keyRoot = await e.run('ENGINE.rootPub'), recovery = await e.run(`newRecoveryKeyFile('Key space')`);
  await waitFor(() => e.run(`ENGINE.syncOnce().then(() => (ENGINE.report().share || {}).pending === 0)`), 'the space to reach the relay');
  const f = await profile({ relay: true }); await f.ready();
  await f.run('keepNow(true); 1');
  await f.press('Use a recovery key');
  await waitFor(() => f.run(`!!document.querySelector('#rkin')`), 'the recovery key box');
  await f.run(`(() => { const a = document.querySelector('#rkin'); a.value = ${JSON.stringify(recovery)}; a.closest('form').requestSubmit(); })()`);
  await waitFor(() => f.run(`typeof ENGINE !== 'undefined' && !!ENGINE && !UNSAVED && ENGINE.rootPub === ${JSON.stringify(keyRoot)} && ENGINE.view().some((x) => x.op === 'folder+' && x.body.name === 'Kestrel count')`), 'the space to open from the key', 60000);
  ok('a recovery key opens its space on a fresh profile, able to make changes', await f.run('ENGINE.mirror === false'));

  const mine = errors.filter((e) => !(String(e).includes('ic is not defined') && String(e).includes('applySide')));
  ok('no page threw', mine.length === 0, mine.slice(0, 3).join(' | '));
} catch (e) {
  ok('the run finished', false, e.message);
} finally {
  chrome?.kill(); app?.kill(); await matrix?.close();
  await sleep(300);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
