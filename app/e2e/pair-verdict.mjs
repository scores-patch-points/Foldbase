// pair-verdict.mjs: the device that shows the code ends on an answer, worked or not, and both call the Foldbase by one name. Separate browsers, a relay on this computer.
//   node app/e2e/pair-verdict.mjs            (SLOW=3 on a loaded machine; SHOTS=<folder> keeps screenshots)
import { start, waitFor } from './devices.mjs';

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' \u2014 ' + detail : '')); };
const S = await start(), PW = 'made-up-test-pass-91';
try {
  const a = await S.device(S.base, { name: 'shows the code' }); await S.begin(a); await a.note('alpha note');
  const name = await a.ev('spaceLabel()'); ok('it has a made-up name', !!name && name !== 'Work', name);
  const code = await S.showCode(a), b = await S.device(code.url, { name: 'new device', width: 390 }); await S.askMine(a, b, PW);
  await waitFor('the password box', () => b.ev('!!document.getElementById("cxpw")'), 120000);
  await b.ev(`document.getElementById('cxpw').value = ${JSON.stringify(PW)}; document.getElementById('cxpwform').requestSubmit(); 1`);
  const said = await waitFor('the verdict', async () => (await a.ev('document.getElementById("cxend")?.innerText || ""')).match(/^(It worked|It did not work|Not complete|Not confirmed)$/) && a.ev('document.getElementById("cxask").innerText.replace(/\\n+/g, " / ")'), 300000);
  ok('the device that showed the code says it worked', /It worked/.test(said), said); await a.shot('verdict');
  await b.sees('alpha note', 180000); const there = await b.ev('spaceLabel()'); ok('both call it the same', there === name, name + ' / ' + there); await b.shot('new-device');
} catch (e) { failed++; console.log('FAIL the run finished \u2014 ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ')); }
finally { await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
