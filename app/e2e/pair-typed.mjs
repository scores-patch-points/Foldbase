// pair-typed.mjs: add a device by a code typed one way, in two browsers, a relay on this computer.   node app/e2e/pair-typed.mjs   (SHOTS=<folder> keeps screenshots)
import { start, waitFor } from './devices.mjs';

const PW = 'nine patient otters'; let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' \u2014 ' + detail : '')); };
const S = await start();
try {
  const a = await S.device(S.base, { name: 'has the data' }); await S.begin(a); await a.note('alpha note'); const space = await a.ev('spaceLabel()');
  await a.ev('window.EODB_ADD_URL = null; addTypedOpen(); 1'); await a.type('#sec1, #sec2', PW, PW); const url = await waitFor('the code to scan', () => a.ev('window.EODB_ADD_URL'), 90000);
  const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
  const b = await S.device(url, { name: 'new device', width: 390 });
  const asks = (d) => waitFor('the password asked on ' + d.name, () => d.ev('!!document.getElementById("sec1")'), 120000), shown = (d) => d.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""');
  await asks(b);
  // saving the password is made slow here (typed in: 1.5 s), so a page that starts again without waiting for it asks for the password a second time and never shows the note
  await b.ev('window.EODB_STAY = { ...EODB_STAY, keep: ((k) => async (...x) => { await new Promise((r) => setTimeout(r, 1500)); return k(...x); })(EODB_STAY.keep) }; 1');
  ok('no figures before signing in there', (await shown(b)) === ''); await b.shot('typed-proof'); await b.type('#sec1', PW);
  const figures = await waitFor('the six figures', () => b.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""'), 120000);
  ok('the new device shows six figures', figures.length === 6, at()); ok('and nothing else', await b.ev('(() => { const e = document.elementFromPoint(20, innerHeight - 20); return !!document.getElementById("addcover") && !e.closest("#main, #side, nav"); })()')); await b.shot('typed-new-device');
  const t1 = Date.now(); await a.shot('typed-mine');
  await a.ev(`document.getElementById('addfig').value = ${JSON.stringify(figures)}; document.getElementById('addform').requestSubmit(); 1`);
  const said = await waitFor('the verdict', () => a.ev('document.getElementById("cxend") ? document.getElementById("sheet").innerText.replace(/\\n+/g, " / ") : ""'), 180000);
  ok('my device says it worked', /It worked/.test(said), said + ' \u2014 ' + ((Date.now() - t1) / 1000).toFixed(1) + 's after Confirm');
  await waitFor('the note on the new device', async () => (await b.ev('typeof ENGINE !== "undefined" && !!ENGINE && ENGINE.view().some((e) => e.body && e.body.title === "alpha note")')), 120000);
  ok('the new device opens with the note, under the same name', (await b.ev('spaceLabel()')) === space, at() + ' from scan'); await b.shot('typed-new-after');

  // a device that already has its own things: they go into the one it is added to, and it is left with one
  const c = await S.device(S.base, { name: 'used device', width: 390 }); await S.begin(c); await c.note('beta note');
  await a.ev('closeM(); window.EODB_ADD_URL = null; addTypedOpen(); 1'); const url2 = await waitFor('a second code', () => a.ev('window.EODB_ADD_URL'), 90000);
  await S.cdp('Page.navigate', { url: 'about:blank' }, c.tab); await S.cdp('Page.navigate', { url: url2 }, c.tab);
  await asks(c); await c.type('#sec1', PW);
  const fig2 = await waitFor('six figures on the used device', () => c.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""'), 120000);
  await a.ev(`document.getElementById('addfig').value = ${JSON.stringify(fig2)}; document.getElementById('addform').requestSubmit(); 1`);
  await a.sees('beta note', 180000); ok('what the used device had is on my device', true);
  await waitFor('the used device opens the one it was added to', () => c.ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && spaceLabel() === ' + JSON.stringify(space)), 120000);
  await c.sees('beta note'); await c.sees('alpha note'); ok('and has both notes', true);
  const card = await c.ev('(() => { const d = document.createElement("div"); d.innerHTML = spacesCard(); return d.innerText; })()');
  ok('and shows no other Foldbase', !/Also on this device|Shared with you/i.test(card), card.replace(/\n+/g, ' / '));
  ok('a device that was empty shows no other either', !/Also on this device|Shared with you/i.test(await b.ev('(() => { const d = document.createElement("div"); d.innerHTML = spacesCard(); return d.innerText; })()')));
  await c.shot('typed-used-after');
  const extra = await b.ev('localStorage.setItem("eodb-spaces", JSON.stringify([...listSpaces(), "An older one"])); spacesCard()');
  ok('an added device can bring an older one in', extra.includes('Bring into this one'));

  // the wrong password is refused by the device that has the data, though the figures were right; then wrong figures
  ok('the device that was added is locked with the Foldbase password', (await b.ev(`EODB_CHECKPW(${JSON.stringify(PW)})`)) === true && (await b.ev('EODB_CHECKPW("other words here")')) === false);
  const before = await a.ev('ENGINE.devices().length');
  await a.ev('closeM(); window.EODB_ADD_URL = null; addTypedOpen(); 1'); const url3 = await waitFor('a third code', () => a.ev('window.EODB_ADD_URL'), 90000);
  const e = await S.device(url3, { name: 'not signed in', width: 390 }); await asks(e); await e.type('#sec1', 'seven loud herons'); const fig3 = await waitFor('its figures', () => shown(e), 60000);
  await a.type('#addfig', fig3); await waitFor('the password refused', () => e.ev('/That is not your Foldbase password/.test(document.body.innerText)'), 60000); ok('the right figures with the wrong password let nothing in', !(await e.ev('typeof ENGINE !== "undefined" && !!ENGINE && ENGINE.view().some((x) => x.body && x.body.title === "alpha note")')) && (await a.ev('ENGINE.devices().length')) === before);
  await e.shot('typed-wrong-login'); await e.ev('document.getElementById("seccancel").click()'); await waitFor('my device says so', () => a.ev('/Stopped on the new device/.test(document.getElementById("cxend")?.innerText || "")'), 60000); ok('and my device says it was stopped', true);
  await a.ev('closeM(); window.EODB_ADD_URL = null; addTypedOpen(); 1'); const url4 = await waitFor('a fourth code', () => a.ev('window.EODB_ADD_URL'), 90000);
  await S.cdp('Page.navigate', { url: 'about:blank' }, e.tab); await S.cdp('Page.navigate', { url: url4 }, e.tab); await asks(e); await e.type('#sec1', PW); const fig4 = await waitFor('figures', () => shown(e), 60000);
  await a.type('#addfig', String((Number(fig4) + 1) % 1000000).padStart(6, '0')); await waitFor('the wrong figures refused', () => a.ev('/does not match/.test(document.getElementById("cxend")?.innerText || "")'), 60000);
  ok('the right password with the wrong figures lets nothing in', (await a.ev('ENGINE.devices().length')) === before);
  // the new device's page is reloaded while its figures are up: it says so, and mine does not wait on it
  await a.ev('closeM(); window.EODB_ADD_URL = null; addTypedOpen(); 1'); const url5 = await waitFor('a fifth code', () => a.ev('window.EODB_ADD_URL'), 90000);
  await S.cdp('Page.navigate', { url: 'about:blank' }, e.tab); await S.cdp('Page.navigate', { url: url5 }, e.tab); await asks(e); await e.type('#sec1', PW); const fig5 = await waitFor('figures', () => shown(e), 60000);
  await e.reload(); await waitFor('the reload said', () => e.ev('/This page was reloaded/.test(document.getElementById("sheet").innerText)'), 60000); ok('a reload says to scan again', !(await e.ev('!!document.getElementById("addcover")'))); await e.shot('typed-reloaded');
  const t5 = Date.now(); await a.type('#addfig', fig5); await waitFor('mine says it has gone', () => a.ev('/has gone. Make a new code/.test(document.getElementById("cxend")?.innerText || "")'), 90000); ok('and mine says it has gone', Date.now() - t5 < 60000, ((Date.now() - t5) / 1000).toFixed(0) + 's');
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
