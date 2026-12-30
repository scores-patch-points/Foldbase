// folders.mjs: two people and a shared folder, on the real screens with separate browsers and a real relay on this computer: made, a note copied in, a person added over Messages, both write, one is taken out.
// Made-up names; nothing reaches the internet.
//
//   node app/e2e/folders.mjs              (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

const say = (...a) => console.log(...a);
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start(), who = [];
const page = (d) => d.ev('(document.getElementById("modal")?.classList.contains("on") ? document.getElementById("sheet").innerText : "") + " " + document.body.innerText');
const has = (d, t, ms = 60000) => waitFor(`"${t}" on ${d.name}`, async () => (await page(d)).includes(t), ms);
const beat = (d) => d.ev('MSG.at = 0; pairTick().then(() => 1)');
async function device(name, width = 390) {
  const d = await S.device('about:blank', { name, width }); who.push(d);
  await S.cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 800, deviceScaleFactor: 2, mobile: width < 600 }, d.tab);
  d.go = (to) => S.cdp('Page.navigate', { url: to }, d.tab);
  d.shut = async () => { await d.go('about:blank'); };
  d.back = async () => { await d.go(S.base); await d.ready(); await waitFor('the chats', () => d.ev('typeof MSG !== "undefined" && typeof pairsNow === "function"')); await d.ev('pairsNow().then(() => { talksNow(); goSection("messages"); return 1; })'); };
  await d.go(S.base); return d;
}
const chat = (d) => d.ev('MSG.open = { via: "pair", id: MSG.talks.pairs[0].id }; goSection("messages"); render(); 1');
try {
  const a = await device('Ada'); await S.begin(a);
  // ---- connected
  await a.ev(`goSection('messages'); 1`); await a.press('Connect with a user'); await has(a, 'Add a device I control'); 
  await a.ev(`closeM(); keepMyName('Ada'); draftChat('Bea', ''); 1`); await waitFor('the empty chat', () => a.ev('!!document.getElementById("msgq")')); await a.ev(`document.getElementById('msgq').value = 'hi Bea'; msgSend(); 1`); await waitFor('the ways to send', () => a.ev('!!MSG.sending'));
  const link = (await a.ev('MSG.sending.link')).replace(/^https?:\/\/[^/]+\//, S.base); await a.ev('closeM(); 1');
  const b = await device('Bea'); await b.go(link); await has(b, 'hi Bea'); await b.ev(`askYes(); 1`); await waitFor('the chat', () => b.ev('!!document.getElementById("msgq")'));
  await waitFor('connected for Ada', async () => { await beat(a); return a.ev('MSG.talks.pairs.length === 1'); }); 
  // ---- Ada makes a folder, copies a note in and adds Bea
  await a.note('Kept to myself'); await a.note('Packing list');
  await a.ev(`goSection('shared'); 1`); await has(a, 'SHARED FOLDERS'); await a.press('New shared folder'); await a.ev(`document.getElementById('fdname').value = 'Trip'; document.getElementById('fdform').requestSubmit(); 1`); await has(a, 'Copy something in'); await a.shot('folder-1-made');
  await a.press('Copy something in'); await has(a, 'Yours stays as it is'); await a.press('Packing list'); await waitFor('the note copied', () => a.ev('CX.F.list().length === 1 && CX.F.things(CX.F.list()[0].id).then((l) => l.length === 1)'));
  await has(a, 'Add a person'); await a.press('Add a person'); await has(a, 'Can change things'); await a.shot('folder-2-add'); await a.ev(`[...document.querySelectorAll('#modal.on .irow')].find((e) => e.innerText.includes('Bea')).click(); 1`);
  await waitFor('the way in sent', () => a.ev('MSG.talks.pairs[0].messages.some((m) => m.mine && m.card && m.card.k === "folder")'), 90000); ok('a folder is made, a note copied in, and a person added', true);
  // ---- Bea presses the card and is in the folder
  const card = `MSG.talks.pairs[0]?.messages.find((m) => !m.mine && m.card && m.card.k === 'folder')`;
  await waitFor('the card', async () => { await beat(b); return b.ev(`!!(${card})`); }, 90000); await chat(b); await b.shot('folder-3-card');
  await b.ev(`document.querySelector('#thing-' + (${card}).id).click(); 1`);
  const inside = (d, js) => d.ev(`(() => { const w = [...ACCOUNTS.entries()].find(([n, f]) => isFolderFrame(n) && f.style.display !== 'none'); if (!w || !w[1].contentWindow.eval('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D')) return null; return w[1].contentWindow.eval(${JSON.stringify(js)}); })()`);
  const text = (d) => inside(d, 'document.body.innerText');
  await waitFor('the folder open for Bea', async () => String(await text(b)).includes('Packing list'), 90000); await sleep(800); await b.shot('folder-4-open'); ok('the person opens the folder and sees the note', true);
  ok('and nothing else of Ada\u2019s', !String(await inside(b, 'JSON.stringify(ENGINE.view())')).includes('Kept to myself'));
  ok('the folder does not offer folders, links or devices of its own', !(await inside(b, `(goSection('shared'), document.body.innerText)`)).match(/SHARED FOLDERS|Add a device I control|New shared folder/)); await b.shot('folder-5-inside-shared');
  // ---- Bea writes in it; Ada reads it
  await inside(b, `(async () => { const id = uid('d'); await appendQ('doc+', { id, ws: U.ws, title: 'Bus times', kind: 'note' }); await appendQ('blk+', { doc: id, id: uid('b'), after: null, t: 'p', x: 'leaves at nine' }); await ENGINE.settle(); await ENGINE.syncOnce(); return 1; })()`);
  await a.ev(`fdShow(CX.F.list()[0].id).then(() => 1)`); await waitFor('Bea\u2019s note for Ada', async () => { await inside(a, 'ENGINE.syncOnce().then(() => 1)'); return String(await inside(a, 'JSON.stringify(ENGINE.view())')).includes('leaves at nine'); }, 90000); await sleep(600); await a.shot('folder-6-maker'); ok('what one writes the other reads', true);
  ok('it is not in either one\u2019s own Foldbase', !(await a.ev('JSON.stringify(ENGINE.view())')).includes('leaves at nine') && !(await b.ev('JSON.stringify(ENGINE.view())')).includes('leaves at nine'));
  // ---- back, and a reload opens one's own Foldbase and not the folder
  await a.ev('folderBack(); 1'); ok('back leads to one\u2019s own Foldbase', (await a.ev(`[...ACCOUNTS.values()].every((f) => f.style.display === 'none')`)) && (await page(a)).includes('SHARED FOLDERS'));
  await b.back(); ok('the next start opens one\u2019s own Foldbase', !(await b.ev('isFolderFrame(window.__SPACE)')) && (await b.ev('MSG.talks.pairs.length')) === 1);
  // ---- Bea is taken out
  await a.ev(`window.confirm = () => true; fdOpen(CX.F.list()[0].id).then(() => 1)`); await waitFor('Bea among the people', () => a.ev(`!!document.querySelector('#fdpeople button')`), 90000); await has(a, 'Can change things');
  await waitFor('Bea by the name Ada gave', () => a.ev(`(document.getElementById('fdpeople') || {}).innerText?.includes('Bea') && !document.getElementById('fdpeople').innerText.includes('Not confirmed')`), 90000); await a.shot('folder-7-people'); ok('the person is shown by the name of their talk', true);
  await a.ev(`(async () => { await pimPut('ct+', { id: 'c1', uid: 'c1', name: 'Bea Contact', emails: [] }); D = fold(); fdWho(CX.F.list()[0].id, MSG.talks.pairs[0].id); return 1; })()`); await waitFor('the contacts to choose from', () => a.ev(`!!document.getElementById('fdct')`)); await a.shot('folder-7b-who');
  await a.ev(`(() => { const s = document.getElementById('fdct'); s.value = [...s.options].find((o) => o.text === 'Bea Contact').value; s.onchange(); return 1; })()`); await waitFor('the contact\u2019s name', () => a.ev(`!!document.getElementById('fdpeople') && document.getElementById('fdpeople').innerText.includes('Bea Contact')`)); await a.shot('folder-7c-contact'); ok('and as the contact they are', true);
  ok('the folder does not hold the contact\u2019s name', !(await a.ev(`CX.F.engine(CX.F.list()[0].id).then((E) => JSON.stringify(E.view()))`)).includes('Bea Contact'));
  await a.press('Take out'); await waitFor('Bea gone from the list', () => a.ev(`CX.F.people(CX.F.list()[0].id).then((l) => l.length === 1)`), 90000);
  await a.ev(`(async () => { const E = await CX.F.engine(CX.F.list()[0].id); E.append('doc+', { id: 'dlate', ws: 'w1', title: 'After Bea', kind: 'note' }); await E.settle(); await E.syncOnce(); return 1; })()`);
  await waitFor('Bea is told', async () => { await b.ev('cxTick().then(() => 1)'); return b.ev('!!(CX.F && CX.F.list()[0] && CX.F.list()[0].out)'); }, 90000); await b.ev(`goSection('shared'); render(); 1`); await has(b, 'You were taken out'); await b.shot('folder-8-out');
  ok('taken out: told so, and nothing written after is there', !(await b.ev('CX.F.engine(CX.F.list()[0].id).then((E) => JSON.stringify(E.view()))')).includes('After Bea'));
  ok('Ada\u2019s own note is as it was', (await a.ev('ENGINE.view().filter((e) => e.op === "doc+" && e.body.title === "Packing list").length')) === 1 && !(await a.ev('ENGINE.view().some((e) => e.op === "retract")')));
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name).catch(() => {}); } }
finally { await sleep(200); await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
