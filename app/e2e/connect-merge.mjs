// connect-merge.mjs: "connect, then merge" on the real screens, with three separate browsers and a real relay on this computer. A person's computer and phone, and a friend. Made-up data; nothing reaches the internet.
// A code connects and gives nothing; one thing is shared with the friend; the phone merges with the password (a wrong one is refused); a used code is refused; the friend and the relay hold nothing that says the two devices are
// one person's; a removed phone gets nothing new, and the friend's connection goes on.
//
//   node app/e2e/connect-merge.mjs            (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

const PASSWORD = 'seven quiet herons', say = (...a) => console.log(...a);
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start(); let who = [];
/** every readable value a device holds: the entries of its Foldbase and its links, its settings, its sealed notes */
const dump = (d) => d.ev(`(async () => {
  const C = await connections(true), out = [JSON.stringify(ENGINE.view()), JSON.stringify(ENGINE.report()), JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), JSON.stringify(await ENGINE.heldNote('connect'))];
  for (const r of C.list()) { const E = await C.engine(r.id); await E.syncOnce(); out.push(JSON.stringify(E.view()), JSON.stringify(E.report()), JSON.stringify(E.members()), JSON.stringify(E.devices()), JSON.stringify(E.networkSummary()), JSON.stringify(E.routeList()), JSON.stringify(E.syncMap())); }
  return out.join('\\n'); })()`);
