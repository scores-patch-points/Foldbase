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
  const f = await S.device(c.url, { name: 'the friend', width: 390 }); who.push(f); await f.ready(); await f.says('Not my device', 90000); await f.shot('2-friend-connected');
  await a.says('Connected', 60000); await a.shot('3-computer-connected');
  ok('the code gave the friend nothing: no document, no name of one', !(await dump(f)).includes('Lentil') && !(await f.titles()).includes('Lentil soup'));
  ok('the friend has their own Foldbase', (await f.ev('ENGINE.role')) !== 'guest' && (await namesOf(f)).root !== (await namesOf(a)).root);
  // ---- "Not my device", then "Chat only": the same connection is a chat, on both
  await f.press('Not my device'); await f.says('device code'); await f.shot('2b-not-my-device'); await f.ev(`document.getElementById('cxme').value = 'Fern'`); await a.ev(`keepMyName('Ada')`); await f.press('Chat only');
  const talk = (d) => d.ev(`pairsNow().then((P) => P.list().pairs.map((p) => ({ id: p.id, name: p.name, said: p.messages.map((m) => m.x) })))`), beat = (d) => d.ev('MSG.at = 0; cxTick().then(() => pairTick()).then(() => 1)');
  const meets = (x, y, what, ms = 90000) => waitFor(what, async () => { await beat(x); await beat(y); return (await talk(x)).length === 1 && (await talk(y)).length === 1; }, ms);
  await waitFor('the chat on the friend\u2019s screen', async () => (await talk(f)).length === 1); await meets(a, f, 'the same chat on both'); await waitFor('names', async () => { await beat(a); await beat(f); return (await talk(a))[0].name === 'Fern' && (await talk(f))[0].name === 'Ada'; }); ok('somebody met by a code is in Messages on both, under the name they gave', true);
  const chat = (await talk(f))[0].id; await f.ev(`pairsNow().then((P) => P.send('${chat}', 'hello from Fern')).then(() => 1)`); await waitFor('the first words', async () => { await beat(f); await beat(a); return (await talk(a))[0].said.includes('hello from Fern'); }); ok('and can write there', true); await f.shot('3b-friend-chat');
  // ---- the same code again
  const thief = await S.device(c.url, { name: 'a second reader' }); await waitFor('a no', async () => (await thief.ev('document.body.innerText')).includes('already used'), 60000); ok('a code already used is refused', true); await thief.shot('4-replayed'); await thief.close();
  // ---- one thing is shared
  await a.ev(`connections(true).then((C) => cxOpen(C.list()[0].id)).then(() => 1)`); await a.says('FROM YOU'); await a.press('Send'); await a.shot('5-share');
  await a.says('Lentil soup'); await a.ev(`[...document.querySelectorAll('#cxpick .srow')].find((x) => x.innerText.includes('Lentil soup')).click()`); await waitFor('it is sent', () => a.ev('MSG.talks.pairs.some((p) => p.messages.some((m) => m.mine && m.card && m.card.k === "thing"))'), 60000);
  const fl = (await links(f))[0]; await f.ev(`goSection('shared')`); await f.ev(`cxOpen('${fl.id}')`); await f.says('Lentil soup', 60000); await f.shot('6-friend-sees');
  let held = await dump(f); ok('the friend got what was shared, and only that', held.includes('the words of Lentil soup') && !held.includes('Private diary'));
  await f.ev(`cxKeep('${fl.id}')`); await f.sees('Lentil soup'); ok('the friend can keep a copy', true); await f.ev('closeM()');
  const beforeMerge = await f.ev(`connections(true).then((C) => C.engine('${fl.id}')).then((E) => JSON.stringify([E.members().map((m) => [m.pub, m.name]), E.devices().map((x) => x.pub)]))`);
  // ---- the phone: scans, then "This is mine too"
  await a.ev('closeM(); 1'); c = await S.showCode(a);
  const b = await S.device(c.url, { name: 'the phone', width: 390 }); who.push(b); await b.ready(); await b.says('This is mine too', 90000); await a.says('Connected', 60000); await b.shot('7-phone-choice');
  ok('before the password the phone has nothing either', !(await dump(b)).includes('Lentil'));
  const n = await S.askMine(a, b, PASSWORD); ok('the new device shows the number, and the other asks for it without showing it', n.nb.replace(/\D/g, '').length === 6 && !n.na.replace(/\D/g, '').includes(n.nb.replace(/\D/g, '')), JSON.stringify(n));
  await a.shot('8-computer-asked');
  await b.type('#cxpw', 'seven loud herons'); await b.says('That is not it', 60000); await b.shot('9-wrong-password'); ok('a wrong password is refused, and nothing came', !(await dump(b)).includes('Lentil'));
  const t0 = Date.now(); await b.type('#cxpw', PASSWORD); await waitFor('the phone in the same Foldbase', async () => (await b.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 120000);
  await b.ready(); await b.sees('Private diary'); ok(`the password merges: everything is on the phone (${((Date.now() - t0) / 1000).toFixed(1)} s)`, true); await b.shot('10-phone-merged');
  await a.says('It worked', 60000); await a.shot('11-computer-merged'); await a.press('Close');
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
  await waitFor('the chat on the phone', async () => { await beat(b); return ((await talk(b))[0] || { said: [] }).said.includes('hello from Fern'); }, 90000); ok('the chat is on the phone too', true);
  // ---- somebody met by an invite: the same one connection, the other way round
  const link = await a.ev(`pairsNow().then((P) => P.invite({ name: 'Gil', me: 'Ada' })).then((x) => x.link)`), g = await S.device(link.replace(/^https?:\/\/[^/]+\//, S.base), { name: 'the invited', width: 390 }); who.push(g);
  await waitFor('the invite', () => g.ev(`(document.getElementById('main') || document.body).innerText.includes('invited you to chat')`), 90000); await g.shot('11b-invite'); await g.ev(`keepMyName('Gil'); askYes(); 1`);
  await waitFor('the invited in the chats', async () => { await beat(a); return (await talk(a)).some((p) => p.name === 'Gil'); }, 90000); const gil = (await talk(a)).find((p) => p.name === 'Gil').id;
  await a.ev(`cxWith('${gil}').then(() => 1)`); await a.says('FROM YOU', 60000); await a.shot('11c-share-with-invited'); await a.press('Send');
  await a.says('Lentil soup'); await a.ev(`[...document.querySelectorAll('#cxpick .srow')].find((x) => x.innerText.includes('Lentil soup')).click()`); await waitFor('it is sent', () => a.ev(`MSG.talks.pairs.some((p) => p.id === "${gil}" && p.messages.some((m) => m.mine && m.card && m.card.k === "thing"))`), 60000); await a.ev('closeM(); 1');
  await waitFor('the thing at the invited', async () => { await beat(a); await beat(g); return (await links(g)).length === 1 && (await dump(g)).includes('the words of Lentil soup'); }, 90000); ok('somebody met by an invite can be given a thing over the same connection', true);
  { const strip = (t) => new Set((t.match(/[0-9a-f]{16,}/g) || [])), x = strip(await dump(f)), y = strip(await dump(g)), hosts = JSON.stringify(await a.ev(`ENGINE.view().filter((e) => e.op === 'doc+').map((e) => e.body.id)`)); const both = [...x].filter((h) => y.has(h) && !hosts.includes(h)); for (const [w, N] of [['computer', A], ['phone', B]]) for (const [k, v] of Object.entries(N)) if (v && String(v).length >= 6 && (await dump(g)).includes(String(v))) both.push(`${w} ${k}`); say('  in both contacts\u2019 hands: ' + both.slice(0, 6).join(', ')); ok('the two contacts hold no key or id of the person in common', !both.length, both.slice(0, 4).join(', ')); }
  // ---- the phone is taken out
  const pubB = B.pub;
  await a.ev(`removeNow('${pubB}')`); await waitFor('the removal', () => a.ev(`!U.removing && !ENGINE.devices().some((d) => d.pub === '${pubB}')`), 60000);
  await a.note('After the phone was lost'); await a.ev('ENGINE.syncOnce().then(() => 1)'); await sleep(6000); ok('a removed device gets nothing new', !(await b.titles()).includes('After the phone was lost')); ok('and keeps what it had, as the screen says', (await b.titles()).includes('Private diary'));
  const now = await waitFor('new keys', async () => { const L = await links(a), r = L.find((x) => x.pair === chat); return r && r.id !== fl.id && r.id; }, 60000); ok('the friend\u2019s connection goes on under new keys', now !== fl.id);
  await a.ev(`connections(true).then(async (C) => { await C.share(C.ofPair('${chat}').id, { doc: ENGINE.view().find((e) => e.op === 'doc+' && e.body.title === 'After the phone was lost').body.id }); await C.tend(); })`);
  await f.ev('cxTick()'); await waitFor('the friend to follow', async () => { await f.ev('cxTick()'); const L = await links(f); return L.length === 1 && L[0].id === now; }, 90000);
  await waitFor('the new thing at the friend', async () => (await dump(f)).includes('the words of After the phone was lost'), 90000); ok('the friend follows by itself, and gets what is shared after', true);
  const sent = 'said after the phone was lost'; await a.ev(`pairsNow().then((P) => P.send('${chat}', '${sent}')).then(() => 1)`); await waitFor('the chat to go on', async () => { await beat(a); await beat(f); return (await talk(f))[0].said.includes(sent); }, 90000); ok('the chat goes on under a new secret', true);
  await beat(b).catch(() => {}); ok('the lost phone cannot read the chat any more', !JSON.stringify(await talk(b)).includes(sent));
  ok('the lost phone cannot read that', !(await dump(b)).includes('After the phone was lost'));
  await a.ev(`goSection('shared')`); await a.shot('12-shared-page');
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
