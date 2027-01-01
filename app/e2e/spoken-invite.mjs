// spoken-invite.mjs: somebody who has never opened Foldbase is invited by voice, on the real screens: a number said, six figures read back. Two browsers, a relay on this computer.
//
//   node app/e2e/spoken-invite.mjs            (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start(), who = [], dev = async (name, url = S.base, width = 390, hidden = false) => { const d = await S.device('about:blank', { name, width, scale: 2 }); who.push(d); await S.cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__warned=[];const w_=console.warn;console.warn=(...a)=>{__warned.push(a.join(" "));w_(...a);};' }, d.tab); await S.cdp('Emulation.setFocusEmulationEnabled', { enabled: !hidden }, d.tab); d.go = (to) => S.cdp('Page.navigate', { url: to }, d.tab); await d.go(url); return d; };
const sheet = (d) => d.ev('document.getElementById("modal").classList.contains("on") ? document.getElementById("sheet").innerText : ""'), figures = (d, id) => waitFor(`figures on ${d.name}`, () => d.ev(`(document.getElementById('${id}')?.innerText || '').split(' ').join('')`), 90000);
const fill = (d, id, v) => waitFor(`the box ${id}`, () => d.ev(`(() => { const q = document.getElementById('${id}'); if (!q || !q.offsetParent || document.getElementById('${id}go').disabled) return false; q.value = ${JSON.stringify(v)}; q.form.requestSubmit(); return true; })()`), 90000);
const invite = (d, name, words) => d.ev(`(async () => { const ct = PIM; draftChat(${JSON.stringify(name)}, ''); await new Promise((r) => setTimeout(r, 300)); document.getElementById('msgq').value = ${JSON.stringify(words)}; await msgSend(); return 1; })()`);
try {
  const a = await dev('Ada'); await S.begin(a); await a.ev(`keepMyName('Ada'); goSection('messages'); 1`); await waitFor('the two ways', () => a.ev('document.getElementById("main").innerText.includes("I have a number")')); await a.shot('spoken-1-empty');
  await invite(a, 'Bea', 'lunch friday?'); const number = await figures(a, 'meetn'); await a.shot('spoken-2-number');
  ok('twelve figures and the address, and no old link', number.length === 12 && (await sheet(a)).includes('/join') && !(await a.ev('document.getElementById("sheet").innerHTML')).includes('#i='));
  ok('no box for their figures until somebody had the number right', await a.ev('document.getElementById("meetback").hidden'));
  // somebody who has never opened Foldbase goes to the address that was said
  const b = await dev('Bea', S.base + 'join.html'); await waitFor('the box', () => b.ev('!!document.getElementById("meetnq")'), 90000); await b.shot('spoken-3-join');
  await fill(b, 'meetnq', '123'); await waitFor('too short', async () => (await sheet(b)).includes('12 figures')); ok('a short number is said to be short', true);
  await fill(b, 'meetnq', number.slice(0, 11) + (Number(number[11]) + 1) % 10); await waitFor('the wrong number', async () => (await sheet(b)).includes('Not right'), 90000); ok('a slip can be mended', (await b.ev('document.getElementById("meetnq").value')).length === 12);
  await fill(b, 'meetnq', number.match(/.{3}/g).join(' ')); const back = await figures(b, 'meetf'); await b.shot('spoken-4-read-back');
  ok('nothing of the message is there yet', !(await b.ev('document.body.innerText')).includes('lunch friday')); await waitFor('the box for it', () => a.ev('!document.getElementById("meetback").hidden'), 90000); await a.shot('spoken-5-type-back');
  await fill(a, 'meetq', '000000'); await waitFor('refused', async () => (await sheet(a)).includes('Not their number'), 90000); ok('other figures are refused', (await a.ev('MSG.talks.pairs.length')) === 0);
  await fill(a, 'meetq', back); await waitFor('the chat on Ada', () => a.ev('MSG.open && MSG.open.via === "pair" && !(document.getElementById("modal").classList.contains("on") && document.getElementById("meetn"))'), 90000);
  await waitFor('the message on Bea', async () => { await b.ev('MSG.at = 0; pairTick().then(() => 1)'); return b.ev('document.getElementById("main").innerText.includes("lunch friday?")'); }, 90000); ok('connected, and the message arrives', true); await b.shot('spoken-6-chat');
  ok('each has the other by name', (await a.ev('MSG.talks.pairs[0].name')) === 'Bea' && (await b.ev('MSG.talks.pairs[0].name')) === 'Ada'); ok('the box is empty again', (await a.ev('MSG.draft')) === '');
  await b.ev(`document.getElementById('msgq').value = 'yes!'; msgSend(); 1`); await waitFor('the reply', async () => { await a.ev('MSG.at = 0; pairTick().then(() => 1)'); return a.ev('document.getElementById("main").innerText.includes("yes!")'); }, 90000); ok('and the reply', true);
  // in person: the code on the screen is scanned, and nothing is typed or pressed
  await invite(a, 'Eve', 'welcome'); await waitFor('the code', () => a.ev('!!document.querySelector(".meet-qr") && !!MSG.code')); await a.shot('spoken-9-code'); const t0 = Date.now(), e = await dev('Eve', await a.ev('MSG.code'));
  await waitFor('the chat on Eve', () => e.ev('typeof MSG !== "undefined" && !!MSG.open && MSG.open.via === "pair"'), 90000); ok('scanned: connected with nothing pressed', true); console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s from the scan, a first visit`);
  await waitFor('its message', async () => { await e.ev('MSG.at = 0; pairTick().then(() => 1)'); return e.ev('document.getElementById("main").innerText.includes("welcome")'); }, 90000); await waitFor('the chat on Ada', () => a.ev('MSG.talks.pairs.length === 2 && MSG.open.via === "pair" && !(document.getElementById("modal").classList.contains("on") && document.getElementById("meetn"))')); ok('and Ada has Eve', (await a.ev('pairOf(MSG.open.id).name')) === 'Eve');
  // closed before anybody came: the message is still in its box
  await invite(a, 'Cy', 'are you there?'); await figures(a, 'meetn'); await a.ev('closeM(); 1'); await sleep(300); ok('closing keeps the message', (await a.ev('document.getElementById("msgq").value')) === 'are you there?'); ok('and leaves no one behind', (await a.ev('MSG.talks.pairs.length')) === 2);
  // the number typed under New
  await b.ev(`closeM(); MSG.open = null; msgNew(); 1`); await b.ev(`(() => { const q = document.getElementById('nwq'); q.value = '123 456 789 012'; msgNewList(); return 1; })()`); ok('a number typed under New is a number', (await b.ev('MSG.rows.map((x) => x.name).join()')) === 'Join');
  // the email: no link and no number
  await a.ev(`PIM().contacts.push({ id: 'c9', name: 'Dot', emails: ['dot@example.org'], phones: ['555 0100'] }); closeM(); 1`); await a.ev(`sayInvite({ name: 'Dot', ct: 'c9', x: 'hi' })`); const n2 = await figures(a, 'meetn'), mail = decodeURIComponent(await a.ev(`document.querySelector('.meet-ways a[href^="mailto:"]').href`)); await a.shot('spoken-7-email');
  ok('the email holds no link, address or number', mail.startsWith('mailto:dot@example.org') && !mail.includes('http') && !mail.includes('/join') && !mail.includes(n2.slice(0, 3)), mail); await a.ev('closeM(); 1');
  const desk = await dev('a computer', S.base + 'join.html', 1200); await waitFor('the box', () => desk.ev('!!document.getElementById("meetnq")'), 90000); await desk.shot('spoken-8-desk');
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; console.log('FAIL the run finished \u2014 ' + e.message + ' | ' + S.errors.slice(0, 4).join(' | ')); for (const d of who) { console.log(d.name + ': ' + String(await d.where().catch((x) => x.message)).slice(0, 400) + ' warned: ' + await d.ev('window.__warned.join(" / ")').catch(() => '')); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await sleep(200); await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
