// passkey-door.mjs: a passkey in the desktop app, used in the person's browser. The app's page (at 127.0.0.1, with the desktop's own passkey-door.cjs behind it) and passkey.html (at localhost, with a virtual
// authenticator) in one headless Chrome, a relay on this computer.   node app/e2e/passkey-door.mjs   (SHOTS=<folder> keeps screenshots)
import { createRequire } from 'node:module';
import { start, waitFor, sleep } from './devices.mjs';
const { createPasskeyDoor } = createRequire(import.meta.url)('../../desktop/passkey-door.cjs');

const PW = 'nine patient otters'; let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' \u2014 ' + detail : '')); };
const S = await start(); let over = false;
try {
  const web = await S.device('about:blank', { name: 'the browser', width: 700 }), page = S.base.replace('127.0.0.1', 'localhost') + 'passkey.html', pressed = [];
  await S.cdp('WebAuthn.enable', {}, web.tab);
  await S.cdp('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } }, web.tab);
  let press = 'go';
  /** a desktop app: its page, and its own door */
  async function desktop(url, name) {
    const d = await S.device('about:blank', { name });
    await S.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_PASSKEY_AT=${JSON.stringify(S.relayUrl)};window.foldbaseHost={passkey:{ask:(a)=>new Promise((r)=>{window.__ask=a;window.__answer=r;}),cancel:()=>{window.__stop=true;}}};` }, d.tab);
    await S.cdp('Page.navigate', { url }, d.tab);
    const door = createPasskeyDoor({ page, openExternal: async (to) => {
      await S.cdp('Page.navigate', { url: 'about:blank' }, web.tab); await S.cdp('Page.navigate', { url: to }, web.tab);
      (async () => { const there = await waitFor('the figures in the browser', () => web.ev('document.getElementById("fig")?.innerText || ""')), app = await d.ev('document.getElementById("pkfig")?.innerText || ""'); pressed.push({ there, app, left: await web.ev('location.hash') });
        if (pressed.length === 1) { await web.shot('passkey-page'); await d.shot('passkey-app'); } await web.ev(`document.getElementById("${press}").click()`); })().catch((e) => { failed++; console.log('FAIL ' + e.message); });
    } });
    (async () => { while (!over) { try { const a = await d.ev('(() => { const a = window.__ask; window.__ask = null; return a || null; })()'); if (a) { const v = await door.ask(a); await d.ev(`window.__answer(${JSON.stringify(v)}); 1`); } } catch (e) { /* between pages */ } await sleep(100); } })();
    return d;
  }
  const first = async (d) => { await d.ready(); await d.ev('keepNow(true); 1'); await waitFor('the first screen', () => d.ev('!!document.getElementById("bhave")')); };
  const a = await desktop(S.base, 'the first Mac'); await S.begin(a); await a.note('alpha note'); const space = await a.ev('spaceLabel()');
  ok('Settings offers a passkey', (await a.ev('vAccess()')).includes('addAccountPasskey()'));
  await a.ev('(async () => { const C = await connections(true); await C.setPassword(' + JSON.stringify(PW) + '); await addAccountPasskey(); })()');
  ok('a passkey is made in the browser', /Passkey added/.test((await a.ev('window.__said')).join(' ')), (await a.ev('window.__said')).join(' | '));
  ok('both screens showed the same figures, and the address was cleared', pressed.length > 0 && pressed.every((p) => p.there === p.app && p.there.length === 4 && !p.left), JSON.stringify(pressed));

  // a second computer, nothing on it: the passkey alone
  const b = await desktop(S.base, 'the second Mac'); await first(b); await b.ev('document.getElementById("bhave").click()');
  await waitFor('the passkey button', () => b.ev('!!document.getElementById("bpasskey")?.offsetParent')); await b.shot('passkey-ways'); await b.ev('document.getElementById("bpasskey").click()');
  await b.sees('alpha note'); ok('the passkey opens the same Foldbase on another computer', (await b.ev('spaceLabel()')) === space); await b.shot('passkey-in');

  // a third, added by code: figures, and the passkey in place of the password
  await a.ev('closeM(); window.EODB_ADD_URL = null; addTypedOpen(); 1'); const url = await waitFor('the code', () => a.ev('window.EODB_ADD_URL'), 90000), c = await desktop(url, 'the third Mac');
  await waitFor('the passkey offered', () => c.ev('!!document.getElementById("secpk")')); await c.shot('passkey-merge'); await c.ev('document.getElementById("secpk").click()');
  const fig = await waitFor('six figures', () => c.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""')); await a.type('#addfig', fig);
  const said = await waitFor('the verdict', () => a.ev('document.getElementById("cxend") ? document.getElementById("sheet").innerText.replace(/\\n+/g, " / ") : ""'), 120000); ok('the figures and the passkey add a device', /It worked/.test(said), said); await c.sees('alpha note');

  // stopped in the browser
  press = 'no'; const e = await desktop(S.base, 'stopped'); await first(e); await e.ev('document.getElementById("bhave").click(); document.getElementById("bpasskey").click()');
  await waitFor('said so', () => e.ev('/No passkey opened/.test(document.body.innerText)')); ok('"I did not ask for this" opens nothing', !(await e.ev('!!document.getElementById("pkdoor")')));
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { over = true; await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
