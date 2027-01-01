// find-me.mjs: two people who share nothing meet on the public list, on the real screens. Two browsers, a relay and a list on this computer.
//
//   node app/e2e/find-me.mjs            (SHOTS=<folder> keeps screenshots)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start, waitFor, sleep } from './devices.mjs';
import { startFind } from '../find/server.mjs';

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-e2e-')), L = await startFind({ dir }), S = await start(), who = [];
const dev = async (name, width) => { const d = await S.device('about:blank', { name, width, scale: 2 }); who.push(d); await S.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.EODB_FIND=${JSON.stringify(L.url)};window.__said=[];window.alert=(t)=>__said.push(t);` }, d.tab); await S.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, d.tab); await S.cdp('Page.navigate', { url: S.base }, d.tab); await waitFor(`${name} loaded`, () => d.ev('typeof goSection === "function" && document.readyState === "complete"').catch(() => false), 60000); await S.begin(d); await d.ev('goSection("messages"); 1'); return d; };
const text = (d, id) => d.ev(`document.getElementById('${id}')?.innerText || ''`), sheet = (d) => d.ev('document.getElementById("modal").classList.contains("on") ? document.getElementById("sheet").innerText : ""');
const set = (d, id, v) => d.ev(`document.getElementById('${id}').value = ${JSON.stringify(v)}; 1`), look = (d) => d.ev('(async () => { await (await findNow()).look(); MSG.at = 0; await pairTick(); msgDraw(); return 1; })()');
const figures = (d, id) => waitFor(`figures on ${d.name}`, () => d.ev(`(document.getElementById('${id}')?.innerText || '').split(' ').join('')`), 90000);
const fill = (d, id, v) => waitFor(`the box ${id}`, () => d.ev(`(() => { const q = document.getElementById('${id}'); if (!q || !q.offsetParent || document.getElementById('${id}go').disabled) return false; q.value = ${JSON.stringify(v)}; q.form.requestSubmit(); return true; })()`), 90000);
try {
  const [a, b] = await Promise.all([dev('Ada', 390), dev('Bea', 390)]); ok('nobody is listed to begin with', L.size() === 0);
  await b.ev('msgNew(); 1'); ok('Find me is under New', (await sheet(b)).includes('Find me')); await b.ev('findMe(); 1'); await waitFor('the form', () => b.ev('!!document.getElementById("fmn")')); await set(b, 'fmn', 'Bea Holm'); await set(b, 'fma', 'Choir, Nashville'); await b.shot('find-1-me'); await b.ev('document.getElementById("fmgo").click(); 1'); await waitFor('listed', () => L.size() === 1, 30000); ok('on the list once turned on', true);
  await a.ev('msgNew(); 1'); await a.ev(`(() => { const q = document.getElementById('nwq'); q.value = 'bea'; msgNewList(); return 1; })()`); await a.shot('find-2-new'); await a.ev('MSG.rows.find((r) => r.sub === "Public list").run(); 1'); await waitFor('the result', async () => (await text(a, 'nwl')).includes('Bea Holm'), 30000); await a.shot('find-3-results');
  await a.ev('document.querySelector("#nwl .irow").click(); 1'); await waitFor('the request', () => a.ev('!!document.getElementById("fan")')); await set(a, 'fan', 'Ada'); await set(a, 'fax', 'From the choir'); await a.shot('find-4-ask'); await a.ev('document.getElementById("fago").click(); 1');
  await waitFor('waiting', async () => (await text(a, 'main')).includes('Waiting for Bea Holm'), 60000); ok('it says waiting, not connected', !(await text(a, 'main')).includes('Connected')); await a.shot('find-5-waiting');
  await look(b); await waitFor('the request on Bea', async () => (await text(b, 'main')).includes('Wants to connect'), 60000); await b.shot('find-6-request'); await b.ev('document.querySelector(".inbox .irow").click(); 1'); ok('with their words', (await text(b, 'ithread')).includes('From the choir')); await b.shot('find-7-open');
  await b.ev('document.querySelector(".iwait .b.p").click(); 1'); await waitFor('a chat on Bea', () => b.ev('!!MSG.open && MSG.open.via === "pair" && MSG.talks.pairs.length === 1'), 60000);
  await waitFor('a chat on Ada', async () => { await look(a); return a.ev('!!MSG.open && MSG.open.via === "pair"'); }, 60000); ok('connected on both', true);
  for (const d of [a, b]) ok(`${d.name}: nothing is shared, and it says not checked`, (await d.ev('MSG.talks.pairs[0].links.length')) === 0 && (await text(d, 'main')).includes('Not checked') && !(await d.ev('connections().then((C) => (C ? C.list().length : 0))'))); await a.shot('find-8-chat');
  // checking, because they want to
  await a.ev('checkPerson(MSG.open.id); checkSay(MSG.open.id); 1'); const n = await figures(a, 'meetn'); await a.shot('find-9-check'); await b.ev('numberSheet(); 1'); await fill(b, 'meetnq', n); const back = await figures(b, 'meetf'); await fill(a, 'meetq', back);
  for (const d of [a, b]) await waitFor(`checked on ${d.name}`, async () => (await sheet(d)).includes('You are talking to the person'), 60000); await a.ev('closeM(); 1'); await b.ev('closeM(); 1'); await sleep(300); ok('checked on both', !(await text(a, 'main')).includes('Not checked') && !(await text(b, 'main')).includes('Not checked')); ok('still one chat each', (await b.ev('MSG.talks.pairs.length')) === 1 && (await a.ev('MSG.talks.pairs.length')) === 1);
  await b.ev('findMe(); 1'); await waitFor('the form', () => b.ev('!!document.getElementById("fmn")')); await b.shot('find-10-on'); await b.ev('findMeOff(); 1'); await waitFor('off', () => L.size() === 0, 30000); ok('off takes them away', true);
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; console.log('FAIL the run finished \u2014 ' + e.message + ' | ' + S.errors.slice(0, 4).join(' | ')); for (const d of who) { console.log('said: ' + await d.ev('window.__said.join()').catch(() => '')); console.log(d.name + ': ' + String(await text(d, 'main').catch((x) => x.message)).slice(0, 300) + ' | sheet: ' + String(await sheet(d).catch(() => '')).slice(0, 300)); await d.shot('failed-' + d.name).catch(() => {}); } }
finally { await sleep(200); await S.stop(); await L.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
