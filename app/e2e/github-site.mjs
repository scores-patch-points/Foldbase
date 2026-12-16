// "Put it online", pressed the way a person presses it: from a public page in Foldbase to a website on their own GitHub Pages, with a GitHub of this
// computer's own (test/github-pages-standin.mjs) in place of github.com. The person's part is played in a second tab: signing up, the robot check, the
// code from their email, and approving on the key page. Everything else has to happen by itself.
//   node app/e2e/github-site.mjs      (SHOTS=<folder> keeps pictures; PATIENCE=6 on a loaded machine; CHROME=<path>; skips without a Chrome)
// The page is given a fetch that takes GitHub's addresses to the stand-in and refuses every other address, so nothing leaves this computer.
// It shows the pieces fit, nothing about github.com's real pages.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect } from './chrome.mjs';
import { startGithubPages, standInFor } from '../test/github-pages-standin.mjs';

if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const PATIENCE = Number(process.env.PATIENCE) || 1;
async function waitFor(fn, what, ms = 30000) {
  const end = Date.now() + ms * PATIENCE; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(120); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const shots = process.env.SHOTS;
const said = [];   // what Foldbase put in front of the person on the way, for the check at the end

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-github-site-'));
const gh = await startGithubPages();
gh.state.auto = true;
let app, chrome, cdp;
const errors = [];
try {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  chrome = await launch(dir, { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic'] });
  cdp = await connect(chrome.version.webSocketDebuggerUrl);
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });

  async function tab(context, url, before = '') {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: context });
    const session = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, session);
    if (before) { await cdp.send('Runtime.enable', {}, session); await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: before }, session); }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 2, mobile: true }, session);
    await cdp.send('Page.navigate', { url }, session);
    const run = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };
    const go = async (to) => { await run('window.__old = 1'); await cdp.send('Page.navigate', { url: to }, session); await waitFor(() => run('!window.__old && document.readyState === "complete"'), `the page ${to}`); };
    const shot = async (name) => { if (!shots) return; await mkdir(shots, { recursive: true }); await sleep(250); await writeFile(path.join(shots, name), Buffer.from((await cdp.send('Page.captureScreenshot', {}, session)).data, 'base64')); };
    return { run, go, shot, session, reload: () => cdp.send('Page.reload', {}, session) };
  }

  // in Foldbase's own tab: GitHub is the stand-in, nobody else answers, and a page that would open is noted instead
  const inTheApp = `
    ${standInFor}
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const address = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (address.origin === location.origin) return realFetch(input, init);
      const to = standInFor(${JSON.stringify(gh.url)}, address.href);
      return to ? realFetch(to, init) : Promise.reject(new TypeError('nothing else is reachable from a test: ' + address.href));
    };
    window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; };
    window.EODB_GITHUB_WAIT = { everyMs: 250 };`;

  /** one person on one device: a browser profile of their own, Foldbase in one tab and GitHub in the other */
  async function somebody({ account = '' } = {}) {
    const { browserContextId } = await cdp.send('Target.createBrowserContext');
    const me = await tab(browserContextId, `${origin}/`, inTheApp);
    const github = await tab(browserContextId, 'about:blank');
    if (account) {   // already signed in to GitHub in this browser
      await cdp.send('Network.enable', {}, github.session);
      await cdp.send('Network.setCookie', { name: 'standin_person', value: account, url: gh.url }, github.session);
    }
    const ready = () => waitFor(() => me.run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof siteOnline === "object"'), 'the app');
    await ready();
    const p = {
      me, github, ready,
      /** write a page and be on its Website page */
      async write() {
        await me.run(`(async () => {
          await act('doc+', { id: 'd1', ws: U.ws, title: 'Garden notes', kind: 'doc' });
          await act('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'We grow basil and mint.' });
          await act('cmt+', { doc: 'd1', id: 'c1', x: 'PRIVATE7f3a a comment' });
          await act('doc+', { id: 'd2', ws: U.ws, title: 'PRIVATE7f3a diary', kind: 'doc' });
          await act('blk+', { doc: 'd2', id: 'b2', t: 'p', x: 'PRIVATE7f3a the door code' });
          U.sel = 'doc:d1'; render(); })()`);
        await me.run(`openSite('d1')`);
        await waitFor(() => me.run(`!!document.querySelector('#siteui .su-preview')`), 'the Website page');
      },
      /** all the way to a public page with "Put it online" above it */
      async readyToPut() {
        await p.write();
        await p.press('Make public');
        await waitFor(() => me.run(`!!document.querySelector('#siteui .so-card button')`), 'Put it online');
      },
      async page() { const t = await me.run(`document.querySelector('#siteui')?.innerText || ''`); said.push(t); return t; },
      async press(label, where = '#siteui') {
        await waitFor(() => me.run(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(where)} + ' button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled); if (!b) return false; b.click(); return true; })()`), `the button “${label}”`);
      },
      async screen(name) {
        await cdp.send('Page.bringToFront', {}, me.session);
        try { await waitFor(() => me.run(`document.querySelector('#modal.on #sheet > .sodlg')?.dataset.screen === ${JSON.stringify(name)}`), `the screen “${name}”`); }
        catch (e) {
          const now = await me.run(`JSON.stringify({ sheet: document.getElementById('modal')?.classList.contains('on') ? document.getElementById('sheet')?.innerText.slice(0, 600) : null, snack: document.getElementById('snack')?.textContent || '', page: document.querySelector('#siteui')?.innerText.slice(0, 400) || '' })`);
          throw new Error(`${e.message}\n  showing: ${now}\n  GitHub was asked: ${gh.state.requests.slice(-10).map((r) => `${r.method} ${r.path}`).join(' | ')}\n  errors: ${errors.slice(-3).join(' | ')}`);
        }
        const t = await me.run(`document.querySelector('#sheet > .sodlg').innerText`); said.push(t); return t;
      },
      dialog: (label) => p.press(label, '#sheet > .sodlg'),
      unfold: () => me.run(`document.querySelector('#sheet > .sodlg details.so-more').open = true`),
      opened: () => waitFor(() => me.run(`window.__opened.shift() || null`), 'a page being opened'),
      bring: (key) => me.run(`(() => { const i = document.getElementById('so-code'); i.value = ${JSON.stringify(key)}; i.dispatchEvent(new Event('input')); })()`),
      async signUp(name) {
        await github.go(`${gh.url}/signup`);
        await p.fillSignup(name);
      },
      async fillSignup(name) {
        await github.run(`(() => { const f = document.querySelector('form'); f.email.value = ${JSON.stringify(`${name}@example.test`)}; f.password.value = 'a test password'; f.username.value = ${JSON.stringify(name)}; f.human.checked = true; window.__old = 1; f.requestSubmit(); })()`);
        await waitFor(() => github.run('!window.__old && document.readyState === "complete"'), 'GitHub answering');
      },
      async confirmEmail(name) {
        await github.run(`(() => { const f = document.querySelector('form'); f.code.value = ${JSON.stringify(gh.codeFor(name))}; window.__old = 1; f.requestSubmit(); })()`);
        await waitFor(() => github.run('!!document.getElementById("welcome")'), 'the account');
      },
      /** what the person does on GitHub's key page: the choice, the green button, the green button again, copy. `only` is the place picked under "Only select". */
      async approve(url, choice = 'all', only = '') {
        await github.go(standInFor(gh.url, url));
        await github.run(`(() => { document.querySelector('input[name=covers][value=${choice}]').checked = true; ${only ? `document.querySelector('input[name=only][value="${only}"]').checked = true;` : ''} window.__old = 1; document.querySelector('form').requestSubmit(); })()`);
        await waitFor(() => github.run('!window.__old && !!document.getElementById("confirm")'), 'the second green button');
        await github.run('document.getElementById("confirm").click()');
        return waitFor(() => github.run('document.getElementById("key")?.textContent || null'), 'the code');
      },
      /** the green button on GitHub's "new" page */
      async makeRoom(url) {
        await github.go(standInFor(gh.url, url));
        await github.run('document.getElementById("create").click()');
        await waitFor(() => github.run('!!document.getElementById("made")'), 'the place');
      },
    };
    return p;
  }
  const read = async (address) => { const r = await gh.fetch(address); return { status: r.status, text: await r.text() }; };

  /* ---- ana has never heard of GitHub ---- */
  const ana = await somebody();
  await ana.write();
  ok('before a page is public there is nothing about putting it online', !(await ana.page()).includes('Put it online'));
  await ana.press('Make public');
  await waitFor(() => ana.me.run(`!!document.querySelector('#siteui .so-card button')`), 'Put it online');
  ok('once a page is public there is a button: Put it online', (await ana.me.run(`document.querySelector('#siteui .so-card').innerText`)).trim() === 'Put it online');
  ok('connecting by hand, and Download, are under More', await ana.me.run(`(() => { const d = [...document.querySelectorAll('#siteui details.setmore')].find((d) => d.textContent.includes('Download')); return !!d && !d.open && d.textContent.includes('Connect'); })()`));
  ok('and there is one Download', await ana.me.run(`[...document.querySelectorAll('#siteui button')].filter((b) => b.textContent === 'Download').length === 1`));
  await ana.page();
  await ana.me.shot('01-website-page.png');

  await ana.press('Put it online');
  await ana.screen('start');
  await ana.me.shot('02-start.png');
  await ana.dialog('Get a free account');
  await ana.screen('signup');
  await ana.me.shot('03-get-an-account.png');
  await ana.dialog('Open GitHub');
  ok('it opens GitHub’s own sign-up page', (await ana.opened()) === 'https://github.com/signup');
  await ana.screen('allow');
  ok('and is already showing the next step when they come back', true);
  await ana.me.shot('04-let-it-in.png');

  await ana.signUp('octocat');
  ok('a name somebody has is GitHub’s to say, on its own page', (await ana.github.run('document.body.innerText')).includes('not available'));
  await ana.fillSignup('ana');
  ok('then GitHub asks for the code it emailed', (await ana.github.run('document.body.innerText')).includes('We sent a code'));
  await ana.confirmEmail('ana');

  await ana.dialog('Open GitHub');
  const keyUrl = await ana.opened(), asked = new URL(keyUrl);
  ok('the approval page is GitHub’s, opened with everything that can be filled in filled in', asked.origin === 'https://github.com' && asked.pathname === '/settings/personal-access-tokens/new' && asked.searchParams.get('contents') === 'write' && asked.searchParams.get('pages') === 'write' && asked.searchParams.get('administration') === 'write' && asked.searchParams.get('expires_in') === '90');
  const key = await ana.approve(keyUrl);
  ok('nothing has been made in her account before she brings the code back', gh.names('ana').length === 0);
  await ana.bring(key);
  ok('it ends on her address', (await ana.screen('live')).includes('ana.github.io/website'));
  await ana.me.shot('06-online.png');
  const home = 'https://ana.github.io/website/';
  let site = await read(home);
  ok('pasting the code was the last thing she did: her website is up', site.status === 200 && site.text.includes('We grow basil and mint.'));
  ok('it is in her account, in a place made for it', gh.names('ana').join() === 'website');
  ok('and switched on without her', !!gh.info('ana', 'website').pages);
  ok('nothing private went with it', !gh.everything('ana', 'website').includes('PRIVATE7f3a'));
  ok('nor her email address', !gh.everything('ana', 'website').includes('ana@example.test'));
  ok('nor the code', !gh.everything('ana', 'website').includes(key));

  ok('the code is not in the space’s log', !(await ana.me.run('JSON.stringify(LOG)')).includes(key));
  ok('it is kept with this device’s secrets', (await ana.me.run('ENGINE.hostingSecret()')).includes(key));
  await cdp.send('DOMStorage.enable', {}, ana.me.session);
  const stored = (await cdp.send('DOMStorage.getDOMStorageItems', { storageId: { securityOrigin: origin, isLocalStorage: true } }, ana.me.session)).entries;
  ok('and not in the browser’s plain storage', !stored.some(([k, v]) => k.includes(key) || v.includes(key)));

  await ana.me.run('closeM()');
  await waitFor(async () => (await ana.page()).includes('ana.github.io/website'), 'the address on the Website page');
  await waitFor(async () => (await ana.page()).includes('Live'), 'the Website page saying it is live');
  ok('afterwards it is an ordinary connected website: its address, Live, and Publish', (await ana.page()).includes('Publish') && !(await ana.page()).includes('Put it online'));
  ok('with nothing left for her to switch on by hand', !(await ana.me.run(`document.querySelector('#siteui').textContent`)).includes('Turn on Pages'));
  ok('her address is at the top of the page, a tap away', (await ana.me.run(`document.querySelector('#siteui .so-card a.so-addr')?.href`)) === 'https://ana.github.io/website/');
  await ana.me.shot('07-website-page-online.png');

  /* ---- she changes something ---- */
  await ana.me.run(`(async () => { await act('blk+', { doc: 'd1', id: 'b3', t: 'p', x: 'Bring a basket.', after: 'b1' }); })()`);
  await ana.me.run(`openSite('d1')`);
  await sleep(600);
  ok('writing is not sent until she says so', !(await read(home)).text.includes('basket'));
  await ana.press('Publish changes');
  await ana.press('Publish');
  await waitFor(async () => (await read(home)).text.includes('Bring a basket.'), 'the change on the website');
  ok('publishing a change needs nothing from GitHub’s pages', (await ana.me.run('window.__opened.length')) === 0);

  /* ---- she comes back another day ---- */
  await ana.me.reload();
  await sleep(800);
  await ana.ready();
  await ana.me.run(`openSite('d1')`);
  await waitFor(async () => (await ana.page()).includes('ana.github.io/website'), 'the address after a reload');
  ok('after a reload Foldbase still knows her website', !(await ana.page()).includes('Put it online'));

  /* ---- the approval runs out ---- */
  gh.revoke(key);
  await ana.press('Publish');
  await waitFor(() => ana.me.run(`[...document.querySelectorAll('#siteui button')].some((b) => b.textContent === 'Let Foldbase in again')`), 'Let Foldbase in again');
  ok('when the code has run out there is one button for it, and not GitHub’s word for the problem', !(await ana.page()).toLowerCase().includes('token'));
  await ana.press('Let Foldbase in again');
  ok('the second time she lets it into her website and nothing else', (await ana.screen('again')).includes('Only select'));
  await ana.me.shot('08-let-it-in-again.png');
  await ana.dialog('Open GitHub');
  const second = await ana.approve(await ana.opened(), 'some', 'website');
  await ana.me.run(`(async () => { await act('blk+', { doc: 'd1', id: 'b4', t: 'p', x: 'Open on Sundays.', after: 'b1' }); })()`);
  await ana.me.run(`sitePublic('d1')`);
  await ana.bring(second);
  await ana.screen('live');
  ok('and it carries on, in the same place', gh.names('ana').join() === 'website' && (await read(home)).text.includes('Open on Sundays.'));
  await ana.me.run('closeM()');

  /* ---- the same person on her phone ---- */
  const phone = await somebody({ account: 'ana' });
  await phone.readyToPut();
  await phone.press('Put it online');
  await phone.screen('start');
  await phone.dialog('I have an account');
  await phone.screen('narrow');
  await phone.unfold();
  await phone.dialog('My GitHub account is empty');
  await phone.screen('allow');
  await phone.dialog('Open GitHub');
  const before = JSON.stringify(gh.files('ana', 'website'));
  await phone.bring(await phone.approve(await phone.opened()));
  ok('another device finds the website she has and asks whether it is this one', (await phone.screen('which')).includes('Is this the same website?'));
  await phone.me.shot('09-same-website.png');
  ok('having changed nothing yet', JSON.stringify(gh.files('ana', 'website')) === before);
  await phone.dialog('No, make another');
  ok('“No, make another” gives her a second one', (await phone.screen('live')).includes('ana.github.io/website-2'));
  ok('and the first is untouched', JSON.stringify(gh.files('ana', 'website')) === before);

  /* ---- ben has had a GitHub account for years ---- */
  gh.person('ben');
  const blog = gh.place('ben', 'ben.github.io', { 'index.html': 'ten years of my blog' }, { online: true });
  gh.place('ben', 'thesis', { 'chapter.txt': 'years of work' }, { private: true });
  const asWas = JSON.stringify([[...blog.refs], [...blog.objects], [...gh.info('ben', 'thesis').objects]]);
  const ben = await somebody({ account: 'ben' });
  await ben.readyToPut();
  await ben.press('Put it online');
  await ben.screen('start');
  await ben.dialog('I have an account');
  const narrow = await ben.screen('narrow');
  ok('somebody with an account is asked to let Foldbase into one place only', narrow.includes('Only select') && narrow.includes('Make room'));
  await ben.unfold();
  ok('and what that allows is said plainly for whoever looks', (await ben.me.run(`document.querySelector('#sheet details.so-more').innerText`)).includes('nothing else of yours on GitHub'));
  await ben.me.shot('10-one-place-only.png');
  await ben.dialog('Make room');
  const roomUrl = await ben.opened();
  ok('Make room is GitHub’s own page with the name filled in', roomUrl === 'https://github.com/new?name=website&visibility=public');
  await ben.makeRoom(roomUrl);
  await ben.dialog('Open GitHub');
  await ben.bring(await ben.approve(await ben.opened(), 'some', 'website'));
  const benLive = await ben.screen('live');
  ok('he is told the website he already had was left alone', benLive.includes('You already had a website at ben.github.io') && benLive.includes('hasn’t been touched'));
  ok('and it was, and so was his other work', JSON.stringify([[...blog.refs], [...blog.objects], [...gh.info('ben', 'thesis').objects]]) === asWas && (await read('https://ben.github.io/')).text === 'ten years of my blog');
  ok('the new one is beside it', (await read('https://ben.github.io/website/')).text.includes('We grow basil and mint.'));
  await ben.me.shot('11-already-had-one.png');

  /* ---- cal pastes the wrong thing, has not confirmed an email, then forgets to choose All ---- */
  const cal = await somebody();
  await cal.readyToPut();
  await cal.press('Put it online');
  await cal.screen('start');
  await cal.dialog('Get a free account');
  await cal.screen('signup');
  await cal.dialog('Open GitHub');
  await cal.opened();
  await cal.screen('allow');
  await cal.bring('this is not the code at all, it is a sentence');
  ok('something that is not the code is said so, where they typed it', (await cal.me.run(`document.getElementById('so-say').textContent`)).includes('That isn’t the code'));
  await cal.bring(`github_pat_${'x'.repeat(22)}_${'y'.repeat(59)}`);
  await cal.screen('badkey');
  ok('a code GitHub does not know is called that', true);
  await cal.dialog('Try again');
  await cal.screen('allow');
  await cal.signUp('cal');
  await cal.dialog('Open GitHub');
  const calUrl = await cal.opened();
  await cal.github.go(standInFor(gh.url, calUrl));
  ok('with the email not confirmed, GitHub’s own page asks for that before it gives a code', (await cal.github.run('document.body.innerText')).includes('Verify your email'));
  await cal.signUp('calvin');
  await cal.confirmEmail('calvin');
  await cal.bring(await cal.approve(calUrl, 'public'));
  const denied = await cal.screen('denied');
  ok('they did not choose All: the screen says what to check', denied.includes('The right choice was made') && denied.includes('Your email is confirmed'));
  ok('and GitHub’s own wording is behind Details, not on the screen', denied.includes('Details') && !denied.toLowerCase().includes('personal access'));
  await cal.me.shot('12-didnt-let-in.png');
  ok('nothing was made', gh.names('calvin').length === 0);
  await cal.dialog('Do the GitHub step again');
  await cal.screen('allow');
  await cal.dialog('Open GitHub');
  await cal.bring(await cal.approve(await cal.opened()));
  await cal.screen('live');
  ok('doing it again, with All, finishes', (await read('https://calvin.github.io/website/')).text.includes('We grow basil and mint.'));

  /* ---- dee's approval does not reach "make a new place": one press on GitHub ---- */
  const dee = await somebody();
  gh.state.mayCreate = false;
  await dee.readyToPut();
  await dee.press('Put it online');
  await dee.screen('start');
  await dee.dialog('Get a free account');
  await dee.screen('signup');
  await dee.dialog('Open GitHub');
  await dee.opened();
  await dee.signUp('dee');
  await dee.confirmEmail('dee');
  await dee.screen('allow');
  await dee.dialog('Open GitHub');
  await dee.bring(await dee.approve(await dee.opened()));
  await dee.screen('denied');
  await dee.dialog('Make room myself');
  ok('the other way through is one press on GitHub', (await dee.screen('make')).includes('website'));
  await dee.me.shot('13-one-press.png');
  await dee.dialog('Open GitHub');
  const newUrl = await dee.opened();
  await sleep(1500);
  ok('until they have pressed it, nothing else happens', gh.names('dee').length === 0 && (await dee.me.run(`document.querySelector('#sheet > .sodlg').dataset.screen`)) === 'make');
  await dee.makeRoom(newUrl);
  await dee.screen('live');
  ok('then Foldbase carries on by itself', (await read('https://dee.github.io/website/')).text.includes('We grow basil and mint.'));
  gh.state.mayCreate = true;

  /* ---- fay: GitHub cannot build it, and then is slow ---- */
  gh.person('fay');
  const fay = await somebody({ account: 'fay' });
  gh.state.failBuild = true;
  await fay.readyToPut();
  await fay.me.run(`window.EODB_GITHUB_WAIT = { everyMs: 80, forMs: 120000 * ${PATIENCE} }`);
  await fay.press('Put it online');
  await fay.screen('start');
  await fay.dialog('I have an account');
  await fay.screen('narrow');
  await fay.unfold();
  await fay.dialog('My GitHub account is empty');
  await fay.screen('allow');
  await fay.bring(gh.key('fay'));
  ok('if GitHub cannot build it, that is said, not waited out', (await fay.screen('failed')).includes('GitHub couldn’t put it up'));
  gh.state.failBuild = false;
  gh.state.auto = false;
  await fay.me.run(`window.EODB_GITHUB_WAIT = { everyMs: 100, forMs: 900 }`);
  await fay.dialog('Try again');
  ok('if GitHub is slow to show it, that is what is said, with the address it will have', (await fay.screen('slow')).includes('fay.github.io/website'));
  await fay.me.shot('14-almost.png');
  await fay.dialog('Check again');
  await waitFor(() => fay.me.run(`document.getElementById('so-say')?.textContent.includes('Not up yet')`), 'not yet');
  gh.build();
  await fay.dialog('Check again');
  await fay.screen('live');
  ok('and Check again finds it once it is', true);
  await fay.me.run('closeM()');

  /* ---- gil closes the box and does something else ---- */
  gh.person('gil');
  const gil = await somebody({ account: 'gil' });
  await gil.readyToPut();
  await gil.press('Put it online');
  await gil.screen('start');
  await gil.dialog('I have an account');
  await gil.screen('narrow');
  await gil.unfold();
  await gil.dialog('My GitHub account is empty');
  await gil.screen('allow');
  await gil.bring(gh.key('gil'));
  await waitFor(() => gil.me.run(`document.querySelector('#sheet > .sodlg li.now')?.dataset.step === 'wait'`), 'the waiting step');
  await gil.me.shot('05-putting-it-online.png');
  await gil.dialog('Close');
  ok('closed while GitHub works, the page says it is still going', (await gil.me.run(`document.querySelector('#siteui .so-card')?.innerText || ''`)).includes('Putting it online'));
  gh.build();
  await waitFor(() => gil.me.run(`(document.getElementById('snack')?.textContent || '').includes('Your website is online')`), 'the message');
  ok('and says so when it is up, without opening anything over what they are doing', await gil.me.run(`!document.querySelector('#modal.on')`));

  /* ---- gil disconnects ---- */
  await gil.me.run(`window.confirm = () => true; openSite('d1')`);
  await gil.press('Disconnect GitHub');
  await waitFor(() => gil.me.run(`document.querySelector('#siteui .so-card button')?.textContent === 'Put it online'`), 'Put it online again');
  const askedSoFar = gh.state.requests.length;
  await gil.press('Put it online');
  const after = await waitFor(() => gil.me.run(`document.querySelector('#modal.on #sheet > .sodlg')?.dataset.screen || null`), 'a screen');
  await sleep(1500);
  ok('after Disconnect, Put it online asks him again: the code went with it', after === 'start' && gh.state.requests.length === askedSoFar, `${after}, ${gh.state.requests.length - askedSoFar} requests to GitHub`);
  await gil.me.run('closeM()');

  /* ---- hal's phone closes the tab while the website is being switched on ---- */
  gh.person('hal');
  gh.state.auto = true;
  let halfway = false;
  gh.state.before = (method, path) => (method === 'POST' && path === '/repos/hal/website/pages' ? new Promise(() => { halfway = true; }) : null);
  const hal = await somebody({ account: 'hal' });
  await hal.readyToPut();
  await hal.press('Put it online');
  await hal.screen('start');
  await hal.dialog('I have an account');
  await hal.screen('narrow');
  await hal.unfold();
  await hal.dialog('My GitHub account is empty');
  await hal.screen('allow');
  await hal.bring(gh.key('hal'));
  await waitFor(() => halfway, 'the moment before it is switched on');
  await hal.me.reload();
  gh.state.before = null;
  await sleep(800);
  await hal.ready();
  await hal.me.run(`openSite('d1')`);
  const back = await waitFor(() => hal.me.run(`document.querySelector('#siteui .so-card button')?.textContent === 'Put it online'`), 'Put it online after the reload').then(() => true, () => false);
  ok('closed halfway, he comes back to Put it online and not to a website that will never appear', back);
  await hal.press('Put it online');
  ok('and one press finishes it, without going back to GitHub’s pages', (await hal.screen('live')).includes('hal.github.io/website') && (await hal.me.run('window.__opened.length')) === 0);

  /* ---- what Foldbase said on the way, all of it ---- */
  const words = said.join('\n').toLowerCase();
  for (const w of ['repo', 'branch', 'token', 'commit', 'dns']) ok(`nobody was shown the word “${w}”`, !words.includes(w), words.includes(w) ? words.slice(Math.max(0, words.indexOf(w) - 120), words.indexOf(w) + 120) : '');

  // one error is main's own and comes and goes: a resize while the page loads reaches sidehide.js before the page's icons exist
  const mine = errors.filter((e) => !(String(e).includes('ic is not defined') && String(e).includes('applySide')));
  ok('no page threw', mine.length === 0, mine.slice(0, 3).join(' | '));
} catch (e) {
  ok('the run finished', false, e.stack || e.message);
} finally {
  cdp?.close(); chrome?.process.kill(); app?.kill();
  await gh.close();
  await sleep(300);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
