// invite-app.mjs: an invite written in the Android app's setup (its own config.js, no server for the space) and opened in a browser. The app's two public
// meeting places are swapped for a relay on this computer, so nothing reaches the internet.
//
//   node app/e2e/invite-app.mjs
import { readFileSync } from 'node:fs';
import { start, waitFor, sleep } from './devices.mjs';

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' \u2014 ' + detail : '')); };
const S = await start();
try {
  const a = await S.device('about:blank', { name: 'the app', width: 390 });
  const config = readFileSync(new URL('../../android/web/config.js', import.meta.url), 'utf8');
  const local = `;window.EODB_MEET=['relay:'+${JSON.stringify(S.relayUrl)}];window.EODB_SITE=${JSON.stringify(S.base)};`;
  await S.cdp('Page.addScriptToEvaluateOnNewDocument', { source: config + local }, a.tab);
  await S.cdp('Page.navigate', { url: S.base }, a.tab); await S.begin(a);
  ok('the space syncs to no server', await a.ev(`JSON.stringify(phoneWays()) === '["nearby:"]'`));
  await a.ev(`goSection('messages'); draftChat('Bea', ''); 1`); await waitFor('the chat', () => a.ev('!!document.getElementById("msgq")'));
  await a.ev(`document.getElementById('msgq').value = 'from the app'; msgSend(); 1`); await waitFor('the ways to send', () => a.ev('!!MSG.sending'));
  const link = await a.ev('MSG.sending.link'); ok('the link opens on the website', link.startsWith(S.base + 'link.html#i='), link.slice(0, 60));
  const b = await S.device('about:blank', { name: 'a browser', width: 390 });
  await S.cdp('Page.navigate', { url: link }, b.tab);
  await waitFor('the message', () => b.ev('document.body.innerText.includes("from the app")'), 90000);
  await b.ev(`document.getElementById('askq').value = 'got it'; askYes(); 1`);
  await waitFor('the reply', async () => { await a.ev('MSG.at = 0; pairTick().then(() => 1)'); return a.ev(`(MSG.talks.pairs[0]?.messages || []).some((m) => m.x === 'got it')`); }, 90000);
  ok('the reply reaches the app', true); ok('no page errors', !S.errors.length, S.errors.slice(0, 3).join(' | '));
} catch (e) { failed++; console.log('FAIL the run finished \u2014 ' + e.message + ' ' + S.errors.slice(0, 3).join(' | ')); }
finally { await sleep(200); await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
