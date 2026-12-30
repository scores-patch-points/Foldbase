// device-names.mjs: two linked devices tell each other their own names and what they are, in two browsers.   node app/e2e/device-names.mjs   (SHOTS=<folder> keeps screenshots)
import { start, waitFor } from './devices.mjs';
const PW = 'nine patient otters'; let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
const S = await start(), names = (d) => d.ev('(() => { const x = document.createElement("div"); x.innerHTML = vDevices(); document.body.append(x); const t = x.innerText; x.remove(); return t; })()');
try {
  const a = await S.device(S.base, { name: 'first' }); await S.begin(a); await a.note('a note'); await a.ev('localStorage.setItem("eodb-device-name", "Studio Mac"); 1');
  await a.ev('window.EODB_ADD_URL = null; addTypedOpen(); 1'); await a.type('#sec1, #sec2', PW, PW); const url = await waitFor('the code', () => a.ev('window.EODB_ADD_URL'), 90000);
  const b = await S.device(url, { name: 'second', width: 390 }); await b.type('#sec1', PW); const fig = await waitFor('figures', () => b.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""'), 60000);
  await a.type('#addfig', fig); await waitFor('it worked', () => a.ev('/It worked/.test(document.getElementById("sheet").innerText)'), 90000); await b.ready();
  await waitFor('the second in one Foldbase with the first', async () => (await b.ev('ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 60000);
  await a.ev('tellDevice(); 1'); await b.ev('tellDevice(); 1');
  await waitFor('the name of the first at the second', async () => { await b.ev('ENGINE.syncOnce().then(() => 1)'); return (await names(b)).includes('Studio Mac'); }, 60000); ok('the second shows the first by its own name', true);
  await waitFor('the second at the first', async () => { await a.ev('ENGINE.syncOnce().then(() => 1)'); return / on (macOS|Linux|Windows)/.test((await names(a)).split('DEVICES WITH ACCESS')[1]); }, 60000); ok('and the first shows the second', true, (await names(a)).split('DEVICES WITH ACCESS')[1].replace(/\n+/g, ' / '));
  await a.ev('closeM(); U.setsec = "profile"; goSection("profile"); [...document.querySelectorAll(".gt")].find((x) => x.innerText === "NAMES")?.scrollIntoView(); 1'); await a.shot('names');
  await b.ev('setTell(false)'); await waitFor('it stops', async () => { await b.ev('ENGINE.syncOnce().then(() => 1)'); await a.ev('ENGINE.syncOnce().then(() => 1)'); return (await names(a)).includes('Has not shared its name'); }, 60000); ok('a device can stop telling', true);
  await a.ev('closeM(); U.setsec = "devices"; goSection("profile"); document.getElementById("withaccess")?.scrollIntoView({ block: "center" }); 1'); await a.shot('with-access');
  await a.ev('removeAsk(ENGINE.devices()[0].pub); 1'); await waitFor('the removed one under Past devices', async () => { const t = await names(a); return /DEVICES WITH ACCESS \(0\)/.test(t) && /Past devices \(1\)/.test(t); }, 60000); ok('a removed device is under Past devices', true);
  const n = await a.ev('ENGINE.report().entries'); await a.ev('clearPast(); 1'); ok('Clear takes it off the list and leaves the history', !/Past devices/.test(await names(a)) && (await a.ev('ENGINE.report().entries')) >= n);
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
