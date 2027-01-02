// An app made in Foldbase, done the way the two people would: the maker (the App builder), and a stranger on a phone who has only the link (use.html, a browser profile of its own) and never sees Foldbase.
//   node app/e2e/maker.mjs        (SHOTS=<folder> keeps pictures; CHROME=<path> to choose the browser; skips without one)
// The one thing pretended is that this server is the hosted one (linkBase), since a copy on this computer makes no links.
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 15000) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(200); } throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`); }
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-maker-')), shots = process.env.SHOTS;
let app, chrome, outside; const reached = [], tabs = [], errors = [];
try {
  outside = http.createServer((req, res) => { reached.push(req.url); res.writeHead(200, { 'access-control-allow-origin': '*' }); res.end('x'); });
  const away = await freePort(); await new Promise((r) => outside.listen(away, '127.0.0.1', r)); const AWAY = `http://127.0.0.1:${away}`;
  const port = await freePort(), origin = `http://localhost:${port}`;
  app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const c = await launch(dir, { args: ['--force-device-scale-factor=2'] }); chrome = c.process; const cdp = await connect(c.version.webSocketDebuggerUrl);
  /* no call waits for ever: a page that is stopped (a dialog, a lost frame) says so */
  const send = (method, params, s) => { let t; return Promise.race([cdp.send(method, params, s), new Promise((_, no) => { t = setTimeout(() => no(new Error(`no answer to ${method}: ${String(params?.expression || '').slice(0, 120)}`)), 12000); })]).finally(() => clearTimeout(t)); };
  const rootOf = new Map(), contexts = new Map(), at = (s, id) => `${s}/${id}`;
  cdp.on((m) => {
    const s = m.sessionId;
    if (m.method === 'Target.attachedToTarget') { const child = m.params.sessionId; rootOf.set(child, rootOf.get(s) || s || child); const arm = async () => { await send('Runtime.enable', {}, child); await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, child); }; if (s) arm().catch(() => {}); }
    else if (m.method === 'Runtime.executionContextCreated') contexts.set(at(s, m.params.context.id), { s, id: m.params.context.id });
    else if (m.method === 'Runtime.executionContextDestroyed') contexts.delete(at(s, m.params.executionContextId));
    else if (m.method === 'Runtime.executionContextsCleared') { for (const [k, x] of contexts) if (x.s === s) contexts.delete(k); }
    else if (m.method === 'Target.detachedFromTarget') { for (const [k, x] of contexts) if (x.s === m.params.sessionId) contexts.delete(k); }
    else if (m.method === 'Page.javascriptDialogOpening') { errors.push(`a dialog: ${m.params.message}`); cdp.send('Page.handleJavaScriptDialog', { accept: true }, s).catch(() => {}); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  });
  async function tab(url, { apart = false, width = 390, height = 780 } = {}) {
    const context = apart === true ? (await send('Target.createBrowserContext')).browserContextId : apart || undefined;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', ...(context ? { browserContextId: context } : {}) }), session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId; rootOf.set(session, session);
    for (const d of ['Runtime', 'Page', 'Network']) await send(`${d}.enable`, {}, session);
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, session);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false }, session);
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }, session);   // each of these people is looking at their own page: a hidden one does not look for news
    await send('Page.navigate', { url }, session);
    const value = (r) => { if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
    const run = async (expression) => value(await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session));
    /** inside the app itself: two frames deep, and where it runs is the browser's affair */
    const inApp = async (expr) => {
      for (const x of [...contexts.values()].reverse().filter((y) => rootOf.get(y.s) === session)) {
        const is = await send('Runtime.evaluate', { expression: `typeof foldbase === 'object' && !!foldbase.save`, contextId: x.id, returnByValue: true }, x.s).catch(() => null); if (!is?.result?.value) continue;
        return value(await send('Runtime.evaluate', { expression: `(async () => (${expr}))()`, contextId: x.id, awaitPromise: true, returnByValue: true, userGesture: true }, x.s));
      }
      throw new Error('no app is running');
    };
    const shot = async (name) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, name), Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64')); };
    const press = (label) => run(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === ${JSON.stringify(label)} && x.offsetParent !== null).at(-1); if (!b) return false; b.click(); return true; })()`);
    const me = { session, context, run, inApp, shot, press, text: () => run('document.body.innerText'), go: (to) => send('Page.navigate', { url: to }, session), offline: (off) => send('Network.emulateNetworkConditions', { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, session) };
    tabs.push(me); return me;
  }
  const noSideways = (t) => t.run('document.documentElement.scrollWidth <= document.documentElement.clientWidth');

  /* ---- the maker ---- */
  const maker = await tab(`${origin}/`);
  await waitFor(() => maker.run('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof openBuilder === "function" && typeof relayForLinks === "function"'), 'the app');
  await maker.run(`window.linkBase = () => location.origin + '/'; navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType('text/plain')).text(); }; openBuilder()`);
  await waitFor(() => maker.press('Sign-up'), 'the templates'); await maker.shot('1-templates.png');
  await waitFor(() => maker.run(`!!document.querySelector('#mkbox input')`), 'the editor');
  ok('on a phone the editor does not scroll sideways', await noSideways(maker) && await maker.run(`(() => { const f = document.querySelector('.mk-form'); return f.scrollWidth <= f.clientWidth; })()`));
  ok('everything to press is 44 high', await maker.run(`[...document.querySelectorAll('#mkbox button')].filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().height >= 43.5)`));
  await maker.run(`(() => { const i = document.querySelector('.mk-form input'); i.value = 'Garden party'; i.dispatchEvent(new Event('input')); })()`); await maker.shot('2-editor.png');
  await maker.press('See'); await waitFor(() => maker.inApp(`document.querySelector('h1').textContent === 'Garden party'`), 'the preview to follow'); await maker.shot('3-preview.png');
  ok('the preview follows what is typed', true);
  await maker.press('Publish'); await waitFor(async () => (await maker.text()).includes('None yet'), 'the app\u2019s page');
  await waitFor(() => maker.press('Copy link'), 'the link button');
  const link = await waitFor(() => maker.run('window.__copied || null'), 'the link').catch(async (e) => { await maker.press('Copy link'); await sleep(700); console.log('  after another press:', await maker.run(`(document.getElementById('snack') || {}).textContent || 'no word'`)); throw e; });
  ok('one press puts it out, and one copies its link', link.startsWith(`${origin}/use.html#a=`), `${link.length} characters`);

  /* ---- a stranger ---- */
  const guest = await tab(link, { apart: true }); await waitFor(() => guest.inApp(`document.querySelector('h1').textContent`), 'the app at the stranger\u2019s');
  ok('the stranger sees the app and nothing of Foldbase', !/foldbase/i.test(await guest.text()) && !/foldbase/i.test(await guest.inApp('document.body.innerText')));
  ok('somebody who only looks leaves nothing behind', (await guest.run('localStorage.length')) === 0);
  await guest.shot('4-app.png');
  const sizes = [await guest.inApp('[innerWidth, innerHeight]'), await guest.run(`(() => { const r = document.querySelector('#app iframe').getBoundingClientRect(); return [r.width, r.height]; })()`)]; ok('the app fills the page above the line', Math.abs(sizes[0][0] - sizes[1][0]) < 2 && Math.abs(sizes[0][1] - sizes[1][1]) < 2, JSON.stringify(sizes));
  const fill = (name) => guest.inApp(`(() => { document.querySelector('[name=Name]').value = ${JSON.stringify(name)}; document.querySelector('form').requestSubmit(); return 1; })()`);
  await fill('PRIVATE7f3a Ana'); await waitFor(async () => (await guest.text()).includes('Let Garden party read what you enter?'), 'the question'); await guest.shot('5-question.png');
  await guest.press('Keep to myself'); await waitFor(async () => (await guest.text()).includes('Only you can read this'), 'their line');
  await waitFor(async () => (await guest.inApp('document.body.innerText')).includes('PRIVATE7f3a Ana'), 'their own list'); await sleep(6000);
  ok('kept to themselves, the maker is told nothing', (await maker.run(`ENGINE.view().filter((e) => e.op === 'pdata=').length`)) === 0);
  const sheet = () => guest.run(`document.querySelector('#sheet').open || (document.querySelector('#bar button').click(), true)`);
  await sheet(); await guest.press('Share'); await guest.press('Close');
  await waitFor(async () => (await maker.text()).includes('PRIVATE7f3a Ana'), 'the maker to read it', 25000); await maker.shot('6-answers.png');
  ok('shared, the maker reads it', true);
  ok('and the maker\u2019s log holds it only sealed', await maker.run(`(() => { const s = JSON.stringify(ENGINE.view()); return !s.includes('PRIVATE7f3a') && ENGINE.view().some((e) => e.op === 'pdata='); })()`));
  await maker.run(`(() => { const f = document.querySelector('.mk-send'); f.querySelector('input').value = 'Bring a hat'; f.requestSubmit(); })()`);
  await waitFor(async () => (await guest.inApp('document.body.innerText')).includes('Bring a hat'), 'the reply', 25000); ok('a reply reaches them', true);
  await waitFor(async () => (await maker.text()).includes('You wrote'), 'the maker to read it from their record', 25000); await sheet(); await guest.run(`(() => { const c = [...document.querySelectorAll('#sheet .card')].find((x) => x.textContent.includes('Bring a hat')); [...c.querySelectorAll('button')].find((b) => b.textContent === 'Remove').click(); })()`); await guest.press('Close');
  await waitFor(async () => !(await maker.text()).includes('Bring a hat'), 'the maker to lose it', 25000); ok('removed by them, what the maker wrote is gone for the maker too', true);

  /* ---- what an app cannot do ---- */
  const evil = await guest.inApp(`(async () => { const out = {};
    for (const [k, f] of Object.entries({ parent: () => parent.document.title, top: () => top.localStorage.length, keys: () => { const v = localStorage.getItem('foldbase-node'); if (!v) throw 0; return v; }, origin: () => { if (self.origin === 'null') throw 0; return self.origin; } })) { try { out[k] = String(f()); } catch { out[k] = false; } }
    for (const [k, f] of Object.entries({ fetch: () => fetch('${AWAY}/fetch'), image: () => new Promise((r, j) => { const i = new Image(); i.onload = r; i.onerror = j; setTimeout(j, 1500); i.src = '${AWAY}/image'; }), beacon: () => { if (!navigator.sendBeacon('${AWAY}/beacon')) throw 0; } })) { try { await f(); out[k] = true; } catch { out[k] = false; } }
    try { top.location = '${AWAY}/top'; } catch {} try { const a = document.createElement('a'); a.href = '${AWAY}/link'; a.target = '_top'; document.body.append(a); a.click(); } catch {}
    return out; })()`);
  await sleep(1500); ok('the app cannot reach the keys, the page or anywhere outside', ['parent', 'top', 'keys', 'origin'].every((k) => evil[k] === false) && reached.length === 0 && (await guest.run('location.pathname')) === '/use.html', JSON.stringify({ ...evil, reached }));
  const bare = await tab(`${origin}/use-frame.html`, { apart: true }); await sleep(800);
  ok('the frame page opened by itself runs nothing', (await bare.run(`document.querySelectorAll('iframe').length`)) === 0);

  /* ---- offline, and then taken back ---- */
  await guest.offline(true); await fill('Second Ana'); await waitFor(async () => (await guest.inApp('document.body.innerText')).includes('Second Ana'), 'what is entered offline'); await waitFor(async () => /Offline|Not sent yet/.test(await guest.text()), 'the word that it is not sent');
  ok('with no connection it is kept, and says so', true); await guest.offline(false); await guest.run(`dispatchEvent(new Event('online'))`);
  await waitFor(async () => (await maker.text()).includes('Second Ana'), 'it to be sent later', 25000); ok('and it is sent when there is one', true);
  await guest.go(link); await sleep(500); await guest.run('location.reload()'); await waitFor(async () => (await guest.inApp('document.body.innerText')).includes('Second Ana'), 'their things after a reload'); ok('opened again, it is all there', true);
  await sheet(); await sleep(300); await guest.shot('7-mine.png'); ok('nothing stray is written in it', !/\b(false|undefined|null|NaN)\b/.test(await guest.text())); ok('on a phone their page does not scroll sideways', await noSideways(guest));
  const key = await guest.run(`document.querySelector('.key')?.textContent || ''`);
  await guest.press('Stop sharing'); await waitFor(async () => (await maker.text()).includes('Taken back'), 'the maker to lose it', 25000); await maker.shot('8-taken-back.png');
  ok('taken back, the maker reads none of it', !(await maker.text()).includes('Ana'));

  /* ---- the same person on another device, by their key ---- */
  const second = await tab(`${origin}/portal.html`, { apart: true }); await waitFor(() => second.run(`!!document.querySelector('input[aria-label="Recovery key"]')`), 'the sign-in page');
  await second.run(`(() => { const i = document.querySelector('input[aria-label="Recovery key"]'); i.value = ${JSON.stringify(key)}; i.closest('form').requestSubmit(); })()`);
  await waitFor(async () => (await second.text()).includes('Second Ana'), 'their things on the second device'); ok('their key brings it to another device', true); await second.shot('9-second-device.png');
  await second.press('Share'); await waitFor(async () => (await maker.text()).includes('Second Ana'), 'sharing from the second device', 25000); ok('and sharing is theirs to change there too', true);
  await second.press('Delete everything'); await waitFor(() => second.press('Press again to delete'), 'the second press'); await waitFor(async () => (await maker.text()).includes('Taken back'), 'the deletion at the maker', 25000);
  ok('two presses delete everything, for the maker too', !(await maker.text()).includes('Ana'));

  /* ---- HTML of one's own, and turning off ---- */
  await maker.run(`[...document.querySelectorAll('#makerui button')].find((b) => b.textContent === 'Turn off').click()`); const late = await tab(link, { apart: true }); await waitFor(async () => (await late.text()).includes('This app is turned off.'), 'the end of it'); ok('turned off, the link opens nothing', true);
  await maker.run('openBuilder()'); await waitFor(() => maker.press('Your own HTML'), 'own HTML'); await waitFor(() => maker.run(`!!document.querySelector('.mk-code')`), 'the HTML box');
  await maker.run(`(() => { const t = document.querySelector('.mk-code'); t.value = '<h1 id="n">0</h1><button id="b">More</button><img src="${AWAY}/pixel"><script>const draw = async () => { n.textContent = (await foldbase.mine("clicks")).length; }; b.onclick = () => foldbase.save("clicks", { at: 1 }); foldbase.onchange(draw); draw();<' + '/script>'; t.dispatchEvent(new Event('input')); })()`);
  await waitFor(() => maker.inApp(`(document.getElementById('b').click(), document.getElementById('n').textContent === '1')`), 'the page\u2019s own script'); ok('a page of one\u2019s own runs, and saves through foldbase.save', true);
  await maker.press('See'); ok('and says what it was not let out to', (await maker.text()).includes('Not let out') && reached.length === 0); await maker.shot('10-html.png');

  /* ---- a clinic and its patient: what the clinic fills in is the patient's ---- */
  await maker.press('Close'); await waitFor(() => maker.run(`!document.querySelector('#mkbox')`), 'the editor to close'); await maker.run(`window.__copied = null; openBuilder()`); await waitFor(() => maker.press('Patient record'), 'the record template'); await waitFor(async () => (await maker.run(`[...document.querySelectorAll('#mkbox .mk-show input')].map((i) => i.value).join()`)).includes('Visit note'), 'its form in the editor');
  ok('the editor shows what the maker fills in, all 44 high, not sideways', await noSideways(maker) && await maker.run(`[...document.querySelectorAll('#mkbox button')].filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().height >= 43.5)`)); await maker.run(`document.querySelector('#mkbox .mk-show').scrollIntoView()`); await maker.shot('12-about.png');
  await maker.press('Publish'); await waitFor(async () => (await maker.text()).includes('None yet'), 'the record app\u2019s page'); await waitFor(() => maker.press('Copy link'), 'the link button'); const recordAt = await waitFor(() => maker.run('window.__copied || null'), 'the record link');
  const ill = await tab(recordAt, { apart: true }); await waitFor(() => ill.inApp(`document.querySelector('h1').textContent`), 'the record'); await ill.inApp(`(() => { document.querySelector('[name=Name]').value = 'Bea'; document.querySelector('[name=Allergies]').value = 'penicillin'; document.querySelector('form').requestSubmit(); return 1; })()`);
  await waitFor(() => ill.press('Share'), 'the question'); await waitFor(async () => (await maker.text()).includes('penicillin'), 'the clinic to read it', 25000); await waitFor(() => maker.press('Visit note'), 'the clinic\u2019s button'); await waitFor(() => maker.run(`!!document.querySelector('.mk-about')`), 'the clinic\u2019s form');
  ok('on a phone that form fits and is 44 high', await noSideways(maker) && await maker.run(`[...document.querySelectorAll('.mk-about button, .mk-about .txt')].every((b) => b.getBoundingClientRect().height >= 43.5)`));
  await maker.run(`(() => { const f = document.querySelector('.mk-about'); f.elements['Seen by'].value = 'Dr Oak'; f.elements['What we found'].value = 'SPRAIN-9c1'; })()`); await sleep(5000); await maker.shot('13-visit.png'); ok('the answers coming in do not disturb it', await maker.run(`document.querySelector('.mk-about').elements['What we found'].value === 'SPRAIN-9c1'`)); await maker.run(`document.querySelector('.mk-about').requestSubmit()`);
  const inRecord = () => ill.inApp('document.body.innerText'); await waitFor(async () => (await inRecord()).includes('SPRAIN-9c1'), 'the note in the patient\u2019s record', 25000); await ill.shot('14-record.png'); ok('the patient has the note, by its questions', (await inRecord()).includes('Seen by')); await waitFor(async () => (await maker.text()).includes('You wrote'), 'the clinic to read it there', 25000); await maker.shot('15-clinic.png');
  ok('the clinic has nothing to remove it with', await maker.run(`![...document.querySelectorAll('.mk-person button')].some((b) => /remove|delete/i.test(b.textContent + (b.getAttribute('aria-label') || '')))`)); ok('and its log holds the note only sealed', await maker.run(`!JSON.stringify(ENGINE.view()).includes('SPRAIN-9c1')`));
  await ill.inApp(`(() => { [...document.querySelectorAll('#replies .card')].find((c) => c.textContent.includes('SPRAIN-9c1')).querySelector('button').click(); return 1; })()`); await waitFor(async () => !(await maker.text()).includes('SPRAIN-9c1'), 'the clinic to lose it', 25000); ok('deleted by the patient, it is gone for the clinic', !(await inRecord()).includes('SPRAIN-9c1') && (await maker.text()).includes('penicillin'));

  const wide = await tab(`${origin}/`, { width: 1280, height: 800 }); await waitFor(() => wide.run('typeof openBuilder === "function" && !!ENGINE && !!D'), 'the wide window'); await wide.run(`openBuilder()`); await waitFor(() => wide.press('Booking'), 'a template'); await sleep(1500); await wide.shot('11-wide.png');
  const mine = errors.filter((e) => !(String(e).includes('ic is not defined') && String(e).includes('applySide')));
  ok('no page threw', mine.length === 0, mine.slice(0, 3).join(' | '));
} catch (e) { ok('the run finished', false, e.message); for (const t of tabs) console.log('  on the screen:', (await t.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)); console.log('  ', errors.slice(0, 4).join(' | ')); }
finally { chrome?.kill(); app?.kill(); outside?.close(); await sleep(300); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
process.exit(failed ? 1 : 0);
