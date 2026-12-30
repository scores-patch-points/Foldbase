// pair-typed.mjs: add a device by a code typed one way, in two browsers, a relay on this computer.   node app/e2e/pair-typed.mjs   (SHOTS=<folder> keeps screenshots)
import { start, waitFor } from './devices.mjs';

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' \u2014 ' + detail : '')); };
const S = await start();
try {
  const a = await S.device(S.base, { name: 'has the data' }); await S.begin(a); await a.note('alpha note'); const space = await a.ev('spaceLabel()');
  await a.ev('window.EODB_ADD_URL = null; addTypedOpen(); 1'); const url = await waitFor('the code to scan', () => a.ev('window.EODB_ADD_URL'), 90000);
  const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
  const b = await S.device(url, { name: 'new device', width: 390 });
  const figures = await waitFor('the six figures', () => b.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""'), 120000);
  ok('the new device shows six figures', figures.length === 6, at()); await b.shot('typed-new-device');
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
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
