// locked-page.mjs: "Share with a code" in a browser: the question about personal details, the page as a stranger sees it, and a code withdrawn. IPFS is a stand-in that shows what it was given.   node app/e2e/locked-page.mjs
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { start, waitFor } from './devices.mjs'; import { serve } from '../inbox/server.mjs';
let shown = ''; const web = http.createServer(async (q, r) => { r.setHeader('access-control-allow-origin', '*'); if (q.method === 'POST') { shown = Buffer.concat(await q.toArray()).toString(); return r.end(); } r.setHeader('content-type', 'text/html'); r.end(shown); }); await new Promise((d) => web.listen(0, '127.0.0.1', d));
const at = `http://127.0.0.1:${web.address().port}/`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-')), box = await serve({ datadir: dir, operatorToken: 'op'.repeat(16) });
let failed = 0; const ok = (n, p, d = '') => { if (!p) failed++; console.log((p ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const S = await start();
try {
  const a = await S.device(S.base, { name: 'mine', width: 390 }); await S.begin(a); await a.note('basil plans, ask ann@example.com');
  await a.ev(`window.foldbaseHost = { places: { judge: async (t) => ({ spans: t.map(() => []) }), siteEnd: async () => ({}), site: async (_s, f) => { if (f) await fetch('${at}', { method: 'POST', body: f[0].text }); return { name: 'k51test' }; } } }; window.confirm = () => true; 1`);
  await a.ev(`(async () => { const I = await import('./inbox/client.mjs'), x = await I.newInbox({ server: 'http://127.0.0.1:${box.port}', operatorToken: '${'op'.repeat(16)}', seal: (t) => ENGINE.sealForOwners(t) }); await ENGINE.appendSealed('inbox+', { id: x.id, json: JSON.stringify(x) }); refreshLog(); D = fold(); return 1; })()`);
  const id = await a.ev('D.docs[0].id'); await a.ev(`lockedOpen(${JSON.stringify(id)}); 1`); await waitFor('the sheet', () => a.ev('!!document.getElementById("lockedname")')); await a.shot('locked-new');
  await a.ev('document.getElementById("lockedname").value = "Ann"; lockedAdd(); 1');
  await waitFor('the gate', () => a.ev('!!document.getElementById("livegate")')); const g = await a.ev('document.getElementById("livegate").innerText');
  ok('it asks about the email before anything is sent', /ann@example\.com/.test(g) && !shown, g.replace(/\n+/g, ' / ')); ok('and cannot be passed without a tick', await a.ev('document.getElementById("livego").disabled')); await a.shot('gate');
  await a.ev('document.querySelector("[data-live]").click(); liveGo(); 1'); await waitFor('the link', () => a.ev('!!document.querySelector("#lockedui [aria-label=Link]")'), 60000); await waitFor('done', () => a.ev('!document.querySelector("#lockedui [role=status]")'), 60000); await a.shot('locked-live');
  const link = await a.ev('document.querySelector("#lockedui [aria-label=Link]").value'), code = await a.ev('/[0-9A-Z]{5}-[0-9A-Z]{5}/.exec(document.getElementById("lockedui").innerText)[0]');
  ok('what is public holds neither the words nor our name', !!shown && !/basil|ann@|foldbase|hyphae/i.test(shown)); const b = await S.device(at + '#' + link.split('#')[1], { name: 'stranger', width: 390 });
  const open = async (c) => { await waitFor('the form', () => b.ev('!!document.getElementById("code")')); await b.ev(`document.getElementById('code').value = ${JSON.stringify(c)}; document.getElementById('ask').requestSubmit(); 1`); return waitFor('an answer', () => b.ev('(() => { const s = document.getElementById("say"); return s ? (s.textContent && !s.textContent.startsWith("Opening") ? s.textContent : "") : document.body.innerText; })()'), 30000); };
  await b.shot('stranger'); ok('a wrong code opens nothing', /does not open/.test(await open('22222-22222'))); ok('the code opens it', /basil plans/.test(await open(code))); await b.shot('stranger-open');
  await a.ev(`lockedWithdraw(${JSON.stringify(code)}); 1`); await waitFor('withdrawn', () => a.ev(`!document.getElementById('lockedui').innerText.includes(${JSON.stringify(code)}) && !document.querySelector('#lockedui [role=status]')`), 30000);
  await b.ev('location.reload(); 1').catch(() => {}); await new Promise((r) => setTimeout(r, 1500)); ok('withdrawn, the same code opens nothing', /does not open/.test(await open(code)));
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); web.close(); await box.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
