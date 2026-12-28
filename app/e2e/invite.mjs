// invite.mjs: an invite to somebody who has never opened Foldbase, and one's own device kept apart from other people, on the real screens with separate
// browsers and a real relay on this computer. Made-up names; nothing reaches the internet.
//
//   node app/e2e/invite.mjs            (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

const say = (...a) => console.log(...a);
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start(), who = [];
const page = (d) => d.ev('(document.getElementById("modal")?.classList.contains("on") ? document.getElementById("sheet").innerText : "") + " " + document.body.innerText');
const has = (d, t, ms = 60000) => waitFor(`"${t}" on ${d.name}`, async () => (await page(d)).includes(t), ms);
const beat = (d) => d.ev('MSG.at = 0; pairTick().then(() => 1)');
const close = (d) => d.ev('closeM(); 1');
async function device(name, url, { width = 390, agent = '' } = {}) {
  const d = await S.device('about:blank', { name, width }); who.push(d);
  await S.cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 800, deviceScaleFactor: 2, mobile: width < 600 }, d.tab);
  if (agent) await S.cdp('Network.setUserAgentOverride', { userAgent: agent }, d.tab);
  d.go = (to) => S.cdp('Page.navigate', { url: to }, d.tab);
  await d.go(url); return d;
}
try {
  const a = await device('the inviter', S.base); await S.begin(a);
  // one field, then the chat: nothing is made until the first message, and nobody types their own name
  const first = async (who_, words) => { await a.ev(`draftChat(${JSON.stringify(who_)}, ''); 1`); await waitFor('the empty chat', () => a.ev('!!document.getElementById("msgq")')); await a.ev(`document.getElementById('msgq').value = ${JSON.stringify(words)}; msgSend(); 1`); };
  await a.ev(`goSection('messages'); 1`); await a.press('Connect with a user'); await has(a, 'Add a device I control'); ok('one field asks who', (await a.ev(`document.querySelectorAll('#sheet input').length`)) === 1); await a.shot('invite-1-sheet');
  await a.ev(`closeM(); keepMyName('Ada'); 1`); await first('Bea', 'lunch friday?');
  await waitFor('the ways to send', () => a.ev('!!MSG.sending')); await has(a, 'For one person'); await a.shot('invite-2-send');
  const link = (await a.ev('MSG.sending.link')).replace(/^https?:\/\/[^/]+\//, S.base);
  ok('the words go with a shared link', (await a.ev('MSG.sending.words')) === 'Ada invited you to chat');
  await close(a); await a.go('about:blank');   // the inviter is away
  // ---- somebody who has never opened Foldbase
  const b = await device('the invited', link); await has(b, 'lunch friday?'); await b.shot('invite-3-opened');
  ok('one name and one button, no sign-up', (await page(b)).includes('No sign-up') && (await b.ev(`document.querySelectorAll('#main input').length`)) === 1);
  await b.ev(`document.getElementById('askq').value = 'hi Ada'; askYes(); 1`); await waitFor('the chat', () => b.ev('!!document.getElementById("msgq")'));
  await waitFor('it is left for her', () => b.ev(`MSG.talks.pairs[0].messages.some((m) => m.mine && m.n >= 0)`)); await b.shot('invite-4-replied');
  await b.go('about:blank'); await b.go(S.base); await waitFor('back in the chats', () => b.ev(`typeof U !== 'undefined' && U.sel === 'messages'`), 60000); ok('somebody who only chats comes back to Messages', true);
  await b.go(link); await waitFor('the chat again', () => b.ev(`typeof MSG !== 'undefined' && !MSG.ask && !!document.getElementById('msgq') && document.getElementById('main').innerText.includes('hi Ada')`)); ok('the same link tapped again opens the chat, not "used"', true); await b.shot('invite-5-again');
  await a.go(S.base); await a.ready(); await waitFor('the reply', async () => { await beat(a); return a.ev(`(MSG.talks.pairs[0]?.messages || []).some((m) => m.x === 'hi Ada')`); }); ok('what was sent while the inviter was away arrives', true);
  // ---- links that do not work
  const c = await device('a third', link); await has(c, 'This invite was used'); await has(c, 'Ask them for a new one'); ok('a used link says so, and what to do', true); await c.shot('invite-6-used');
  await c.go('about:blank'); await c.go(link.slice(0, -20)); await has(c, 'This invite is not complete'); ok('a cut link says so', true);
  await c.go('about:blank'); await c.go(S.base + 'link.html#i='); await has(c, 'This invite is not complete'); ok('an empty one too', true);
  await a.ev('MSG.sending = null; 1'); await a.ev(`goSection('messages'); 1`); await first('Cy', 'are you there?'); await waitFor('a second invite', () => a.ev(`!!MSG.sending && MSG.talks.invites.length === 1`)); const link2 = (await a.ev('MSG.sending.link')).replace(/^https?:\/\/[^/]+\//, S.base); await close(a);
  await c.go('about:blank'); await c.go(link2 + ').'); await has(c, 'are you there?'); ok('punctuation after a link is dropped', true);
  // ---- inside another app
  const w = await device('in another app', link2, { agent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 Instagram 300.0' });
  await has(w, 'inside another app'); ok('a browser inside another app is told to open its own', (await page(w)).includes('Copy link') && !(await page(w)).includes('Open in app')); await w.shot('invite-7-in-app');
  // ---- one's own device, apart
  await a.ev(`goSection('shared'); 1`); await has(a, 'MY DEVICES'); await a.ev(`document.querySelector('.card.mine').scrollIntoView({ block: 'center' }); 1`); await a.shot('device-1-shared-page');
  const code = await S.showCode(a); await has(a, 'Gets everything'); await a.shot('device-2-code');
  const beside = await a.ev('BESIDE.code');
  // a person's invite where the device's code goes
  await a.ev(`besideReply(${JSON.stringify(link2)}); 1`); await has(a, 'That is an invite from a person'); ok('an invite is refused where this device waits for its other one', true);
  await c.go('about:blank'); await c.go(S.base); await S.begin(c); await c.ev(`joinOpen(); 1`); await c.ev(`joinGo(${JSON.stringify(link2)}); 1`); await has(c, 'That is an invite from a person'); ok('an invite pasted as a device code is explained', (await c.ev('!MSG.ask'))); await c.shot('device-3-invite-pasted');
  // a device code where an invite goes
  for (const [what, text] of [['the short link', code.url], ['the long code', beside]]) {
    await c.ev(`closeM(); goSection('messages'); msgNew(); 1`); await c.ev(`(() => { const q = document.getElementById('nwq'); q.value = ${JSON.stringify(text)}; msgNewList(); return 1; })()`);
    await has(c, 'Not an invite. A device code'); ok(`a device code (${what}) in New message is named as one, and offers no invite by that name`, (await c.ev('MSG.rows.length')) === 1);
  }
  await c.ev(`MSG.rows[0].run(); 1`); await has(c, 'not for chatting'); await c.shot('device-4-code-in-messages');
  // the other device
  const phone = await device('the other device', code.url); await has(phone, 'Add this device?', 90000); await phone.shot('device-5-scanned');
  ok('it says it gets everything, and offers no invite', (await page(phone)).includes('Gets everything') && !(await page(phone)).includes('This is a person'));
  await has(a, 'press \u201cThis is mine too\u201d'); await a.shot('device-6-shower');
  await phone.press('Not my device'); await has(phone, 'That was a device code'); ok('somebody else is told it was a device code', true); await phone.shot('device-7-not-mine');
  await phone.press('Disconnect'); await waitFor('nothing kept', () => phone.ev('connections(true).then((C) => C.list().length === 0)')); ok('and can leave with nothing connected', true);
  // the confirmation on the one that showed the code
  await a.press('Done'); const c2 = await S.showCode(a), mine = await device('my phone', c2.url); await mine.press('This is mine too'); await has(a, 'Is that your own device?', 90000); await has(a, 'It gets everything here'); await a.shot('device-8-confirm');
  // ---- a computer
  const desk = await device('a computer', S.base, { width: 1200 }); await S.begin(desk);
  await desk.ev(`goSection('messages'); inviteSheet(); 1`); await has(desk, 'Add a device I control'); await desk.shot('desk-1-invite');
  await desk.ev(`closeM(); goSection('shared'); 1`); await has(desk, 'MY DEVICES'); await desk.shot('desk-2-shared');
  await S.showCode(desk); await has(desk, 'Gets everything'); await desk.shot('desk-3-my-device');
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await sleep(200); await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
