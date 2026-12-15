'use strict';
// The Electron half of cloud-claim-desktop.mjs: the real app page in a hidden window with the real preload, the real claim-run.cjs behind it pointed
// at stand-ins, and this script as the person: it presses the buttons a person would press, on My cloud and on the stand-in pages. It keeps its
// profile in a folder of its own and takes no single-instance lock, so a Foldbase the owner has open is left alone.
const { app, BrowserWindow, WebContentsView, session, ipcMain, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const cfg = JSON.parse(process.env.CLAIM_E2E);
app.setPath('userData', cfg.userData);
app.commandLine.appendSwitch('use-mock-keychain');   // a test never asks for, or writes to, the owner's keychain
if (app.dock) app.dock.hide();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { try { const v = await fn(); if (v) return v; } catch { /* between two pages */ } await sleep(100); } throw new Error(`never happened: ${what}`); };
const report = { turns: [], asked: [], boxes: [], outside: [], stage: '', why: '' };

app.whenReady().then(async () => {
  const { createCloud } = require('../../desktop/claim-run.cjs');
  createCloud({ app, session, shell: { openExternal: (url) => { report.outside.push(url); } }, WebContentsView, standin: cfg.standin }).register(ipcMain, { from: (e) => BrowserWindow.fromWebContents(e.sender), own: (url) => url.startsWith(`${cfg.origin}/`) });
  const win = new BrowserWindow({ show: false, width: 1100, height: 900, webPreferences: { preload: path.join(__dirname, '..', '..', 'desktop', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  const page = (code) => win.webContents.executeJavaScript(code, true);
  const press = (selector) => until(`a button ${selector}`, () => page(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (e) e.click(); return !!e; })()`));
  // the pages laid over My cloud are found the way anyone could find them: every page in the app that is not the app's own
  const viewAt = (start) => until(`a page at ${start}`, () => webContents.getAllWebContents().find((c) => c !== win.webContents && c.getURL().startsWith(start)));
  const on = (contents, code) => contents.executeJavaScript(code, true);
  const signIn = async (contents) => { await until('the mail sign-in form', () => on(contents, `!!document.querySelector('[type=password]')`)); await on(contents, `document.querySelector('[type=email]').value = ${JSON.stringify(cfg.email)}; document.querySelector('[type=password]').value = ${JSON.stringify(cfg.password)}; document.querySelector('form button').click(); true`); };
  const signUp = async () => {
    const claim = await viewAt(`${cfg.dash}/claim-preview`);
    await until('the sign-up form', () => on(claim, `!!document.querySelector('[type=password]') && !!document.querySelector('iframe')`));
    const frame = await until('the human check', () => claim.mainFrame.framesInSubtree.find((f) => f.url.startsWith(cfg.check)));
    await until('its button', () => frame.executeJavaScript(`!!document.querySelector('button')`));
    await frame.executeJavaScript(`document.querySelector('button').click(); true`, true);
    await until('the check passed', () => on(claim, `!!document.querySelector('[name=cf-turnstile-response]').value`));
    await on(claim, `document.querySelector('[type=email]').value = 'half typed'; document.querySelector('a[target=_blank]').click(); true`);   // the terms, part way through
    await until('the terms went to the person\'s own browser', () => report.outside.length);
    report.formKept = await on(claim, `document.querySelector('[type=email]').value === 'half typed'`);
    await press('[data-side="claim"]');   // pressed with a form on the page: nothing is reloaded over it
    await sleep(500);
    report.formKept = report.formKept && await on(claim, `document.querySelector('[type=email]').value === 'half typed'`);
    await on(claim, `document.querySelector('[type=email]').value = ''; true`);
    await on(claim, `document.querySelector('[type=email]').value ||= ${JSON.stringify(cfg.email)}; document.querySelector('[type=password]').value = ${JSON.stringify(cfg.password)}; document.querySelector('form button').click(); true`);
  };
  const takeAccount = async () => { const claim = await viewAt(`${cfg.dash}/claim-preview`); await until('the claim button', () => on(claim, `!!document.querySelector('form[action="/claim"] button')`)); await on(claim, `document.querySelector('form[action="/claim"] button').click(); true`); };
  // a picture of a hidden page may never come: it is waited for briefly, and the run does not depend on it
  const shot = async (name, contents) => { if (!cfg.shots) return; await sleep(400); const image = await Promise.race([contents.capturePage().catch(() => null), sleep(3000).then(() => null)]); if (image && !image.isEmpty()) fs.writeFileSync(path.join(cfg.shots, `${name}.png`), image.toPNG()); };

  win.webContents.on('console-message', (event) => { if (event.level === 'error' && !String(event.message).includes('Failed to load resource')) console.log(`  page: ${String(event.message).slice(0, 200)}`); });
  try {
    await win.loadURL(`${cfg.origin}/index.html`);
    await until('the app has started', () => page(`typeof ENGINE !== 'undefined' && !!ENGINE && typeof D !== 'undefined' && !!D`));
    await page(`window.__seen = []; window.foldbaseHost.cloud.subscribe((s) => window.__seen.push(s)); U.sel = 'cloud'; render(); true`);
    await until('My cloud offers the one button', () => page(`!!document.querySelector('[onclick="cloudDeskStart()"]')`));
    report.noCommand = await page(`!document.getElementById('cloudcmd') && !document.getElementById('cloudcode')`);
    await shot('1-before', win.webContents);
    await press('[onclick="cloudDeskStart()"]');

    let last = '', typedMail = false, state = null;
    for (const began = Date.now(); ;) {
      if (Date.now() - began > 60_000) throw new Error(`the claim did not end; the last turn was "${last}", it stood at ${JSON.stringify(state)}, the page showed ${await page(`U.sel + ' / ' + (document.getElementById('main')?.innerText || '').slice(0, 200)`)}`);
      await sleep(100);
      state = await page('window.foldbaseHost.cloud.state()');
      if (!state) continue;
      if (state.stage === 'done' || state.stage === 'stopped') { report.stage = state.stage; report.why = state.why; break; }
      if (state.ask && !report.asked.length) {
        report.asked.push(state.ask);
        await shot('3-asked', win.webContents);
        await press('[data-answer="yes"]');
      }
      const turn = state.stage === 'claiming' ? await page(`document.querySelector('[data-turn]')?.dataset.turn || ''`) : '';
      if (turn && turn !== last) {
        last = turn; report.turns.push(turn);
        console.log(`  YOUR TURN on My cloud: ${turn}`);
        if (turn === 'mail-sign-in') await signIn(await viewAt(cfg.mail));
        if (turn === 'sign-up') {
          // the box on the page, and the view the app laid over it
          const box = await until('the box is drawn', () => page(`(() => { const r = document.getElementById('cloudclaimview')?.getBoundingClientRect(); return r && r.height > 100 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`));
          const laid = await until('a view is laid over it', () => win.contentView.children.find((v) => v.getVisible() && v.webContents?.getURL().startsWith(cfg.dash)));
          report.boxes.push({ box, view: laid.getBounds(), inside: await page(`[window.innerWidth, window.innerHeight]`) });
          await shot('2-signup-screen', win.webContents);
          await shot('2-signup-page', laid.webContents);
          await signUp();
        }
        if (turn === 'open-it-yourself') {
          // no mail is read: the person goes to their mail in the app's view, opens Cloudflare's message and presses its link
          await press('[data-side="mail"]');
          await until('the address box', () => page(`!!document.getElementById('cloudmail')`));
          await page(`const i = document.getElementById('cloudmail'); i.value = ${JSON.stringify(cfg.mail)}; i.dispatchEvent(new Event('input')); window.cloudDeskGo(); true`);
          typedMail = true;
          const mail = await viewAt(cfg.mail);
          await signIn(mail);
          await until('the inbox', () => on(mail, `!!document.querySelector('[data-row]')`));
          await on(mail, `[...document.querySelectorAll('[data-open]')].find((a) => a.textContent === 'Verify your email address').click(); true`);
          await until('the message', () => on(mail, `!!document.querySelector('[data-body] a')`));
          await on(mail, `document.querySelector('[data-body] a').click(); true`);
          await until('the link opened beside the claim', () => webContents.getAllWebContents().find((c) => c.getURL().startsWith(`${cfg.dash}/email-verification`)));
          await press('[data-side="claim"]');
          await press('[data-side="claim"]');   // pressed again, having wandered off the claim link: back to it
          await takeAccount();
        }
        if (turn === 'claim' && !typedMail) await takeAccount();
      }
    }
    await until('the card is gone', () => page(`!document.getElementById('cloudclaimview')`));
    report.viewsLeft = win.contentView.children.length;
    report.connected = await page(`ENGINE.inboxAccounts().use.map((a) => a.server)`);
    // what must never hold the claim link or a confirmation link: what the page was told, its own storage, and the space's log
    report.kept = await page(`JSON.stringify([window.__seen, { ...localStorage }, LOG, D, document.body.innerHTML])`);
    await shot('4-after', win.webContents);
  } catch (e) { report.error = String(e && e.message || e); await shot('failed', win.webContents).catch(() => {}); }
  fs.writeFileSync(cfg.report, JSON.stringify(report));
  app.exit(report.error ? 1 : 0);
});
app.on('window-all-closed', () => {});
