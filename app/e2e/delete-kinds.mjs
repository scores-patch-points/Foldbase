// delete-kinds.mjs: the kinds of delete on the real screens: the owner's computer, their phone (added by code, so marked as theirs) and an invited person, on a real relay on this computer.
//   node app/e2e/delete-kinds.mjs            (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

const say = (...a) => console.log(...a);
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start(); const who = [];
try {
  const a = await S.device(S.base, { name: 'the computer', scale: 2 }); who.push(a); await S.begin(a);
  await a.note('seed'); await a.ev('keepNow().then(() => 1)');
  const { url } = await S.showCode(a);
  const b = await S.device(url, { name: 'the phone', width: 390, scale: 2 }); who.push(b);
  await b.ready(); await b.says('This is mine too', 90000); await S.askMine(a, b, 'nine patient otters'); await b.type('#cxpw', 'nine patient otters');
  await waitFor('one Foldbase', async () => (await b.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 120000);
  await b.ready(); await b.sees('seed'); await waitFor('the verdict', () => a.ev('/^It worked/.test(document.getElementById("cxend")?.innerText || "")'), 300000); await a.ev('document.getElementById("cxask")?.remove(); closeM(); 1');
  await waitFor('the phone is the owner\'s', () => b.ev('ENGINE.ownerHere()'), 90000); ok('the phone added by code may delete for the owner', true);
  const link = await a.ev('ENGINE.share({ edit: true }).then((l) => l)');
  const c = await S.device(S.base, { name: 'the invited', width: 390, scale: 2 }); who.push(c); await S.begin(c);
  await c.ev(`joinGo(${JSON.stringify(link)}); 1`); await sleep(2000);
  await waitFor('the invited in the same Foldbase', async () => (await c.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 120000);
  await c.ready(); await c.sees('seed'); ok('the invited person is in', !(await c.ev('ENGINE.ownerHere()')));

  // the things
  await a.ev(`(async () => {
    await appendQ('ws+', { id: 'wsx', name: 'Work' });
    for (const n of ['one', 'two', 'three']) await appendQ('doc+', { id: 'note-' + n, ws: 'w1', title: 'note ' + n, kind: 'note' });
    await appendQ('tb+', { id: 'tb1', ws: 'wsx', name: 'Parts' }); await appendQ('fld+', { tb: 'tb1', id: 'f1', n: 'Name', t: 'text' });
    await appendQ('row+', { tb: 'tb1', id: 'r1', v: { f1: 'Bolt' } }); await appendQ('row+', { tb: 'tb1', id: 'r2', v: { f1: 'Nut' } });
    for (const n of ['Ada', 'Bea']) await appendQ('ct-out+', { id: 'ct' + n, name: n, emails: [], phones: [] });
    for (const n of ['tides', 'harbour']) await appendQ('browse+', { k: 'bm', id: n, url: 'https://' + n + '.test/', title: n });
    for (const n of ['a', 'b']) await appendQ('file+', { hash: 'hash' + n, name: n + '.txt', size: 3, type: 'text/plain', ws: 'w1' });
    D = fold(); render(); return 1; })()`);
  const eid = (d, expr) => d.ev(`(() => { const e = LOG.find((x) => ${expr}); return e ? e.id : ''; })()`);
  const things = { document: `x.op === 'doc+' && x.body.id === 'note-one'`, row: `x.op === 'row+' && x.body.id === 'r1'`, contact: `x.op === 'ct-out+' && x.body.name === 'Ada'`, bookmark: `x.op === 'browse+' && x.body.id === 'tides'`, file: `x.op === 'file+' && x.body.hash === 'hasha'` };
  for (const d of [b, c]) await waitFor('the things on ' + d.name, async () => { for (const q of Object.values(things)) if (!(await eid(d, q))) return false; return true; }, 120000);
  const dead = (d, id) => d.ev(`(() => { refreshLog(); return H.deadSet(LOG).has(${JSON.stringify(id)}); })()`);

  // the invited person: no Delete for the owner's things, Hide instead
  await c.ev(`recordSheet('tb1', 'r2'); 1`); await sleep(500); const cs = await c.text(); ok('invited: Hide, not Delete, on the owner\'s row', cs.includes('Hide') && !cs.includes('Delete'), cs); await c.shot('invited-row'); await c.ev('closeM(); 1');
  const cid = await eid(c, things.document); await c.ev(`delMore('${cid}'); 1`); await sleep(400); const cm = await c.text(); ok('invited: no Delete forever', !cm.includes('Delete forever') && cm.includes('Remove from this device'), cm); await c.shot('invited-more'); await c.ev('closeM(); 1');
  // even by force
  await c.ev(`ENGINE.append('retract', { of: '${cid}' }); ENGINE.append('dev=', { device: ENGINE.devicePub, deletes: true }); ENGINE.append('tomb+', { of: '${cid}', kind: 'note' }); ENGINE.settle().then(() => ENGINE.syncOnce()).then(() => 1)`);
  await sleep(8000); await a.ev('ENGINE.syncOnce().then(() => 1)'); ok('invited, by force: the owner keeps it', !(await dead(a, cid)) && !(await dead(b, cid)));

  // the phone deletes; the computer follows. What the invited person holds from the phone is noted first: it must not grow by the deleting
  const phone = (await b.ev('ENGINE.devicePub')).slice(0, 8), fromPhone = () => c.ev(`ENGINE.syncOnce().then(() => JSON.stringify(ENGINE.raw().filter((e) => String(e.by).startsWith('guest.${phone}.') && e.kind !== 'signature').map((e) => e.kind).sort()))`);
  await sleep(12000); const before = await fromPhone();
  for (const [kind, q] of Object.entries(things)) {
    const id = await eid(b, q);
    await b.ev(`trash('${id}', '${kind}').then(() => 1)`);
    await waitFor(kind + ' gone on the computer', () => dead(a, id), 90000); ok(`${kind}: Delete on the phone reaches the computer`, true);
  }
  await sleep(6000); const after = await fromPhone(); ok('invited: nothing from the phone for any of those deletions', before === after, before + ' -> ' + after);
  const held = await c.ev(`(() => { const raw = ENGINE.raw().filter((e) => !String(e.by).startsWith('guest.' + ENGINE.devicePub.slice(0, 8))); return JSON.stringify({ marks: raw.filter((e) => e.kind === 'device-set' && e.body && ('deletes' in e.body || e.body.mine === true)).length, opens: ENGINE.ownRead().size, named: raw.filter((e) => !['capability', 'signature', 'box-key'].includes(e.kind) && JSON.stringify(e.body).includes(${JSON.stringify(await b.ev('ENGINE.devicePub'))})).map((e) => e.kind) }); })()`);
  // typed gap, older than the kinds of delete: the mail, calendar and contacts key is handed to each of the person's devices by name (pim-seal.mjs, `pim-key+` { to })
  const h = JSON.parse(held); ok('invited: nothing held for deleting says the phone is the owner\'s', h.marks === 0 && h.opens === 0 && h.named.every((k) => k === 'pim-key'), held);
  if (h.named.length) say('  STILL LINKS THEM (not from deleting): ' + h.named.join());
  await b.ev(`U.sel = 'bin'; render(); 1`); await sleep(600); await b.shot('phone-bin');
  await a.ev(`U.sel = 'bin'; render(); 1`); await sleep(600); await a.shot('computer-bin');
  const bin = await a.ev(`binItems().map((x) => x.kind).sort().join()`); ok('all of them are in the bin', ['bookmark', 'contact', 'file', 'note', 'row'].every((k) => bin.includes(k)), bin);
  const first = await a.ev(`binItems().find((x) => x.kind === 'note').eid`);
  await a.ev(`restoreBin('${first}').then(() => 1)`); await waitFor('restored on the phone', async () => !(await dead(b, first)), 90000); ok('Restore brings it back everywhere', true);

  // the dots, forever, hide, remove
  const two = await eid(b, `x.op === 'doc+' && x.body.id === 'note-two'`);
  await b.ev(`delMore('${two}', { del: true }); 1`); await sleep(400); await b.shot('phone-more');
  await b.ev(`delForever(); 1`); await sleep(400); await b.shot('phone-forever'); await b.ev(`delForeverNow().then(() => 1)`);
  await waitFor('gone for good on the computer', () => a.ev(`ENGINE.view().some((e) => e.op === 'tomb+' && e.body.of === '${two}')`), 90000); ok('Delete forever from the phone', true);
  const three = await eid(a, `x.op === 'doc+' && x.body.id === 'note-three'`);
  const has = (d, id) => d.ev(`(() => { refreshLog(); return LOG.some((e) => e.id === '${id}'); })()`);
  await a.ev(`delHide('${three}').then(() => 1)`);
  await waitFor('hidden on the phone', async () => !(await has(b, three)), 90000); await sleep(3000); ok('Hide: gone on both of the owner\'s, not for the invited', !(await has(a, three)) && (await has(c, three)));
  await a.ev(`U.sel = 'bin'; render(); 1`); await sleep(600); await a.shot('computer-hidden');
  await a.ev(`delShow('${three}').then(() => 1)`); await waitFor('shown again on the phone', () => has(b, three), 90000); ok('Show brings it back', true);
  await b.ev(`DELNOW = { ids: ['${three}'], o: {} }; delHere().then(() => 1)`); await sleep(3000); ok('Remove from this device: only there', !(await has(b, three)) && (await has(a, three)) && (await has(c, three)));
  await a.ev(`U.sel = 'notes'; render(); 1`); await sleep(500); const note = await eid(a, `x.op === 'doc+' && x.body.id === 'note-three'`); ok('still on the computer', !!note);
  await a.ev(`noteOpen('note-three'); 1`); await sleep(800); await a.ev(`document.querySelector('#sheet .kedmore')?.setAttribute('open', ''); 1`); await sleep(300); await a.shot('computer-note-menu');
  await a.ev('closeM(); 1'); await a.ev(`U.sel = 'net'; render(); 1`);
  // messages: somebody invited to talk
  const d = await S.device('about:blank', { name: 'the friend', width: 390, scale: 2 }); who.push(d);
  await a.ev(`closeM(); keepMyName('Ada'); goSection('messages'); draftChat('Bea', ''); 1`); await waitFor('the empty chat', () => a.ev('!!document.getElementById("msgq")')); await a.ev(`document.getElementById('msgq').value = 'lunch friday'; msgSend(); 1`);
  await waitFor('an invite', () => a.ev('!!MSG.sending'), 90000); const inv = (await a.ev('MSG.sending.link')).replace(/^https?:\/\/[^/]+\//, S.base); await a.ev('closeM(); 1');
  await S.cdp('Page.navigate', { url: inv }, d.tab); await waitFor('the words on the friend', async () => (await d.ev('document.body.innerText')).includes('lunch friday'), 90000);
  await d.ev(`document.getElementById('askq').value = 'yes please'; askYes(); 1`); await waitFor('the chat', () => d.ev('!!document.getElementById("msgq")'), 90000);
  const beat = (x) => x.ev('MSG.at = 0; pairTick().then(() => 1)');
  const texts = (x) => x.ev(`(MSG.talks.pairs[0]?.messages || []).map((m) => m.x).join('|')`);
  const until = (x, t, there = true) => waitFor(`${t} ${there ? 'on' : 'gone from'} ${x.name}`, async () => { await beat(x); return (await texts(x)).includes(t) === there; }, 120000);
  await until(a, 'yes please'); await until(b, 'yes please');
  await a.ev(`(async () => { const p = await pairsNow(); await p.send(MSG.talks.pairs[0].id, 'wrong room'); await p.send(MSG.talks.pairs[0].id, 'see you'); })().then(() => 1)`);
  await until(d, 'wrong room'); await until(b, 'see you');
  const open = (x) => x.ev(`goSection('messages'); MSG.at = 0; pairTick().then(() => { MSG.open = { via: 'pair', id: MSG.talks.pairs[0].id }; msgDraw(); return 1; })`);
  const keyOf = (x, t) => x.ev(`(() => { const c = MSG.talks.pairs[0], m = c.messages.find((y) => y.x === ${JSON.stringify(t)}); return 'pair|' + c.id + '|' + m.id; })()`);
  await open(a).catch((e) => say('  (open: ' + e.message + ')')); await sleep(600);
  await a.ev(`msgMore(${JSON.stringify(await keyOf(a, 'wrong room'))}); 1`); await sleep(400); const sheet = await a.text(); ok('your own message: Delete and Take back', sheet.includes('Delete') && sheet.includes('Take back'), sheet); await a.shot('computer-message-more');
  await a.ev(`delTakeBack(); 1`); await sleep(400); await a.shot('computer-takeback'); ok('Take back says they may have a copy', (await a.text()).includes('copy'));
  await a.ev(`delTakeBackNow().then(() => 1)`); await until(d, 'wrong room', false); await until(b, 'wrong room', false); ok('Take back: gone for the friend and on the phone', true);
  await d.ev(`msgMore(${JSON.stringify(await keyOf(d, 'lunch friday'))}); 1`); await sleep(400); const theirs = await d.text(); ok('their message: no Take back', !theirs.includes('Take back'), theirs); await d.shot('friend-message-more'); await d.ev('closeM(); 1');
  await open(b).catch((e) => say('  (open: ' + e.message + ')')); await sleep(600);
  await b.ev(`msgMore(${JSON.stringify(await keyOf(b, 'see you'))}); 1`); await sleep(400); await b.shot('phone-message-more');
  await b.ev(`delDo().then(() => 1)`); await until(a, 'see you', false); await beat(d); ok('a message deleted on the phone goes on the computer, not for the friend', (await texts(d)).includes('see you'));
  await a.shot('computer-thread');
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
