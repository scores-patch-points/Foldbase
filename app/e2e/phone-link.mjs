// phone-link.mjs: "Add my phone", two fresh devices and NO Google at all, on the real screens in headless Chrome: the first shows a code (the address a phone's camera opens), the second opens it, says "This is mine too"
// and gives the password, and a note made on either appears on the other: at once, after both reload, and after one was offline when it was written. Then again with a Google key held, which comes across in the same
// sealed way. Prints the seconds each took. The relay is the real one (relay.mjs) on this computer. Nothing reaches Google or the internet.
//
//   node app/e2e/phone-link.mjs            (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

const say = (...a) => console.log(...a), secs = (t0) => ((Date.now() - t0) / 1000).toFixed(1) + ' s', PASSWORD = 'nine patient otters';
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; say((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const KEY = { clientId: '4242-mine.apps.googleusercontent.com', clientSecret: 'GOCSPX-not-real-e2e' };
const S = await start(); let who = [];
try {
  async function pair(tag, key) {
    const a = await S.device(S.base, { name: 'the computer' }); who = [a]; await S.begin(a);
    await a.note(tag + ' before');
    if (key) await a.ev(`gkeyKeep(${JSON.stringify(key)}).then(() => 1)`);
    await a.ev('keepNow().then(() => 1)');
    const { url, seconds } = await S.showCode(a); say(`${tag}: the code took ${seconds.toFixed(1)} s`);
    let t0 = Date.now();
    const b = await S.device(url, { name: 'the phone', width: 390 }); who.push(b);
    await b.ready(); await b.says('This is mine too', 90000); say(`${tag}: app open and connected at ${secs(t0)}`);
    await S.askMine(a, b, PASSWORD); await b.type('#cxpw', PASSWORD);
    await waitFor('the phone in the same Foldbase', async () => (await b.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 120000);
    await b.ready(); await b.sees(tag + ' before');
    ok(`${tag}: the code and the password link the phone, and what was there arrives (${secs(t0)})`, true);
    if (key) {
      await waitFor('the key to be asked about', () => b.ev('[...document.querySelectorAll(".gcard")].some((c) => c.innerText.includes("Use Google app 4242?"))'));
      ok(`${tag}: the Google key came with it, and is not kept before the yes`, await b.ev('!localStorage.getItem("eodb-gmail-client")'));
      await b.press('Use it');
      await waitFor('the key', () => b.ev(`window.EODB_GKEY_HELD?.clientSecret === ${JSON.stringify(key.clientSecret)}`));
      ok(`${tag}: kept, sealed`, await b.ev(`!JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(${JSON.stringify(key.clientSecret)})`));
    } else ok(`${tag}: no key, nothing asked`, await b.ev('!localStorage.getItem("eodb-gmail-client") && ![...document.querySelectorAll(".gcard")].some((c) => c.innerText.includes("Google app"))'));
    await a.says('It is yours now', 60000); await a.press('Done');
    t0 = Date.now(); await b.note(tag + ' from phone'); await a.sees(tag + ' from phone'); ok(`${tag}: phone to computer (${secs(t0)})`, true);
    t0 = Date.now(); await a.note(tag + ' from computer'); await b.sees(tag + ' from computer'); ok(`${tag}: computer to phone (${secs(t0)})`, true);
    await a.reload(); await b.reload();
    t0 = Date.now(); await a.note(tag + ' after reload'); await b.sees(tag + ' after reload'); ok(`${tag}: computer to phone after both reload (${secs(t0)})`, true);
    t0 = Date.now(); await b.note(tag + ' back'); await a.sees(tag + ' back'); ok(`${tag}: phone to computer after both reload (${secs(t0)})`, true);
    if (!key) {   // the devices share with each other: on by itself where the Foldbase was made and where the password was given
      const card = (d) => d.ev('ownShare().then((o) => o.pass()).then(() => { U.sel = "net"; render(); const c = [...document.querySelectorAll(".rowcard")].find((x) => x.innerText.includes("Share with my devices")); return c ? c.innerText + "|" + c.querySelector("[role=switch]").getAttribute("aria-checked") : ""; })');
      const press = (d, yes) => d.ev(`window.confirm = (t) => { window.__asked = t; return ${yes}; }; [...document.querySelectorAll(".rowcard")].find((x) => x.innerText.includes("Share with my devices")).querySelector("[role=switch]").click(); 1`);
      const at = (d, want) => waitFor('the switch to be ' + want, async () => (await card(d)).endsWith('|' + want), 30000);
      let c = await card(a); ok('sharing: on by itself where the Foldbase was made', c.endsWith('|true'), c); await a.shot('share-made');
      c = await card(b); ok('sharing: on by itself on the phone too, which gave the password', c.endsWith('|true'), c); await b.shot('share-joined');
      await press(b, true); await at(b, 'false'); await press(b, true); await at(b, 'true'); ok('sharing: the phone can turn it off, and on again', true);
      await press(a, true); await at(a, 'false'); await a.reload(); ok('sharing: off stays off after a reload', (await card(a)).endsWith('|false'));
      await press(a, true); await at(a, 'true'); ok('sharing: and on again', true);
    }
    await b.offline(true); await a.note(tag + ' while away'); await sleep(8000);
    ok(`${tag}: not there while the phone is offline`, !(await b.titles()).includes(tag + ' while away'));
    t0 = Date.now(); await b.offline(false); await b.sees(tag + ' while away'); ok(`${tag}: written while the phone was offline, there once it is back (${secs(t0)})`, true);
  }
  await pair('plain', null);
  await pair('google', KEY);
  ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; say('errors: ' + S.errors.slice(0, 5).join(' | ')); say('FAIL the run finished \u2014 ' + e.message); for (const d of who) { say(d.name + ': ' + (await d.where().catch((x) => x.message))); await d.shot('failed-' + d.name.replaceAll(' ', '-')).catch(() => {}); } }
finally { await S.stop(); say(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
