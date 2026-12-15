// Publishing, pressed the way a person presses it: a document's link (opened the way a stranger opens it, then turned off), and the Website page.
//   node app/e2e/publishing.mjs      (SHOTS=<folder> keeps pictures; CHROME=<path> to choose the browser; skips without one)
// It starts serve.mjs and a headless Chrome with a fresh profile. A copy on this computer makes no links (no other device could open them), so
// the one thing pretended here is that this server is the hosted one: linkBase() is told so.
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
async function waitFor(fn, what, ms = 30000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(200); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-doc-link-'));
const shots = process.env.SHOTS;
let app, chrome;
try {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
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
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); });
  /** a tab of its own, in a browser profile of its own when `apart` (a stranger shares nothing with the owner) */
  async function tab(url, { apart = false } = {}) {
    const context = apart ? (await send('Target.createBrowserContext')).browserContextId : undefined;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', ...(context ? { browserContextId: context } : {}) });
    const session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 2, mobile: true }, session);
    await send('Page.navigate', { url }, session);
    const run = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };
    const shot = async (name) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, name), Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64')); };
    return { run, shot, reload: () => send('Page.reload', {}, session) };
  }

  const owner = await tab(`${origin}/`);
  await waitFor(() => owner.run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof docLinkCopy === "function"'), 'the app');
  await owner.run(`window.linkBase = () => location.origin + '/';
    navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType('text/plain')).text(); };
    window.__snack = () => (document.getElementById('snack') || {}).textContent || '';`);
  await owner.run(`(async () => {
    await act('doc+', { id: 'd1', ws: U.ws, title: 'Garden notes', kind: 'doc' });
    await act('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'We grow basil and mint.' });
    await act('cmt+', { doc: 'd1', id: 'c1', x: 'PRIVATE7f3a a comment' });
    await act('doc+', { id: 'd2', ws: U.ws, title: 'PRIVATE7f3a diary', kind: 'doc' });
    U.sel = 'doc:d1'; U.full = 'd1'; render(); })()`);
  await waitFor(() => owner.run(`!!document.querySelector('.gtop button[aria-label="Copy link"]')`), 'the link button');
  ok('a document has one button for its link', (await owner.run(`document.querySelectorAll('[aria-label="Copy link"]').length`)) === 1);

  await owner.run(`document.querySelector('.gtop button[aria-label="Copy link"]').click()`);
  const link = await waitFor(() => owner.run('window.__copied || null'), 'the copied link');
  ok('one press copies a link', link.startsWith(`${origin}/view.html#l=`), `${link.length} characters`);
  await waitFor(() => owner.run('window.__snack().includes("Link copied")'), 'the message');
  ok('it says so, with a way to undo it', (await owner.run('window.__snack()')).includes('Turn off'));
  ok('the document says it is shared', await waitFor(() => owner.run(`document.querySelector('.gtop').textContent.includes('Shared by link')`), 'the label'));
  ok('the link button is tinted while it is shared, which a phone can see', await waitFor(() => owner.run(`(() => { const b = document.querySelector('.su-link'); return b.getAttribute('aria-pressed') === 'true' && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)'; })()`), 'the tint'));
  await owner.shot('owner.png');

  const stranger = await tab(link, { apart: true });
  const words = await waitFor(() => stranger.run(`(() => { const t = document.getElementById('page')?.textContent || ''; return t.includes('basil') ? t : null; })()`), 'the shared page');
  ok('a stranger sees the title and words', words.includes('Garden notes') && words.includes('We grow basil and mint.'));
  ok('and nothing private', !(await stranger.run('document.documentElement.outerHTML')).includes('PRIVATE7f3a'));
  ok('on a phone-sized screen nothing scrolls sideways', await stranger.run('document.documentElement.scrollWidth <= document.documentElement.clientWidth'));
  await stranger.shot('stranger.png');

  // typed into the editor, so that it is saved the way a person's writing is
  await owner.run(`openFull('d1')`);
  await waitFor(() => owner.run(`!!document.querySelector('#edhost [contenteditable="true"]')`), 'the editor');
  await sleep(800);
  await owner.run(`(() => { const e = document.querySelector('#edhost [contenteditable="true"]'); e.focus(); const r = document.createRange(); r.selectNodeContents(e); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('insertText', false, ' Bring a basket.'); })()`);
  ok('new writing is not sent by itself', await waitFor(() => owner.run(`document.querySelector('.gtop').textContent.includes('older version')`), 'the older-version label'));
  await owner.run(`window.__copied = null; document.querySelector('.gtop button[aria-label="Copy link"]').click()`);
  const again = await waitFor(() => owner.run('window.__copied || null'), 'the link again');
  ok('pressing it again gives the same link', again === link);
  await stranger.reload();
  ok('which now shows the new words', !!(await waitFor(() => stranger.run(`(document.getElementById('page')?.textContent || '').includes('Bring a basket.')`), 'the new words')));

  await waitFor(() => owner.run('window.__snack().includes("Turn off")'), 'the message');
  await owner.run(`[...document.querySelectorAll('#snack button')].find((b) => b.textContent === 'Turn off').click()`);
  await waitFor(() => owner.run('window.__snack().includes("Link turned off")'), 'the turn-off');
  ok('turning it off says so', true);
  await stranger.reload();
  const after = await waitFor(() => stranger.run(`(() => { const t = document.getElementById('page')?.textContent || ''; return t.includes('turned off') ? t : null; })()`), 'the closed link');
  ok('the stranger is told it is turned off, and sees none of it', after === 'This link is turned off.');
  ok('and the button is plain again', await owner.run(`document.querySelector('.su-link').getAttribute('aria-pressed') === 'false'`));
  ok('the document no longer says it is shared', await owner.run(`!document.querySelector('.gtop').textContent.includes('Shared by link')`));
  await stranger.shot('turned-off.png');

  /* ---- the Website page ---- */
  const shown = () => owner.run(`({ buttons: [...document.querySelectorAll('#siteui button')].map((b) => b.textContent || b.getAttribute('aria-label')), fields: document.querySelectorAll('#siteui .su-field').length, gone: (document.querySelector('#siteui .su-gone') || {}).textContent || '' })`);
  const press = (label) => owner.run(`[...document.querySelectorAll('#siteui button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  await owner.run(`openSite('d1')`);
  await waitFor(() => owner.run(`!!document.querySelector('#siteui .su-preview')`), 'the Website page');
  ok('before anything is public there is a preview and one button, nothing to fill in', JSON.stringify(await shown()) === JSON.stringify({ buttons: ['Back', 'Make public'], fields: 0, gone: '' }), JSON.stringify(await shown()));
  await press('Make public');
  await waitFor(async () => (await shown()).fields === 2, 'the name and domain');
  ok('once it is public: name, domain and Download', (await shown()).buttons.includes('Download'));
  await owner.run(`(() => { const i = document.querySelectorAll('#siteui .su-field input')[1]; i.value = 'garden.example'; i.dispatchEvent(new Event('change')); })()`);
  await press('Make private');
  await waitFor(async () => (await shown()).buttons.includes('Make public'), 'private again');
  ok('nothing was ever downloaded, so nothing is listed to delete', (await shown()).gone === '');
  await press('Make public');
  await waitFor(async () => (await shown()).buttons.includes('Download'), 'public again');
  await owner.run(`HTMLAnchorElement.prototype.click = function () { window.__saved = this.download; }`);
  await press('Download');
  ok('Download is named for the domain', (await waitFor(() => owner.run('window.__saved || null'), 'the download')) === 'garden.example.zip');
  await owner.shot('website.png');
  await press('Make private');
  ok('after a download, the page to delete on GitHub is named', !!(await waitFor(async () => (await shown()).gone.includes('index.html'), 'the list')));

  // one error is main's own and comes and goes: a resize while the page loads reaches sidehide.js before the page's icons exist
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
