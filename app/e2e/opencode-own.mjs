// opencode-own.mjs: the chat uses only the OpenCode that Foldbase starts, in its box, with the OpenCode installed here.   node app/e2e/opencode-own.mjs   (macOS, with opencode installed; SHOTS=<folder> keeps screenshots)
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { start, waitFor } from './devices.mjs';
import { opencodeBinary } from '../oc-local.mjs';

const bin = opencodeBinary(); if (!bin) { console.log('no OpenCode is installed here: nothing was checked'); process.exit(2); }
const home = await mkdtemp(path.join(tmpdir(), 'e2e-oc-')), theirs = 'http://127.0.0.1:4096';
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass || !detail ? '' : ' — ' + String(detail).slice(0, 500))); };
const S = await start({ env: { HOME: home, EODB_NO_BRIDGES: '', EODB_BRIDGE_TOKEN: 'k', EODB_OPENCODE_BIN: bin, EODB_OPENCODE_URL: theirs } });
try {
  const base = S.base.replace(/\/+$/, ''), h = { authorization: 'Bearer k', 'content-type': 'application/json' };
  ok('the real one starts and answers', (await fetch(`${base}/oc/api/info`, { headers: h })).status === 200);
  const s = await fetch(`${base}/oc/api/session`, { method: 'POST', headers: h, body: '{}' }), t = await s.text(); ok('it opens a session', s.status === 200 && /"id":"ses_/.test(t), t);
  const a = await S.device(S.base, { name: 'mine', width: 420 }); await S.begin(a);
  await waitFor('the page', () => a.ev("!!(window.OcFind && window.Opencode)"));
  const give = (u) => a.ev(`openOcPanel(); document.getElementById('ocurl').value = ${JSON.stringify(u)}; ocSave(); JSON.stringify([OC_FIND, localStorage.getItem('eodb-opencode')])`);
  const no = JSON.parse(await give(theirs)); ok('one the person started is not taken, and it says why', /kept to its project/.test(no[0]) && !no[1], no); await a.shot('opencode-refused');
  ok('our own is', /"url":"\/oc"/.test(JSON.parse(await give('/oc'))[1]));
  ok('one saved before this rule is not used', (await a.ev(`localStorage.setItem('eodb-opencode', JSON.stringify({ url: '${theirs}', password: 'x', pocket: '${theirs}' })); try { CM.forgetConnection(localStorage, 'opencode'); } catch {} JSON.stringify(ocConfig())`)) === 'null');
  ok('a link from another Foldbase is taken', /pocket\.example\/oc/.test(await a.ev(`openOcPanel(); document.getElementById('occod').value = 'https://x.example/#oc=' + encodeURIComponent('https://pocket.example/oc') + '#key'; ocRedeem(); localStorage.getItem('eodb-opencode')`)));
  await a.ev("openCodePanel(); 1"); ok('the Code panel says what it reaches', /reaches its project only/.test(await a.ev("document.getElementById('sheet').innerText"))); await a.shot('opencode-code');
} catch (e) { ok('it ran to the end', false, e.stack); } finally { await S.stop?.(); await S.close?.(); await rm(home, { recursive: true, force: true }).catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
