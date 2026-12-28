// send.mjs: two people who are connected send each other one thing at a time, on the real screens with separate browsers and a real relay on this computer: a note from
// the chat, a table and a photo from the thing itself, a large file from the device, each while the other has Foldbase closed. Made-up names; nothing reaches the internet.
//
//   node app/e2e/send.mjs              (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

const say = (...a) => console.log(...a);
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start(), who = [];
const page = (d) => d.ev('(document.getElementById("modal")?.classList.contains("on") ? document.getElementById("sheet").innerText : "") + " " + document.body.innerText');
const has = (d, t, ms = 60000) => waitFor(`"${t}" on ${d.name}`, async () => (await page(d)).includes(t), ms);
const beat = (d) => d.ev('MSG.at = 0; pairTick().then(() => 1)');
const MB = 1048576;
async function device(name, width = 390) {
  const d = await S.device('about:blank', { name, width }); who.push(d);
  await S.cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 800, deviceScaleFactor: 2, mobile: width < 600 }, d.tab);
  d.go = (to) => S.cdp('Page.navigate', { url: to }, d.tab);
  d.shut = async () => { await d.go('about:blank'); };
  d.back = async () => { await d.go(S.base); await d.ready(); await waitFor('the chats', () => d.ev('typeof MSG !== "undefined" && typeof pairsNow === "function"')); await d.ev('pairsNow().then(() => { talksNow(); goSection("messages"); return 1; })'); };
  await d.go(S.base); return d;
}
const fileIn = (name, size, type) => `(() => { const b = new Uint8Array(${size}); for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536)); return new File([b], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }); })()`;
const toBea = (d) => waitFor('Bea in the list', () => d.ev(`(() => { const x = [...document.querySelectorAll('#modal.on .irow')].find((e) => e.innerText.includes('Bea')); if (!x) return false; x.click(); return true; })()`));
const chat = (d) => d.ev('MSG.open = { via: "pair", id: MSG.talks.pairs[0].id }; goSection("messages"); render(); 1');
const cards = (d) => d.ev('(MSG.talks.pairs[0]?.messages || []).filter((m) => !m.mine && m.card && m.card.k === "thing").map((m) => m.card.t)');
const arrives = (d, title) => waitFor(`the card "${title}" on ${d.name}`, async () => { await beat(d); return (await cards(d)).includes(title); }, 90000);
const tap = (d, title) => d.ev(`thingOpen(MSG.talks.pairs[0].id, MSG.talks.pairs[0].messages.find((m) => !m.mine && m.card && m.card.k === 'thing' && m.card.t === ${JSON.stringify(title)}).id).then(() => 1)`);
const fileSum = (d, name) => d.ev(`(async () => { D = fold(); const f = D.files.find((x) => x.name === ${JSON.stringify(name)}); if (!f) return null; const b = ENGINE.blobs.get(f.hash); return b ? { hash: await sha(b.bytes), size: b.bytes.length } : null; })()`);
try {
  const a = await device('Ada'); await S.begin(a);
  // Ada's things: one that is never sent
  await a.note('Kept to myself'); await a.note('Recipe');
  await a.ev(`(async () => { const tb = uid('t'), f = uid('f'); await appendQ('tb+', { id: tb, ws: 'w1', name: 'Guests' }); await appendQ('fld+', { tb, id: f, n: 'Name', t: 'text' }); await appendQ('row+', { tb, id: uid('r'), v: { [f]: 'Cy' } }); D = fold(); return 1; })()`);
  await a.ev(`take([${fileIn('holiday.png', 40000, 'image/png')}]).then(() => 1)`);
  // ---- connected
  await a.ev(`goSection('messages'); 1`); await a.press('Connect with a user'); await has(a, 'Add a device I control'); await a.shot('send-1-connect');
  await a.ev(`closeM(); keepMyName('Ada'); draftChat('Bea', ''); 1`); await waitFor('the empty chat', () => a.ev('!!document.getElementById("msgq")')); await a.ev(`document.getElementById('msgq').value = 'hi Bea'; msgSend(); 1`); await waitFor('the ways to send', () => a.ev('!!MSG.sending'));
  const link = (await a.ev('MSG.sending.link')).replace(/^https?:\/\/[^/]+\//, S.base); await a.ev('closeM(); 1');
  const b = await device('Bea'); await b.go(link); await has(b, 'hi Bea'); await b.ev(`askYes(); 1`); await waitFor('the chat', () => b.ev('!!document.getElementById("msgq")'));
  await waitFor('connected for Ada', async () => { await beat(a); return a.ev('MSG.talks.pairs.length === 1'); }); await b.shut();
  // ---- Bea is away. From the chat: a note
  await chat(a); await waitFor('the + in the chat', () => a.ev(`!!document.querySelector('.msg-foot [aria-label="Send a file, photo or note"]')`)); await a.shot('send-2-chat');
  await a.ev(`document.querySelector('.msg-foot [aria-label="Send a file, photo or note"]').click(); 1`); await has(a, 'Photo or file'); await a.shot('send-3-pick');
  await a.press('Recipe'); await waitFor('sent', () => a.ev('MSG.talks.pairs[0].messages.some((m) => m.mine && m.card && m.card.k === "thing")'), 90000); ok('a note goes from the chat', true);
  // ---- from the thing: a table, then a photo
  const who1 = async (kind, keyOf) => { await a.ev(`sendFrom(${JSON.stringify(kind)}, ${keyOf}).then(() => 1)`); await has(a, 'Send to'); await toBea(a); };
  await a.ev(`goSection('messages'); U.sel = D.tb[0].id; U.ws = 'w1'; U.tab = 'data'; render(); 1`); await has(a, 'Guests'); await a.shot('send-4-table');
  await who1('table', 'D.tb[0].id'); await waitFor('the table sent', () => a.ev('MSG.talks.pairs[0].messages.filter((m) => m.mine && m.card && m.card.k === "thing").length === 2'), 90000);
  await a.ev(`openFile(D.files.find((f) => f.name === 'holiday.png').hash); 1`); await waitFor('Send on the file', () => a.ev(`[...document.querySelectorAll('.vact button')].some((x) => x.innerText.trim() === 'Send')`)); await a.shot('send-5-file-page');
  await a.ev(`[...document.querySelectorAll('.vact button')].find((x) => x.innerText.trim() === 'Send').click(); 1`); await has(a, 'Send to'); await a.shot('send-6-to-whom'); await toBea(a);
  await waitFor('the photo sent', () => a.ev('MSG.talks.pairs[0].messages.filter((m) => m.mine && m.card && m.card.k === "thing").length === 3'), 90000); ok('a table and a photo go from their own pages', true);
  // ---- a large file from the device, and one too large
  const pair = await a.ev('MSG.talks.pairs[0].id');
  await chat(a); const t0 = Date.now();
  await a.ev(`(async () => { CX.pick = { pair: ${JSON.stringify(pair)} }; await sendFile(${fileIn('film.mp4', 24 * MB, 'video/mp4')}); return 1; })()`);
  await waitFor('the large file sent', () => a.ev('MSG.talks.pairs[0].messages.filter((m) => m.mine && m.card && m.card.k === "thing").length === 4'), 110000); ok(`a 24 MB file is sent (${((Date.now() - t0) / 1000).toFixed(1)} s on this computer)`, true);
  await a.ev(`(async () => { CX.pick = { pair: ${JSON.stringify(pair)} }; await sendFile(${fileIn('huge.mp4', 25 * MB + 1, 'video/mp4')}); return 1; })()`);
  await has(a, 'Over 25 MB'); ok('over 25 MB is refused, in words', (await a.ev('MSG.talks.pairs[0].messages.filter((m) => m.mine && m.card && m.card.k === "thing").length')) === 4 && !(await a.ev(`D.files.some((f) => f.name === 'huge.mp4')`))); await a.shot('send-7-too-big'); await a.ev('closeM(); 1');
  const sent = { photo: await fileSum(a, 'holiday.png'), film: await fileSum(a, 'film.mp4') };
  await chat(a); await a.shot('send-8-sent'); await waitFor('all of it left', () => a.ev('MSG.talks.pairs[0].messages.every((m) => !m.mine || m.got || m.n >= 0)'), 60000);
  // ---- Ada closes; Bea opens
  await a.shut(); await b.back(); await chat(b);
  for (const t of ['Recipe', 'Guests', 'holiday.png', 'film.mp4']) await arrives(b, t);
  ok('the way in is not shown as something said', !(await page(b)).includes('Update Foldbase'));
  await chat(b); await b.shot('send-9-received');
  ok('nothing of it is in Bea\u2019s Foldbase before she presses', (await b.ev('(D = fold(), D.files.length + D.tb.length + D.docs.length)')) === 0);
  await tap(b, 'film.mp4'); await waitFor('the film', async () => !!(await fileSum(b, 'film.mp4')), 110000);
  ok('the large file arrives whole with Ada closed', (await fileSum(b, 'film.mp4')).hash === sent.film.hash && sent.film.size === 24 * MB);
  ok('and only it', (await b.ev('(D = fold(), JSON.stringify([D.files.map((f) => f.name), D.tb.length, D.docs.length]))')) === JSON.stringify([['film.mp4'], 0, 0]));
  await chat(b); await tap(b, 'Recipe'); await has(b, 'the words of Recipe'); ok('the note opens with its words', true); await b.shot('send-10-note');
  await b.ev('closeM(); 1'); await chat(b); await tap(b, 'Guests'); await has(b, 'Cy'); ok('the table opens with its row', true); await b.shot('send-11-table');
  await chat(b); await tap(b, 'holiday.png'); await waitFor('the photo', async () => !!(await fileSum(b, 'holiday.png'))); ok('the photo arrives whole', (await fileSum(b, 'holiday.png')).hash === sent.photo.hash); await b.shot('send-12-photo');
  await chat(b); await tap(b, 'holiday.png'); ok('pressed again, there is still one', (await b.ev('(D = fold(), D.files.filter((f) => f.name === "holiday.png").length)')) === 1);
  ok('what was never sent never comes', !(await b.ev('JSON.stringify(ENGINE.view().map((e) => e.body))')).includes('Kept to myself'));
  // ---- and back the other way, with Ada away
  await b.note('From Bea'); await chat(b); await b.ev(`document.querySelector('.msg-foot [aria-label="Send a file, photo or note"]').click(); 1`); await b.press('From Bea');
  await waitFor('sent back', () => b.ev('MSG.talks.pairs[0].messages.some((m) => m.mine && m.card && m.card.k === "thing" && m.n >= 0)'), 90000); await b.shut();
  await a.back(); await chat(a); await arrives(a, 'From Bea'); await chat(a); await tap(a, 'From Bea'); await has(a, 'the words of From Bea'); ok('the other way round too', true);
  // ---- what is sent can be seen and stopped
  await a.ev('closeM(); 1'); await a.ev(`cxWith(MSG.talks.pairs[0].id).then(() => 1)`); await has(a, 'FROM YOU'); await has(a, 'film.mp4'); await a.shot('send-13-shared'); ok('what one sent is listed, with Stop', (await page(a)).includes('Stop'));
  await a.ev('closeM(); goSection("shared"); 1'); await has(a, 'Add a device I control'); await a.shot('send-14-shared-page');
  const shared = await page(a); ok('the Shared page has the two ways and no link to everything', shared.includes('Connect with a user') && !shared.includes('Let a person into all of it') && !shared.includes('Link that can'));
  await a.ev(`U.sel = 'profile'; U.setsec = 'devices'; render(); 1`); await has(a, 'Add a device I control'); const settings = await page(a); ok('nor does Settings', !/view-only device|password-locked link|With a link/.test(settings), settings.slice(0, 400)); await a.shot('send-15-settings');   // regex-ok: our own words on the screen
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name).catch(() => {}); } }
finally { await sleep(200); await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
