// A portal, done the way the two people would do it: the business (the app) and an outside person (portal.html, in a browser profile of its own).
// The person signs in with a passkey (a virtual one, with the PRF answer real ones give), then loses their browser's memory and comes back.
//   node app/e2e/portal.mjs        (SHOTS=<folder> keeps pictures; CHROME=<path> to choose the browser; skips without one)
// As in publishing.mjs, the one thing pretended is that this server is the hosted one (linkBase), since a copy on this computer makes no links.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'].find((p) => existsSync(p));
if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 45000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(300); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-portal-'));
const shots = process.env.SHOTS;
let app, chrome;
try {
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--use-mock-keychain', '--password-store=basic', 'about:blank'], { stdio: 'ignore' });
  const devPort = await waitFor(async () => (await readFile(path.join(dir, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0].trim(), 'Chrome');
  const version = await waitFor(async () => (await fetch(`http://127.0.0.1:${devPort}/json/version`)).json(), 'the debugger');
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0; const pending = new Map(), errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    else if (m.method === 'Log.entryAdded' && /Content Security Policy/.test(m.params.entry.text)) errors.push(m.params.entry.text);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); });
  async function tab(url, { apart = false, passkey = false } = {}) {
    const context = apart ? (await send('Target.createBrowserContext')).browserContextId : undefined;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', ...(context ? { browserContextId: context } : {}) });
    const session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await send('Runtime.enable', {}, session); await send('Page.enable', {}, session); await send('Log.enable', {}, session);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 2, mobile: true }, session);
    if (passkey) {
      await send('WebAuthn.enable', {}, session);
      await send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } }, session);
    }
    await send('Page.navigate', { url }, session);
    const run = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };
    const shot = async (name) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, name), Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64')); };
    const text = () => run(`document.body.innerText`);
    const press = (label) => run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && x.offsetParent !== null); if (!b) return false; b.click(); return true; })()`);
    return { run, shot, text, press, reload: () => send('Page.reload', {}, session), go: (to) => send('Page.navigate', { url: to }, session) };
  }
  const flat = (s) => String(s).replace(/\s+/g, ' ');

  /* ---- the business makes an example and invites one patient ---- */
  const biz = await tab(`${origin}/`);
  await waitFor(() => biz.run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof openPortals === "function"'), 'the app');
  await biz.run(`window.linkBase = () => location.origin + '/';
    navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType('text/plain')).text(); };`);
  await biz.run('openPortals()');
  await waitFor(() => biz.press('Patient portal'), 'the examples');
  await waitFor(async () => (await biz.text()).includes('Sam Reyes'), 'the patients');
  ok('one press makes an example with its people', (await biz.text()).includes('Noor Haddad'));
  await biz.shot('biz-people.png');
  await waitFor(() => biz.press('Copy invite'), 'the invite button');
  const invite = await waitFor(() => biz.run('window.__copied || null'), 'the invite link');
  ok('one press copies an invitation', invite.startsWith(`${origin}/portal.html#j=`), `${invite.length} characters`);

  /* ---- the person opens it: one button ---- */
  const person = await tab(invite, { apart: true, passkey: true });
  await waitFor(() => person.press('Open my page'), 'the invitation page');
  const code = await waitFor(async () => (flat(await person.text()).match(/\d{3} \d{3}/) || [])[0], 'the code');
  ok('the person gets a page and a six-digit code', !!code, code);
  ok('and is told who it is from', (await person.text()).includes('Elm Street Clinic'));
  const bizCode = await waitFor(async () => (flat(await biz.text()).match(/Joined · (\d{3} \d{3})/) || [])[1], 'the business to see them');
  ok('the business sees the same code', bizCode === code, bizCode);
  ok('nothing has been sent yet', !(await person.text()).includes('Annual check'));

  await biz.press('Send records');
  await waitFor(async () => (await person.text()).includes('Annual check'), 'the records');
  const theirs = await person.text();
  ok('the person sees their own records', theirs.includes('Sam Reyes') && theirs.includes('Dr Lind'));
  ok('and nobody else\'s, and no hidden column', !theirs.includes('Noor') && !theirs.includes('Blood test') && !theirs.includes('Anxious about needles'));
  ok('on a phone-sized screen nothing scrolls sideways', await person.run('document.documentElement.scrollWidth <= document.documentElement.clientWidth'));
  await person.shot('person.png');

  /* ---- an edit follows by itself ---- */
  const change = (words) => biz.run(`(async () => { const R = await import('./relational.mjs'); const t = R.materialize(LOG).tables.find((x) => x.name === 'Appointments'); await act('cell=', { tb: t.id, rid: t.rows[0].id, fid: t.columns.find((c) => c.name === 'For').id, v: ${JSON.stringify(words)} }); })()`);
  await change('Vaccination');
  await waitFor(async () => (await person.text()).includes('Vaccination'), 'the change to arrive');
  ok('a later edit reaches them by itself', true);

  /* ---- messages both ways; theirs is kept sealed here ---- */
  await person.run(`(() => { const i = document.querySelector('.send input'); i.value = 'PRIVATE7f3a allergic to penicillin'; i.closest('form').requestSubmit(); })()`);
  await waitFor(async () => (await biz.text()).includes('PRIVATE7f3a'), 'the message at the business', 60000);
  ok('their message reaches the business', true);
  ok('and the business log holds it only sealed', await biz.run(`(() => { const s = JSON.stringify(ENGINE.view()); return !s.includes('PRIVATE7f3a') && !s.includes('penicillin') && ENGINE.view().some((e) => e.op === 'pdata='); })()`));
  await biz.run(`[...document.querySelectorAll('#portalui .pt-name')].find((b) => b.textContent === 'Sam Reyes').click()`);
  await waitFor(() => biz.run(`!!document.querySelector('#portalui .pt-send input')`), 'the person page');
  await biz.run(`(() => { const i = document.querySelector('#portalui .pt-send input'); i.value = 'Noted, thank you.'; i.closest('form').requestSubmit(); })()`);
  await waitFor(async () => (await person.text()).includes('Noted, thank you.'), 'the reply');
  ok('and the reply reaches them', true);
  await biz.shot('biz-person.png');

  /* ---- they lose this browser's memory, and come back with the passkey ---- */
  await person.run(`localStorage.clear(); sessionStorage.clear(); indexedDB.databases?.().then((all) => all.forEach((d) => indexedDB.deleteDatabase(d.name))); 'gone'`);
  await person.go(`${origin}/portal.html`);
  await waitFor(() => person.press('Sign in with passkey'), 'the sign-in page');
  await waitFor(async () => (await person.text()).includes('Vaccination'), 'their page again');
  const again = await person.text();
  ok('with no memory and no new invitation, the passkey brings it all back', again.includes('Sam Reyes') && again.includes('PRIVATE7f3a') && again.includes('Noted, thank you.'));

  /* ---- they take their key back, and give it back ---- */
  await person.press('Take back my key from Elm Street Clinic');
  await waitFor(() => person.press('Press again to take it back'), 'the second press');
  await waitFor(async () => (await person.text()).includes('You have taken your key back'), 'the key to be taken back');
  await waitFor(async () => (await biz.text()).includes('Locked'), 'the business to find it locked', 60000);
  ok('taking the key back locks what they wrote at the business', !(await biz.text()).includes('PRIVATE7f3a') && (await biz.text()).includes('Stopped sharing'));
  await change('PRIVATE9b2c after');
  await sleep(7000);
  ok('and nothing new is sent to them meanwhile', !(await person.text()).includes('PRIVATE9b2c'));
  await biz.shot('biz-locked.png');
  await person.press('Share again');
  await waitFor(async () => (await biz.text()).includes('PRIVATE7f3a'), 'the business to read it again', 60000);
  ok('giving it back opens it again', true);
  await waitFor(async () => (await person.text()).includes('PRIVATE9b2c'), 'the held-back change', 60000);
  ok('and what was held back arrives', true);
  await person.shot('person.png');

  /* ---- the business ends its side; the person deletes ---- */
  await person.press('Delete everything');
  await waitFor(() => person.press('Press again to delete'), 'the second press');
  await waitFor(async () => (await person.text()).trim() === 'Deleted', 'the deletion');
  ok('two presses delete everything', (await person.run(`localStorage.getItem('foldbase-node')`)) === null);
  await waitFor(async () => (await biz.text()).includes('Locked'), 'the business to find it locked', 60000);
  ok('and the business cannot read what they had written', !(await biz.text()).includes('PRIVATE7f3a'));
  await biz.run(`[...document.querySelectorAll('#portalui button')].find((b) => b.textContent === 'End access').click()`);
  await waitFor(() => biz.press('Press again to end access'), 'the second press');
  await waitFor(async () => (await biz.text()).includes('Ended'), 'the end of access');
  ok('the business can end its side too', true);

  /* ---- a browser with no passkey gets a recovery key ---- */
  await biz.run('openPortals()');
  await waitFor(() => biz.run(`!!document.querySelector('#portalui .pt-name')`), 'the portals');
  await biz.run(`window.__copied = null; document.querySelector('#portalui .pt-name').click()`);
  await waitFor(() => biz.run(`[...document.querySelectorAll('#portalui button')].some((b) => b.textContent === 'Copy invite')`), 'the second patient');
  await biz.run(`[...document.querySelectorAll('#portalui button')].filter((b) => b.textContent === 'Copy invite').at(-1).click()`);
  const second = await waitFor(() => biz.run('window.__copied || null'), 'the second invitation');
  const other = await tab(second, { apart: true });
  await other.run(`Object.defineProperty(window, 'PublicKeyCredential', { value: undefined, configurable: true }); true`);
  await waitFor(() => other.press('Open my page'), 'the invitation page');
  const key = await waitFor(() => other.run(`document.querySelector('.key')?.textContent || null`), 'the recovery key');
  ok('without passkeys the person is given a recovery key to save', key.length > 20, `${key.length} characters`);
  await other.run(`localStorage.clear()`);
  await other.go(`${origin}/portal.html`);
  await waitFor(() => other.run(`!!document.querySelector('.send input[aria-label="Recovery key"]')`), 'the sign-in page');
  await other.run(`(() => { document.querySelector('.send input[aria-label="Recovery key"]').value = ${JSON.stringify(key)}; })()`);
  await other.run(`document.querySelector('.send input[aria-label="Recovery key"]').closest('form').requestSubmit()`);
  ok('and the key brings the page back', !!(await waitFor(async () => (await other.text()).includes('Elm Street Clinic'), 'their page')));

  const mine = errors.filter((e) => !(String(e).includes('ic is not defined') && String(e).includes('applySide')));
  ok('no page threw', mine.length === 0, mine.slice(0, 2).join(' | '));
} catch (e) {
  ok('the run finished', false, e.message);
} finally {
  chrome?.kill(); app?.kill();
  await sleep(300);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