/** everything that names a device or its Foldbase on `d` */
const namesOf = (d) => d.ev(`(async () => ({ root: ENGINE.rootPub, pub: ENGINE.devicePub, id: ENGINE.devicePub.slice(0, 8), code: await ENGINE.myCode().catch(() => ''), device: ENGINE.deviceName, node: ENGINE.nodeId, box: (ENGINE.members().find((m) => m.self) || {}).box }))()`);
const links = (d) => d.ev('connections(true).then((C) => C.list())');
try {
  const a = await S.device(S.base, { name: 'the computer' }); who.push(a); await S.begin(a);
  await a.note('Lentil soup'); await a.note('Private diary'); await a.ev('keepNow().then(() => 1)');
  // ---- a friend scans, and gets a connection
  let c = await S.showCode(a); say(`the code took ${c.seconds.toFixed(1)} s`); ok('the code is there within a few seconds', c.seconds < 6, c.seconds + ' s'); await a.shot('1-code');
  const f = await S.device(c.url, { name: 'the friend', width: 390 }); who.push(f); await f.ready(); await f.says('Just connect', 90000); await f.shot('2-friend-connected');
  await a.says('Connected', 60000); await a.shot('3-computer-connected');
  ok('the code gave the friend nothing: no document, no name of one', !(await dump(f)).includes('Lentil') && !(await f.titles()).includes('Lentil soup'));
  ok('the friend has their own Foldbase', (await f.ev('ENGINE.role')) !== 'guest' && (await namesOf(f)).root !== (await namesOf(a)).root);
  await f.press('Just connect');
  // ---- the same code again
  const thief = await S.device(c.url, { name: 'a second reader' }); await waitFor('a no', async () => (await thief.ev('document.body.innerText')).includes('already used'), 60000); ok('a code already used is refused', true); await thief.shot('4-replayed'); await thief.close();
  // ---- one thing is shared
  await a.press('Share something'); await a.says('Lentil soup'); await a.shot('5-share');
  await a.ev(`[...document.querySelectorAll('#cxpick .mrow')].find((x) => x.innerText.includes('Lentil soup')).querySelector('input').click()`); await a.says('Shared.', 60000);
  const fl = (await links(f))[0]; await f.ev(`goSection('shared')`); await f.ev(`cxOpen('${fl.id}')`); await f.says('Lentil soup', 60000); await f.shot('6-friend-sees');
  let held = await dump(f); ok('the friend got what was shared, and only that', held.includes('the words of Lentil soup') && !held.includes('Private diary'));
  await f.ev(`cxKeep('${fl.id}')`); await f.sees('Lentil soup'); ok('the friend can keep a copy', true); await f.ev('closeM()');
  const beforeMerge = await f.ev(`connections(true).then((C) => C.engine('${fl.id}')).then((E) => JSON.stringify([E.members().map((m) => [m.pub, m.name]), E.devices().map((x) => x.pub)]))`);
  // ---- the phone: scans, then "This is mine too"
  await a.press('Done'); c = await S.showCode(a);
  const b = await S.device(c.url, { name: 'the phone', width: 390 }); who.push(b); await b.ready(); await b.says('This is mine too', 90000); await a.says('Connected', 60000); await b.shot('7-phone-choice');
  ok('before the password the phone has nothing either', !(await dump(b)).includes('Lentil'));
  const n = await S.askMine(a, b, PASSWORD); ok('both screens show the same number', n.na === n.nb && n.na.length >= 6, JSON.stringify(n));
  await a.shot('8-computer-asked');
  await b.type('#cxpw', 'seven loud herons'); await b.says('That is not it', 60000); await b.shot('9-wrong-password'); ok('a wrong password is refused, and nothing came', !(await dump(b)).includes('Lentil'));
  const t0 = Date.now(); await b.type('#cxpw', PASSWORD); await waitFor('the phone in the same Foldbase', async () => (await b.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 120000);
  await b.ready(); await b.sees('Private diary'); ok(`the password merges: everything is on the phone (${((Date.now() - t0) / 1000).toFixed(1)} s)`, true); await b.shot('10-phone-merged');
  await a.says('It is yours now', 60000); await a.shot('11-computer-merged'); await a.press('Done');
  await b.note('Written on the phone'); await a.sees('Written on the phone'); ok('and it goes both ways', true);
  await waitFor('the computer to list the phone as its own', () => a.ev('ENGINE.ownDevices().own.length === 1'), 60000); ok('the computer knows the phone as its own', true);
  await waitFor('the phone to have the friend', async () => (await links(b)).length === 1, 90000); ok('the phone holds the connection to the friend too', true);
  // ---- what the friend, and the relay, could find out
  await b.ev(`connections(true).then(async (C) => { await C.share(C.list()[0].id, { doc: ENGINE.view().find((e) => e.op === 'doc+' && e.body.title === 'Written on the phone').body.id }); await C.tend(); })`);
  await f.ev('cxTick()'); await waitFor('the phone\u2019s share at the friend', async () => (await dump(f)).includes('the words of Written on the phone'), 90000); ok('what the phone shares reaches the friend by the same connection', true);
  held = await dump(f); const A = await namesOf(a), B = await namesOf(b); let found = [];
  for (const [w, N] of [['computer', A], ['phone', B]]) for (const [k, v] of Object.entries(N)) if (v && String(v).length >= 6 && held.includes(String(v))) found.push(`${w} ${k}`);
  ok('nothing the friend holds names the person\u2019s Foldbase or either device', !found.length, found.join(', '));
  const afterMerge = await f.ev(`connections(true).then((C) => C.engine('${fl.id}')).then((E) => JSON.stringify([E.members().map((m) => [m.pub, m.name]), E.devices().map((x) => x.pub)]))`);
  ok('the friend sees one other end, the same as before', beforeMerge === afterMerge, beforeMerge + ' / ' + afterMerge);
  ok('the friend sees no word of a device list', !/"op":"(dev=|own=|acct-pair\+)"/.test((await f.ev(`connections(true).then((C) => C.engine('${fl.id}')).then((E) => JSON.stringify(E.view()))`))));
  const wire = S.wire.map((r) => r.method + ' ' + r.url + ' ' + JSON.stringify(r.headers) + ' ' + Buffer.concat(r.sent).toString('latin1')).join('\n'), store = [...(S.relay.store || new Map())].map(([k, v]) => k + ' ' + Buffer.from(v).toString('latin1')).join('\n');
  found = []; for (const [w, N] of [['computer', A], ['phone', B]]) for (const [k, v] of Object.entries(N)) if (k !== 'root' && v && String(v).length >= 8) { if (wire.includes(String(v))) found.push(`${w} ${k} (sent)`); if (store.includes(String(v))) found.push(`${w} ${k} (kept)`); }
  // the Foldbase's own public key is told to the relay by the device that made it, to keep others out of its box (relay-box.mjs claimFor): it says which box is that Foldbase's, before and after a change of key, and no device's name
  ok('the relay is never told a device\u2019s key, name or code', !found.length, found.join(', ')); ok('nor any word written', !/Lentil|Private diary|herons/.test(wire + store));
  // ---- the phone is taken out
  const pubB = B.pub, renewed = async () => (await links(a))[0].id;
  await a.ev(`removeNow('${pubB}')`); await waitFor('the removal', () => a.ev(`!U.removing && !ENGINE.devices().some((d) => d.pub === '${pubB}')`), 60000);
  await a.note('After the phone was lost'); await a.ev('ENGINE.syncOnce().then(() => 1)'); await sleep(6000); ok('a removed device gets nothing new', !(await b.titles()).includes('After the phone was lost')); ok('and keeps what it had, as the screen says', (await b.titles()).includes('Private diary'));
  const now = await renewed(); ok('the friend\u2019s connection goes on under new keys', now !== fl.id);
  await a.ev(`connections(true).then(async (C) => { await C.share(C.list()[0].id, { doc: ENGINE.view().find((e) => e.op === 'doc+' && e.body.title === 'After the phone was lost').body.id }); await C.tend(); })`);
  await f.ev('cxTick()'); await waitFor('the friend to follow', async () => { await f.ev('cxTick()'); const L = await links(f); return L.length === 1 && L[0].id === now; }, 90000);
  await waitFor('the new thing at the friend', async () => (await dump(f)).includes('the words of After the phone was lost'), 90000); ok('the friend follows by itself, and gets what is shared after', true);
  ok('the lost phone cannot read that', !(await dump(b)).includes('After the phone was lost'));
  await a.ev(`goSection('shared')`); await a.shot('12-shared-page');
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
