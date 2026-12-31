// others.mjs: strangers hold a person's sealed pieces, with real browsers and real WebRTC. Six separate browsers (contexts with no storage in common): four that hold, one person, and a new device of that person that has
// the way in and nothing else, with the person's own relay gone. The Nostr relay is a stand-in on this computer; nothing reaches the internet.   node app/e2e/others.mjs
import assert from 'node:assert/strict';
import { start, waitFor, sleep } from './devices.mjs';
import { startNostrRelay } from '../test/nostr-standin.mjs';

// Chrome gives a tab's own address as a made-up local name, which these browsers may not look up (nothing here may reach the network): so it is given plainly
const W = await start({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] }), nostr = await startNostrRelay(); let failed = false;
const config = `window.EODB_ROUTES=${JSON.stringify(['relay:' + W.relayUrl])};window.EODB_KEY_RELAY=${JSON.stringify(W.relayUrl)};window.EODB_OTHERS_RELAYS=${JSON.stringify([nostr.url])};window.EODB_ICE=()=>[];window.EODB_OTHERS_NEAR=true;`;
const make = async (name, url) => { const d = await W.device(url, { name, config }); return d; }, ok = (s) => console.log('ok  ' + s);
try {
  const holders = []; for (let i = 0; i < 4; i++) { const h = await make('holder ' + (i + 1)); await W.begin(h); holders.push(h); }
  for (const h of holders) await waitFor('holding is there', () => h.ev('!!window.EODB_OTHERS'));
  assert.deepEqual(await Promise.all(holders.map((h) => h.ev('EODB_OTHERS.state().holding'))), [false, false, false, false]); assert.equal(nostr.stored().length, 0); ok('nothing is held, and nobody is told, before the person has been told');
  const front = (d) => W.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, d.tab).then(() => W.cdp('Page.bringToFront', {}, d.tab));   // the note is shown only on a tab the person is looking at
  for (const h of holders) {
    await front(h); await h.ev('Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true }), 1');   // several windows of one Chrome without a screen: only one can be in front
    await h.note('Mine'); await waitFor('it is kept', () => h.ev('!UNSAVED'));
    await waitFor('the note', () => h.ev('othersTell().then(() => !!document.getElementById("otherstell"))'), 20000).catch(async (e) => { throw new Error(e.message + ' ' + await h.ev('EODB_OTHERS.tells().then((t) => JSON.stringify({ tells: t, told: EODB_OTHERS.told(), unsaved: UNSAVED, mirror: !!ENGINE.mirror, private: guard("private"), framed: FRAMED, modal: document.getElementById("modal").className, seen: document.visibilityState, sheet: document.getElementById("sheet").innerText.slice(0, 200) }))')); }); await h.shot('others-told'); await h.press('OK');
    await waitFor('it holds', () => h.ev('EODB_OTHERS.state().holding'));
  }
  await waitFor('the notes on the relay', () => nostr.stored().length === 4); ok('each holds once its person has read the note and pressed OK');
  const P = await make('the person'); await W.begin(P); await front(P); await P.note('Letters'); await P.note('Accounts'); await P.ev('othersKeep(true).then(() => 1)'); assert.deepEqual(await P.ev('window.__said'), []);
  const st = () => P.ev('EODB_OTHERS.placeOf(ENGINE.name)?.state()'); await waitFor('three copies of every piece', async () => { const s = await st(); return s && s.pieces > 0 && s.safe === s.pieces ? s : (void P.ev('ENGINE.syncOnce().then(() => 1)').catch(() => {}), null); }, 120000).catch(async (e) => { throw new Error(e.message + ' ' + await P.ev(`(async () => { const M = (await import('./others-meet.mjs')).makeMeet({ relays: () => window.EODB_OTHERS_RELAYS, ice: () => [] }), found = await M.find(); let call = 'none found'; if (found[0]) call = await M.call(found[0].id).then((c) => { c.close(); return 'got through'; }, (x) => x.message); return JSON.stringify({ state: await EODB_OTHERS.placeOf(ENGINE.name)?.state(), secret: !!ENGINE.keySecret('others'), routes: ENGINE.routeList(), found, call }); })()`)); });
  const s = await st(); ok(`${s.pieces} pieces, each on ${s.want} of ${s.holders} strangers' browsers`);
  await P.ev('EODB_OTHERS.tell(true).then(() => { closeM(); U.setsec = "backup"; goSection("profile"); document.getElementById("others").scrollIntoView({ block: "center" }); return 1; })'); await P.shot('others-settings');
  const held = await Promise.all(holders.map((h) => h.ev('EODB_OTHERS.state().held'))); assert.ok(held.filter((n) => n > 0).length >= 3); ok(`held, in KB: ${held.map((n) => Math.round(n / 1024)).join(', ')}`);
  const link = await P.ev('ENGINE.share({ until: null }).then(String)'); await waitFor('all placed after the link was made', async () => { const x = await st(); return x.safe === x.pieces; }, 120000);
  await holders[0].close(); W.relay.close ? await W.relay.close() : W.relay.server.close(); await P.close(); ok('one stranger, the person\'s own relay and the person\'s device are gone');
  const N = await make('a new device', W.base + '#join=' + link);
  // this device has said no yes to strangers yet: it is told, and asked
  await waitFor('the question', () => N.ev('[...document.querySelectorAll("button")].some((b) => b.innerText.includes("other people"))'), 120000).catch(async (e) => { throw new Error(e.message + ' ' + await N.ev('document.body.innerText.slice(0, 300)')); });
  await N.shot('others-ask'); await N.ev('[...document.querySelectorAll("button")].find((b) => b.innerText.includes("other people")).click(), 1'); await sleep(1500);
  W.errors.length = 0;   // the opening that failed, as it should
  await waitFor('the notes on the new device', async () => { await N.ev('window.ENGINE && ENGINE.syncOnce().then(() => { D = fold(); }), 1'); const t = await N.titles(); return t.includes('Letters') && t.includes('Accounts'); }, 180000).catch(async (e) => { throw new Error(e.message + ' ' + await N.ev('JSON.stringify({ at: location.hash.slice(0, 12), routes: window.ENGINE && ENGINE.routeList(), text: document.body.innerText.slice(0, 300) })')); }); ok('a new device with the way in and nothing else has both notes, from strangers alone');
  await holders[1].ev('othersHold(false).then(() => 1)'); await waitFor('let go', () => holders[1].ev('EODB_OTHERS.state().held === 0 && !EODB_OTHERS.state().holding')); ok('turned off: what it held is gone');
  assert.deepEqual(W.errors, []); ok('no error on any page');
} catch (e) { failed = true; console.error('FAILED', e); console.error('page errors:', W.errors.slice(0, 5)); }
await W.stop(); await nostr.close(); process.exit(failed ? 1 : 0);
