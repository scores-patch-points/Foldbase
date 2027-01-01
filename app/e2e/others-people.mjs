// others-people.mjs: two people share a folder; the first one's own Foldbase is then kept, locked, on the other's device, after a question, and on no stranger's. Separate real browsers and real WebRTC; the relays are stand-ins on this
// computer and nothing reaches the internet.   node app/e2e/others-people.mjs   (SHOTS=<folder> keeps screenshots)
import assert from 'node:assert/strict';
import { start, waitFor } from './devices.mjs';
import { startNostrRelay } from '../test/nostr-standin.mjs';

const W = await start({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] }), nostr = await startNostrRelay(); let failed = false;
const config = `window.EODB_ROUTES=${JSON.stringify(['relay:' + W.relayUrl])};window.EODB_KEY_RELAY=${JSON.stringify(W.relayUrl)};window.EODB_OTHERS_RELAYS=${JSON.stringify([nostr.url])};window.EODB_ICE=()=>[];window.EODB_OTHERS_NEAR=true;`;
const ok = (s) => console.log('ok  ' + s), inChrome = (d) => W.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, d.tab).then(() => d.ev('Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true }), 1'));
const make = async (name) => { const d = await W.device(undefined, { name, config }); await W.begin(d); await inChrome(d); await d.note('Of ' + name); await waitFor('it is kept', () => d.ev('!UNSAVED')); await waitFor('holding is there', () => d.ev('!!window.EODB_OTHERS')); return d; };
const folders = (d, js) => d.ev(`fdNow().then(async (F) => { ${js} })`), heardOn = (d) => d.ev('peopleCircles().then(() => EODB_OTHERS.people())'), route = (d) => d.ev('peopleRoute()');
try {
  const [A, B, C] = [await make('Ada'), await make('Bea'), await make('a stranger')];
  for (const d of [A, B, C]) { await d.ev('EODB_OTHERS.tell(true).then(() => { closeM(); return 1; })'); await waitFor(`${d.name} holds`, () => d.ev('EODB_OTHERS.state().holding')); } ok('all three hold');
  const id = await folders(A, 'return (await F.make("Trip")).id;'), link = await folders(A, `return String(await F.invite(${JSON.stringify(id)}, { edit: true }));`); await folders(B, `return (await F.join(${JSON.stringify(link)})).id;`); ok('Ada and Bea share a folder');
  assert.equal(await A.ev('EODB_OTHERS.people()'), 0);
  await waitFor('Ada has heard Bea\'s key', async () => { await heardOn(B); return await heardOn(A) === 1; }, 120000); await waitFor('and Bea Ada\'s', async () => { await heardOn(A); return await heardOn(B) === 1; }, 120000); ok('each has the other\'s key, and nobody else\'s');
  assert.equal(await heardOn(C), 0); assert.equal(await B.ev('EODB_OTHERS.state().held'), 0);
  // what comes by itself
  await waitFor('the question, or the copies', async () => { await A.ev('peopleByItself().then(() => 1)'); return await route(A) || A.ev('!!document.getElementById("peopletell")'); }, 60000);
  const asked = await A.ev('!!document.getElementById("peopletell")'); await A.shot('people-asked'); if (asked) { assert.equal(await route(A), false); await A.press('Keep copies'); } ok(asked ? 'a Foldbase that had never left the device: Ada was asked first, and said yes' : 'the Foldbase was shared already: it began by itself');
  const st = () => A.ev('EODB_OTHERS.placeOf(EODB_OTHERS.withPeople(ENGINE.name))?.state()');
  const s = await waitFor('every piece on Bea\'s device', async () => { const x = await st(); if (x && x.pieces > 0 && x.safe === x.pieces) return x; await A.ev('ENGINE.syncOnce().then(() => 1)').catch(() => {}); return null; }, 120000).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await st()) + await A.ev('JSON.stringify({ routes: ENGINE.routeList(), said: window.__said })')); });
  assert.equal(s.holders, 1); assert.ok(await B.ev('EODB_OTHERS.state().held') > 0); assert.equal(await C.ev('EODB_OTHERS.state().held'), 0); ok(`${s.pieces} of ${s.pieces} pieces are on Bea's device; the stranger has 0`);
  assert.ok(!JSON.stringify(nostr.stored()).includes(await A.ev('Object.values(Object.values(JSON.parse(localStorage.getItem("eodb-hold-people")))[0])[0]'))); ok('no public note names the key Ada calls');
  await A.ev('U.setsec = "backup", goSection("profile"), 1'); await waitFor('the line in Settings', () => A.ev(`document.getElementById("others")?.innerText.includes("7 of 7 pieces are on 1 device".replaceAll("7", ${s.pieces}))`)); await A.ev('document.getElementById("others").scrollIntoView({ block: "center" }), 1'); await A.shot('people-settings');
  await A.reload(); await inChrome(A); await waitFor('the same after a reload', async () => { await A.ev('window.EODB_OTHERS && ENGINE.syncOnce().then(() => 1)').catch(() => {}); const x = await st(); return x && x.holders === 1 && x.safe === x.pieces; }, 120000); ok('after a reload it goes on by itself');
  const before = await B.ev('EODB_OTHERS.state().held'); await A.ev('peopleKeep(false).then(() => 1)'); await waitFor('asked back', async () => await B.ev('EODB_OTHERS.state().held') < before, 60000); await A.ev('peopleByItself().then(() => 1)'); assert.equal(await route(A), false); ok('turned off: Bea\'s device let the pieces go, and it stays off');
  assert.deepEqual(W.errors, []); ok('no error on any page');
} catch (e) { failed = true; console.error('FAILED', e); console.error('page errors:', W.errors.slice(0, 5)); }
await W.stop(); await nostr.close(); process.exit(failed ? 1 : 0);
