// app-signin.mjs: the Android app's ways in are only those that stay in it: a Gmail app password, a recovery key (looked for in that Gmail when there is no
// relay), and Start (this device only). The browser keeps its own. Headless Chrome at phone size; the app's window.EODB_SHELL is stood in for, as config.js sets it.
//   node app/e2e/app-signin.mjs        (SHOTS=<folder> keeps pictures; skips without Chrome)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { host, browser, ok, done } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-signin-')), shots = process.env.SHOTS, web = await host();
// as android/web/config.js: phones nearby only, and the shell's radio
const SHELL = "window.EODB_ROUTES=['nearby:'];window.EODB_SHELL={kind:'android',onRadio(){}};";
const shown = `[...document.querySelectorAll('.bootcard button,.bootcard summary,.bootcard label.b')].filter((b)=>b.offsetParent!==null&&b.textContent.trim()).map((b)=>b.textContent.trim())`;
const press = (label) => `(()=>{const b=[...document.querySelectorAll('button')].find((x)=>x.textContent.trim()===${JSON.stringify(label)}&&x.offsetParent!==null);if(!b)return false;b.click();return true;})()`;
async function shot(b, name) { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const r = await b.cdp.send('Page.captureScreenshot', { format: 'png' }, b.s); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64')); }

try {
  for (const app of [true, false]) {
    const where = app ? 'Android app' : 'browser';
    const b = await browser(path.join(dir, where), { shape: 'phone' });
    if (app) await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: SHELL }, b.s);
    await b.go(`http://127.0.0.1:${web.port}/`);
    ok(`${where}: opens with nothing to choose`, await b.until('typeof D!=="undefined"&&!!D&&!!window.ENGINE&&typeof keepNow==="function"', 120000), b.errors.join(' / '));
    const signIn = async () => { b.run('keepNow(true)').catch(() => {}); return b.until('!!document.getElementById("bhave")', 20000); };   // "Sign in", as the page offers it
    ok(`${where}: the sign-in screen`, await signIn());
    const first = await b.run(shown);
    ok(`${where}: Start and "I already use Foldbase", nothing else`, JSON.stringify(first.filter((x) => x !== 'Back')) === JSON.stringify(['Start', 'I already use Foldbase']), JSON.stringify(first));
    await shot(b, `${where}-1-first`);
    await b.run(press('I already use Foldbase'));
    const ways = await b.run(shown);
    await shot(b, `${where}-2-ways`);
    if (app) {
      ok('Android app: only Google and Recovery key', JSON.stringify(ways.filter((x) => x !== 'Back')) === JSON.stringify(['Google', 'Recovery key']), JSON.stringify(ways));
      await b.run(press('Recovery key'));
      ok('Android app: a recovery key can be typed', await b.until('!!document.getElementById("rkin")', 5000));
      await b.run(`(()=>{const a=document.getElementById('rkin');a.value='FBRK-ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789';a.form.requestSubmit();})()`);
      ok('Android app: with no relay, the key is looked for in Gmail (app password)', await b.until('!!document.querySelector(".gcard #gkpass") && document.querySelector(".gcard h2").textContent==="Where it is kept"', 5000), await b.run('document.body.innerText.slice(-300)'));
      ok('Android app: the app password page says to come back', await b.run('document.querySelector(".gcard").innerText.includes("Come back here after")'));
      await shot(b, `${where}-3-key-gmail`);
      await b.run('document.querySelector(".gcard [data-x]").click()');
      await b.reload();   // back to the first screen, to start one and look at Settings
      await b.until('typeof keepNow==="function"', 60000); await signIn();
      await b.run(press('Start'));
      ok('Android app: Start opens a Foldbase on this device', await b.until('typeof D!=="undefined"&&!!D&&!UNSAVED&&!document.querySelector(".bootwrap")', 120000), await b.run('(UNSAVED)+" "+document.body.innerText.slice(0,300)'));
      ok('Android app: Logins offers no site sign-in (it would open another browser)', await b.run('!vLogins().includes("SIGN IN TO")&&!vLogins().includes("Another site")'));
      b.run('openFromAccount(null,true)').catch(() => {});
      await b.until('document.body.innerText.includes("Where is it kept?")', 5000);
      const kinds = await b.run(`[...document.querySelectorAll('button[data-k]')].map((x)=>x.textContent.trim()).filter(Boolean)`);
      ok('Android app: "Open one you already have" offers Google and Recovery key only', !kinds.some((k) => /Passkey|Microsoft|Dropbox/.test(k)) && kinds.includes('Google') && kinds.includes('Recovery key'), JSON.stringify(kinds));   // regex-ok: button labels in a test
      await shot(b, `${where}-4-open-one`);
    } else {
      for (const w of ['Google', 'Link from another device', 'Recovery key', 'More ways']) ok(`browser: still offers ${w}`, ways.includes(w), JSON.stringify(ways));
    }
    await b.close();
  }
} finally { web.close(); fs.rmSync(dir, { recursive: true, force: true }); }
done();
