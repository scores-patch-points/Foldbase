// phone-code-relays.mjs: "Add my device" by the code on the screen, when one relay is too full to start a box (relay-work.mjs: it asks for more than MOST_BITS) and another is fine: the link must leave the full one out and use the one that can take it.
//   node app/e2e/phone-code-relays.mjs
import { start, waitFor, sleep } from './devices.mjs';
import { startRelay } from '../relay.mjs';

const say = (...a) => console.log(...a), secs = (t0) => ((Date.now() - t0) / 1000).toFixed(1) + ' s', PASSWORD = 'nine patient otters';
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start();
// a relay that asks for more work for a new box than any device will pay (relay-work.mjs MOST_BITS is 22)
const full = await startRelay({ port: 0, work: { freeBytes: 0, boxBits: 30, unitBytes: 1, unitBits: 30, pressureBits: 0 } });
const fullRoute = 'relay:' + full.url, goodRoute = 'relay:' + S.relayUrl;
let who = [];
try {
  async function pair(tag, routes) {
    const t0 = Date.now();
    const a = await S.device(S.base, { name: tag + ' computer', routes }); who = [a]; await S.begin(a);
    await a.note(tag + ' before'); await a.ev('keepNow().then(() => 1)');
    const { url, seconds } = await S.showCode(a); say(`${tag}: the code took ${seconds.toFixed(1)} s`);
    const used = await a.ev(`BESIDE && BESIDE.engine && BESIDE.engine.routeList ? BESIDE.engine.routeList().map((r) => r.uri) : []`);
    say(`${tag}: the link's places: ${used.join(', ')}`);
    if (routes.length > 1) {
      ok(`${tag}: the relay that cannot take a box is left out; the one that can is used`, !used.includes(fullRoute) && used.includes(goodRoute), JSON.stringify(used));
    } else ok(`${tag}: only the relay given is named`, used.filter((u) => u.startsWith('relay:')).join() === fullRoute, JSON.stringify(used));
    const b = await S.device(url, { name: tag + ' phone', width: 390, routes }); who.push(b);
    await b.ready(); await b.says('This is mine too', 90000); say(`${tag}: the phone is at the choice at ${secs(t0)}`);
    await sleep(600); await b.reload(); await b.says('This is mine too', 90000); ok(`${tag}: a reload at the choice shows it again`, true);
    await S.askMine(a, b, PASSWORD); await b.type('#cxpw', PASSWORD);
    await waitFor('the phone in the same Foldbase', async () => (await b.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 120000);
    await b.ready(); await b.sees(tag + ' before');
    ok(`${tag}: the phone is in the Foldbase and what was there arrived (${secs(t0)})`, true);
    await a.says('It is yours now', 60000); await a.press('Done');
    const t1 = Date.now(); await b.note(tag + ' from phone'); await a.sees(tag + ' from phone'); ok(`${tag}: phone to computer (${secs(t1)})`, true);
  }
  await pair('mixed', [fullRoute, goodRoute]);
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await full.close().catch(() => {}); await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
