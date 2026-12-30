// pair-live.mjs: a copy set up as the Mac app is (a page on this computer, its config.js) adds a device by the address its own code gives, through the real foldbase.org and the real relays.
// Made because the code led to an old copy of the app at a relay, which no test on this computer could see (2026-12-30). It leaves sealed test bytes at the relays.   node app/e2e/pair-live.mjs [config relay]
process.env.LIVE = '1';
const { start, waitFor } = await import('./devices.mjs');
const PW = 'nine patient otters', set = process.argv[2] || 'https://eodb.prometheoid.workers.dev'; let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' \u2014 ' + detail : '')); };
const S = await start(), t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0) + ' s';
try {
  const a = await S.device(S.base, { name: 'mac', config: `window.EODB_ROUTES=[${JSON.stringify('relay:' + set)}];` }); await S.begin(a); await a.note('alpha note');
  await a.ev('window.EODB_ADD_URL = null; addTypedOpen(); 1'); await a.type('#sec1, #sec2', PW, PW); const url = await waitFor('the code to scan', () => a.ev('window.EODB_ADD_URL'), 60000);
  ok('the code opens foldbase.org', url.startsWith('https://foldbase.org/#add='), new URL(url).origin);
  const b = await S.device(url, { name: 'phone', width: 390, config: '' }); await b.type('#sec1', PW);
  const fig = await waitFor('the six figures', () => b.ev('document.getElementById("cxnumber")?.innerText.replace(/\\D/g, "") || ""'), 60000); ok('the phone shows six figures', fig.length === 6, at());
  await waitFor('the Mac hears the phone', () => a.ev('/The new device is there/.test(document.getElementById("addsaid")?.innerText || document.getElementById("cxend")?.innerText || "")'), 30000).then(() => ok('the Mac asks for them', true, at()), async () => ok('the Mac asks for them', false, await a.where()));
  await a.type('#addfig', fig); let last = ''; const watch = setInterval(async () => { try { const now = await a.ev('(document.getElementById("addsaid") || document.getElementById("cxend"))?.innerText || ""') + ' | phone: ' + (await b.ev('(document.getElementById("sheet")?.innerText || "").replace(/\\n+/g, " / ").slice(0, 90)')) + ' | ' + await a.ev('ENGINE.routeList().map((r) => r.uri.split("#")[0].replace(/^.*?\\/\\//, "") + (r.ok ? " ok" : r.error ? " " + r.error : " -")).join(", ")'); if (now !== last) console.log('  ' + at() + ' ' + (last = now)); } catch (e) { /* the page is reloading */ } }, 2000); watch.unref(); const said = await waitFor('the verdict', () => a.ev('document.getElementById("cxend")?.innerText || ""'), 240000); clearInterval(watch); ok('the Mac says it worked', /has all/.test(said), said + ' ' + at());
  await b.sees('alpha note', 120000); ok('the phone has the note', true, at());
  await b.note('beta note'); await a.sees('beta note', 120000); ok('and a note made on the phone reaches the Mac', true, at());
  const places = () => a.ev('ENGINE.routeList().map((r) => r.uri.split("#")[0])'); await a.ev('forageRoutes(); 1'); await waitFor('the other places', async () => (await places()).length >= 6, 90000).catch(() => {});   // looked at every minute; asked for now
  const L = await places(); ok('many places, and none on Cloudflare', L.length >= 6 && !L.some((u) => u.includes('workers.dev')), L.join(' '));
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 500)); }
finally { await S.stop(); console.log(failed ? failed + ' failed' : 'all passed', at()); process.exit(failed ? 1 : 0); }
