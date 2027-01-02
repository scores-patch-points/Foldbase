// own-home.mjs: a phone added to a computer's Foldbase finds that computer for its Browse by itself (own-home.mjs, index.html ownHomeTick), and nothing goes through it unasked.
//   node app/e2e/own-home.mjs
import { start, waitFor } from './devices.mjs';
let failed = 0; const ok = (n, p, d = '') => { if (!p) failed++; console.log((p ? 'PASS ' : 'FAIL ') + n + (p ? '' : ' \u2014 ' + d)); };
const S = await start();
try {
  const routes = ['relay:' + S.relayUrl], mac = await S.device(S.base, { name: 'computer' }); await S.begin(mac); await mac.note('kept here'); await mac.ev('keepNow().then(() => 1)');
  const link = await mac.ev(`ENGINE.deviceLink({ routes: ${JSON.stringify(routes)}, name: 'My phone' })`);
  const phone = await S.device(S.base + '#join=' + link, { name: 'phone', width: 390, routes }); await phone.ready(); await phone.sees('kept here');
  await mac.ev('localStorage.setItem(BE_WAY_OUT, "1"); ENGINE.setAbout({ computer: "My Mac", kind: "computer", system: "macOS" }); ENGINE.settle().then(() => ENGINE.syncOnce()).then(() => 1)');
  const home = await waitFor('the phone to find the computer', () => phone.ev('window.EODB_HOME && { home: EODB_HOME.home, ask: EODB_HOME.ask, own: EODB_HOME.own().length }'), 45000);
  ok('the phone names the computer as the way, for when it is asked', home.home === await mac.ev('ENGINE.devicePub') && home.ask === true && home.own === 2, JSON.stringify(home));
  ok('nothing goes that way unasked', await phone.ev('import("./sealed-net.mjs").then((n) => { const w = { EODB_PIPE_WIDE: "wss://matrix.foldbase.org/pipe/", EODB_HOME }; return !n.homeWay(w) && n.homeWay(w, true); })'));
  const me = await phone.ev('ENGINE.devicePub'); ok('the computer waits for its own devices', await waitFor('the computer to wait', () => mac.ev(`!!HOME_END && HOME_OWN.includes(${JSON.stringify(me)})`), 30000));
  await mac.ev('accountBeWayOut()'); ok('turned off there, it stops', await waitFor('the computer to stop', () => mac.ev('!HOME_END'), 20000));
  ok('no page errors', !S.errors.length, S.errors.slice(0, 2).join(' | '));
} catch (e) { failed++; console.log('FAIL ' + e.message + ' ' + S.errors.slice(0, 2).join(' | ')); }
await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
