// others-people.mjs: four people share a folder; the first one's own Foldbase is then kept, locked and split, on the devices of three people and of a friend of each, after a question, and on no stranger's. Separate real browsers and real WebRTC; the relays are stand-ins on this
// computer and nothing reaches the internet.   node app/e2e/others-people.mjs   (SHOTS=<folder> keeps screenshots)
import assert from 'node:assert/strict';
import { start, waitFor } from './devices.mjs';
import { startNostrRelay } from '../test/nostr-standin.mjs';

const W = await start({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] }), nostr = await startNostrRelay(); let failed = false;
const config = `window.EODB_ROUTES=${JSON.stringify(['relay:' + W.relayUrl])};window.EODB_KEY_RELAY=${JSON.stringify(W.relayUrl)};window.EODB_OTHERS_RELAYS=${JSON.stringify([nostr.url])};window.EODB_ICE=()=>[];window.EODB_OTHERS_NEAR=true;`;
const ok = (s) => console.log('ok  ' + s), inChrome = (d) => W.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, d.tab).then(() => d.ev('Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true }), 1'));
const make = async (name) => { const d = await W.device(undefined, { name, config }); await W.begin(d); await inChrome(d); await d.ev(`localStorage.setItem('eodb-my-name', ${JSON.stringify(name)}), 1`); await d.note('Of ' + name); await waitFor('it is kept', () => d.ev('!UNSAVED')); await waitFor('holding is there', () => d.ev('!!window.EODB_OTHERS')); return d; };
const folders = (d, js) => d.ev(`fdNow().then(async (F) => { ${js} })`), heardOn = (d) => d.ev('peopleCircles().then(() => EODB_OTHERS.people())'), route = (d) => d.ev('peopleRoute()');
try {
  const all = []; for (const l of [['Ada', 'a stranger'], ['Bea', 'Cy', 'Dee'], ['Gus', 'Hal', 'Ivy']]) all.push(...await Promise.all(l.map(make)));
  const [A, C, ...rest] = all, F = rest.slice(0, 3), G = rest.slice(3), B = F[0];   // G: each a friend of one of Ada's friends, and nobody Ada shares with
  for (const d of all) { await d.ev('EODB_OTHERS.tell(true).then(() => { closeM(); return 1; })'); await waitFor(`${d.name} holds`, () => d.ev('EODB_OTHERS.state().holding')); } ok('all eight hold');
  const share = async (a, title, l) => { const id = await folders(a, `return (await F.make(${JSON.stringify(title)})).id;`); for (const d of l) { const link = await folders(a, `return String(await F.invite(${JSON.stringify(id)}, { edit: true }));`); await folders(d, `return (await F.join(${JSON.stringify(link)})).id;`); } };
  await Promise.all(F.map((d, i) => share(d, 'Work', [G[i]]))); await waitFor('they have heard their own friends', async () => { await Promise.all([...F, ...G].map(heardOn)); return (await Promise.all(F.map((d) => d.ev('EODB_OTHERS.persons()')))).every((n) => n === 1); }, 200000); ok('each of three has a friend of their own');
  await share(A, 'Trip', F); ok('Ada shares a folder with the three');
  assert.equal(await A.ev('EODB_OTHERS.people()'), 0);
  await waitFor('Ada has heard their keys', async () => { await Promise.all(F.map(heardOn)); return await heardOn(A) === 3 && await A.ev('EODB_OTHERS.persons()') === 3; }, 200000); ok('Ada has the key of each');
  assert.equal(await heardOn(C), 0); assert.equal(await B.ev('EODB_OTHERS.state().held'), 0);
  // what comes by itself
  await waitFor('the question', async () => { await A.ev('peopleByItself().then(() => 1)'); return A.ev('!!document.getElementById("peopletell")'); }, 60000);
  await A.shot('people-asked'); assert.equal(await route(A), false); await A.press('Keep copies'); ok('Ada was asked first, and said yes');
  const st = () => A.ev('EODB_OTHERS.placeOf(EODB_OTHERS.withPeople(ENGINE.name))?.state()');
  const s = await waitFor('every piece split over their devices', async () => { const x = await st(); if (x && x.pieces > 0 && x.safe === x.pieces && x.want === 6) return x; await A.ev('ENGINE.syncOnce().then(() => 1)').catch(() => {}); return null; }, 300000).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await st()) + await A.ev('JSON.stringify({ routes: ENGINE.routeList() })')); });
  assert.deepEqual([s.holders, s.need, s.far], [6, 3, 3]); for (const d of [...F, ...G]) assert.ok(await d.ev('EODB_OTHERS.state().held') > 0); assert.equal(await C.ev('EODB_OTHERS.state().held'), 0); ok(`${s.pieces} of ${s.pieces} pieces are split between three friends and a friend of each, any 3 give them back; the stranger has 0`);
  assert.ok(!JSON.stringify(nostr.stored()).includes(await A.ev('Object.values(Object.values(JSON.parse(localStorage.getItem("eodb-hold-people")))[0])[0]'))); ok('no public note names the key Ada calls');
  await A.ev('U.setsec = "backup", goSection("profile"), 1'); await waitFor('the line in Settings', () => A.ev(`document.getElementById("others")?.innerText.includes("7 of 7 pieces are split between 6 people".replaceAll("7", ${s.pieces}))`)); await A.ev('document.getElementById("others").scrollIntoView({ block: "center" }), 1'); await A.shot('people-settings');
  await A.reload(); await inChrome(A); await waitFor('the same after a reload', async () => { await A.ev('window.EODB_OTHERS && ENGINE.syncOnce().then(() => 1)').catch(() => {}); const x = await st(); return x && x.holders === 6 && x.safe === x.pieces; }, 200000).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await st()) + await A.ev('JSON.stringify({ persons: EODB_OTHERS.persons(), near: Object.values(JSON.parse(localStorage.getItem("eodb-hold-near"))).map((x) => Object.values(x).map((d) => [d.t.length, d.via.length])), why: EODB_OTHERS.state().why })')); }); ok('after a reload it goes on by itself');
  const before = await B.ev('EODB_OTHERS.state().held'); await A.ev('peopleKeep(false).then(() => 1)'); await waitFor('asked back', async () => await B.ev('EODB_OTHERS.state().held') < before, 60000); await A.ev('peopleByItself().then(() => 1)'); assert.equal(await route(A), false); ok('turned off: Bea\'s device let the pieces go, and it stays off');
  assert.deepEqual(W.errors, []); ok('no error on any page');
} catch (e) { failed = true; console.error('FAILED', e); console.error('page errors:', W.errors.slice(0, 5)); }
await W.stop(); await nostr.close(); process.exit(failed ? 1 : 0);
