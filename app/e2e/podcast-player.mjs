// podcast-player.mjs: playing a podcast in a real browser, on a computer and on a phone that is the same person's: the bar that stays, the full view, chapters, up next, the place kept over a reload and carried to the other
// device without either pulling the other back, an episode kept and played with its host gone, the lock screen's controls, and that no address of a paid episode is in the log. A made-up feed and a made-up sound, served here. Screenshots in SHOTS.
//   node app/e2e/podcast-player.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { host, browser, ok, done, sleep, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'podcast-player-')), SHOTS = process.env.SHOTS || path.join(dir, 'shots'), LONG = 300000; fs.mkdirSync(SHOTS, { recursive: true });
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
const SECS = 200, wav = (() => { const n = 8000 * SECS, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(20 * Math.sin(i / 6)); return b; })();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const asked = []; let gone = false, AT = '';
const KEY = 'Ab3dEf6hIjK9';
const ep = (n, day, more = '') => `<item><title>Episode ${n}: ${['Tides', 'Low water', 'The long pier', 'Fog'][n - 1]}</title><guid>${AT}/e${n}?auth=${KEY}</guid><pubDate>${new Date(Date.UTC(2026, 11, day)).toUTCString()}</pubDate><description>Notes for episode ${n}.</description><itunes:duration>3:20</itunes:duration><enclosure url="${AT}/${n}.wav?auth=${KEY}" type="audio/wav" length="${wav.length}"/>${more}</item>`;
const feed = () => `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="i" xmlns:psc="p" xmlns:podcast="q"><channel><title>Harbour Talk</title><itunes:image href="${AT}/a.png"/>${ep(1, 1)}${ep(2, 8)}${ep(3, 15, `<podcast:chapters url="${AT}/ch.json" type="application/json+chapters"/>`)}${ep(4, 22, '<psc:chapters><psc:chapter start="0" title="Hello"/><psc:chapter start="00:01:00" title="What fog is"/><psc:chapter start="00:02:30" title="Letters"/></psc:chapters>')}</channel></rss>`;
const web2 = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (q, r) => {
  const u = new URL(q.url, AT), head = { 'access-control-allow-origin': '*' }; asked.push(u.pathname);
  if (gone) { r.destroy(); return; }
  if (u.pathname === '/feed') { r.writeHead(200, { ...head, 'content-type': 'application/rss+xml' }); return r.end(feed()); }
  if (u.pathname === '/a.png') { r.writeHead(200, { ...head, 'content-type': 'image/png' }); return r.end(png); }
  if (u.pathname === '/ch.json') { r.writeHead(200, head); return r.end('{"chapters":[{"startTime":0,"title":"Boards"},{"startTime":90,"title":"Nails"}]}'); }
  if (u.pathname.endsWith('.wav')) {
    if (u.searchParams.get('auth') !== KEY) { r.writeHead(403, head); return r.end(); }
    const [, a, b] = (q.headers.range || '').match(/bytes=(\d+)-(\d*)/) || [], from = Number(a || 0), to = b ? Number(b) : wav.length - 1;   // regex-ok: an HTTP range
    r.writeHead(a ? 206 : 200, { ...head, 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(a ? { 'content-range': `bytes ${from}-${to}/${wav.length}` } : {}) }); return r.end(wav.subarray(from, to + 1));
  }
  r.writeHead(404, head); r.end();
});
await new Promise((y) => web2.listen(0, '127.0.0.1', y)); AT = `https://127.0.0.1:${web2.address().port}`;
const site = await host(), relay = await startRelay({ work: null }), routes = [`relay:${relay.url}`], base = `http://127.0.0.1:${site.port}/`;

/** a browser, with what a person does in it */
async function person(name, shape) {
  const x = await browser(path.join(dir, name), { shape, routes, args: ['--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--mute-audio'] }), send = (m, p) => x.cdp.send(m, p, x.s);
  // no sealed line here: the stand-ins are on this computer. The lock screen's handlers are kept where the test can press them
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.EODB_PIPE_WIDE='';window.__ms={};const set=MediaSession.prototype.setActionHandler;MediaSession.prototype.setActionHandler=function(k,f){window.__ms[k]=f;return set.call(this,k,f);};" });
  x.click = async (sel) => { const p = await x.run(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,at=document.elementFromPoint(x,y);return{x,y,over:at&&(at===e||e.contains(at))?'':at?at.outerHTML.slice(0,120):'nothing'}})()`); if (!p || p.over) { ok(`${name}: ${sel} can be pressed`, false, p ? 'covered by ' + p.over : 'not there'); return; } for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(300); };
  x.key = async (k) => { const code = { Escape: 27, Enter: 13, Tab: 9, ArrowRight: 39 }[k]; for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); await sleep(250); };
  x.shot = async (n) => { await x.run(`document.getElementById('snack')?.remove();true`); await sleep(250); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}-${n}.png`), Buffer.from(r.data, 'base64')); };
  x.theme = (t) => x.run(`document.documentElement.dataset.theme='${t}';true`);
  x.fits = async (what) => {
    const bad = await x.run(`(()=>{const out=[];if(document.documentElement.scrollWidth>innerWidth)out.push('page is '+document.documentElement.scrollWidth);for(const e of document.querySelectorAll('#podbar button,.pod button,.pod select,.pod input,.podrow button,.podacts button')){const r=e.getBoundingClientRect();if(!r.width)continue;const n=(e.getAttribute('aria-label')||e.textContent||(e.closest('label')||{}).textContent||'').trim();if(!n)out.push('no name '+e.outerHTML.slice(0,60));if(r.right>innerWidth+1||r.left<-1)out.push('off the side: '+n);if(e.tagName==='BUTTON'&&(r.height<43.5||r.width<43.5))out.push('small: '+n+' '+Math.round(r.width)+'x'+Math.round(r.height));}return out})()`);
    ok(`${name}: ${what}: everything fits, has a name and is large enough to press`, !bad.length, bad.slice(0, 5).join('; '));
  };
  return x;
}
const T = `document.getElementById('podsound').currentTime`, PLAYS = `!document.getElementById('podsound').paused&&${T}>0`, TITLE = `(document.querySelector('#podbar .podwords b')||{}).textContent`;
const EVERY = `(()=>{const b=document.querySelector('#podbar .podplay').getBoundingClientRect(),at=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);if(!at||!at.closest('#podbar'))return 'the bar is under '+(at?at.outerHTML.slice(0,80):'nothing');const bar=document.getElementById('podbar').getBoundingClientRect();for(const e of document.querySelectorAll('#cq,#fab,#bz-layer,#tabbar')){const r=e.getBoundingClientRect();if(r.height&&getComputedStyle(e).display!=='none'&&r.bottom>bar.top+1&&r.top<bar.bottom-1)return e.id+' is under the bar';}return ''})()`;
const row = (n) => `[...document.querySelectorAll('.podrow')].find(r=>r.textContent.includes('Episode ${n}'))`;
const shows = `FEEDS.show='podcasts';goSection('feeds');true`;
try {
  const a = await person('desktop', 'desktop'); await a.go(base); ok('the computer starts', await a.until(READY, LONG), a.errors.join(' / '));
  await a.run(`(async()=>{if(!D.ws.length)await seedStart();await feedAdd('${AT}/feed','Harbour Talk');D=fold();${shows}})()`);
  ok('the show is there', await a.until(`!!document.querySelector('.fsopen')&&!!document.querySelector('.fpic img')`)); await a.click('.fsopen');
  ok('its episodes say how long they are', await a.run(`${row(4)}.textContent.includes('3:20')`)); await a.fits('a show');
  await a.run(`${row(4)}.querySelector('.podgo').focus();true`); await a.key('Enter');
  ok('Enter on its button plays an episode', await a.until(PLAYS), await a.run(`document.getElementById('podsound')&&document.getElementById('podsound').error&&document.getElementById('podsound').error.message`));
  ok('the row now says Pause', await a.run(`${row(4)}.querySelector('.podgo').getAttribute('aria-label').startsWith('Pause ')`)); await a.shot('1-show-playing');
  await a.run(`goSection('notes');true`); await sleep(400); const t0 = await a.run(T); await sleep(700);
  ok('the bar stays and the sound goes on in Notes', await a.run(`U.sel==='notes'&&${TITLE}==='Episode 4: Fog'`) && await a.run(T) > t0); await a.shot('2-notes');
  await a.run(`waAbout({id:'',title:'This text',kind:'On this screen',keep:false,blocks:[waBlock('The tide turned.')]},{j:0,at:4},'tide');true`); await a.until(`!!document.querySelector('#ex-panel:not([hidden]) h3')`); const hid = `[...document.querySelectorAll('#podbar button')].filter(e=>{const r=e.getBoundingClientRect(),t=r.width&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width&&!(t&&t.closest('#podbar'))}).map(e=>e.getAttribute('aria-label')).join()`, under = await a.run(hid); ok('with the word panel open, every button of the bar can be pressed', under === '', under); await a.shot('2-panel');
  await a.click('#podbar .podopen'); await a.key('Escape'); ok('Escape closes the full view, and not the panel under it', await a.run(`!document.getElementById('modal').classList.contains('on')&&!document.getElementById('ex-panel').hidden`)); await a.key('Escape'); ok('and then the panel', await a.run(`document.getElementById('ex-panel').hidden`));
  await a.click('#podbar [aria-label="Forward 30 seconds"]'); const t1 = await a.run(T); ok('forward 30 s', t1 > 30 && t1 < 40, String(t1));
  await a.click('#podbar [aria-label="Back 15 seconds"]'); const t2 = await a.run(T); ok('back 15 s', t2 > 14 && t2 < 26, String(t2));
  await a.click('#podbar .podopen'); ok('the full view opens, on Pause', await a.run(`document.activeElement.classList.contains('podplay')&&document.activeElement.getAttribute('aria-label')==='Pause'`));
  await a.fits('the full view');
  await a.click('.podmore summary'); await a.click('[data-ch="1"]'); ok('a chapter is gone to and named', await a.until(`${T}>=60&&${T}<66&&document.querySelector('.podch').textContent==='What fog is'&&document.querySelector('[data-ch="1"]').getAttribute('aria-current')==='true'`)); await a.shot('3-full-dark');
  await a.theme('light'); await a.shot('3-full-light'); await a.theme('dark');
  await a.run(`(()=>{const e=document.querySelector('.podset select');e.value='1.5';e.dispatchEvent(new Event('change'));document.querySelector('.pod input[type=range]').focus();return true})()`);
  ok('speed', await a.run(`document.getElementById('podsound').playbackRate===1.5`));
  const t3 = await a.run(T); await a.key('ArrowRight'); const t4 = await a.run(T); ok('the arrow keys move it, and it is read out as a time', t4 > t3 + 2 && (await a.run(`document.querySelector('.pod input[type=range]').getAttribute('aria-valuetext')`)).includes('minute'), `${t3} ${t4}`);
  await a.run(`podSleep(0.02);true`); ok('the sleep timer stops it', await a.until(`document.getElementById('podsound').paused&&!POD.sleep`, 10000)); await a.run(`podSpeed(1);true`);
  await a.key('Escape'); ok('Escape closes the full view and goes back to the bar', await a.run(`!document.getElementById('modal').classList.contains('on')&&document.activeElement.classList.contains('podopen')`), await a.run(`document.activeElement.outerHTML.slice(0,90)`));

  // up next
  await a.run(`${shows}`); await a.run(`FEEDS.show='podcasts';feedShowOpen(D.feeds[0].id);true`);
  for (const n of [1, 2, 3]) { await a.run(`${row(n)}.querySelector('.fitem').click();true`); await sleep(200); if (n === 1) { await a.fits('an episode'); await a.shot('4-episode'); } await a.run(`[...document.querySelectorAll('.podacts button')].find(b=>b.textContent.includes('Up next')).click();true`); await sleep(150); await a.run(`feedBack();true`); }
  await a.click('#podbar .podopen'); const q = `[...document.querySelectorAll('.podq b')].map(b=>b.textContent.slice(8,9)).join('')`; ok('three are next, in the order they were added', await a.run(q) === '123', await a.run(q));
  await a.shot('5-next'); await a.fits('up next');
  await a.click('.podq li:nth-child(3) .podturn.up'); ok('one moves up, and the keys stay on it', await a.run(q) === '132' && await a.run(`document.activeElement.getAttribute('aria-label').startsWith('Move up: Episode 3')`), await a.run(q));
  await a.click('.podq li:nth-child(1) [data-drop]'); ok('one is taken out', await a.run(q) === '32'); await a.key('Escape');
  for (const k of ['chat', 'browser', 'files', 'profile', 'net']) { await a.run(`goSection('${k}');true`); await sleep(500); const over = await a.run(EVERY); ok(`the computer: in ${k} the bar is on top and covers nothing that is typed in`, !over, over); if (k === 'chat') await a.shot('6-chat'); }
  await a.run(shows);
  // the lock screen
  ok('the lock screen is told the episode, the show and the picture', await a.run(`(()=>{const m=navigator.mediaSession.metadata;return m.title==='Episode 4: Fog'&&m.artist==='Harbour Talk'&&m.artwork.length===1&&m.artwork[0].src.startsWith('blob:')&&navigator.mediaSession.playbackState==='paused'})()`));
  await a.run(`__ms.play({});true`); ok('play from the lock screen', await a.until(PLAYS)); const t5 = await a.run(T); await a.run(`__ms.seekforward({});true`); ok('forward from the lock screen', await a.run(T) >= t5 + 29); await a.run(`__ms.seekto({seekTime:80});__ms.pause({});true`); ok('to a place, and pause', await a.until(`document.getElementById('podsound').paused&&Math.abs(${T}-80)<3`));
  // at the end, the next plays
  await a.run(`podJump(198.8);podEl().play();true`); ok('at the end the next one plays, and is no longer next', await a.until(`${TITLE}==='Episode 3: The long pier'&&${PLAYS}&&podNext().length===1`, 20000), await a.run(TITLE));
  await a.run(`podJump(100);true`); await a.click('#podbar .podopen'); ok('chapters from a file of them', await a.until(`document.querySelector('.podch').textContent==='Nails'`)); await a.key('Escape'); await a.click('#podbar .podplay'); await sleep(500);
  const at = await a.run(T);
  await a.reload(); ok('after a reload the bar has the episode, not playing, with nothing asked for', await a.until(`${READY}&&${TITLE}==='Episode 3: The long pier'`, LONG) && await a.run(`document.getElementById('podsound').paused&&!document.getElementById('podsound').getAttribute('src')`));
  await a.click('#podbar .podplay'); ok('and goes on from the place', await a.until(PLAYS) && Math.abs(await a.run(T) - at) < 4, `${at} ${await a.run(T)}`); await a.click('#podbar .podplay');

  // the phone of the same person
  const link = await a.run(`(async()=>{await ENGINE.share({routes:window.EODB_ROUTES});const l=await ENGINE.deviceLink({routes:window.EODB_ROUTES,name:'phone'});await ENGINE.syncOnce();return l;})()`, LONG);
  const b = await person('phone', 'phone'); await b.go(`${base}#join=${link}`); ok('the phone joins', await b.until(`${READY}&&D.feeds.length===1`, LONG), b.errors.join(' / '));
  const who = await b.run(`(async()=>[ENGINE.devicePub,await ENGINE.myCode()])()`);
  ok('and is marked as theirs', await a.until(`(async()=>{await ENGINE.syncOnce();if(!ENGINE.members().some(m=>m.pub===${JSON.stringify(who[0])}))return false;await ENGINE.verifyMember(${JSON.stringify(who[0])},${JSON.stringify(who[1])});ENGINE.markMine(${JSON.stringify(who[0])},true);await ENGINE.settle();await ENGINE.syncOnce();return true})()`, LONG));
  await b.run(shows); const cont = `[...document.querySelectorAll('.gt')].some(g=>g.textContent==='CONTINUE')&&document.querySelector('.podrow').textContent.includes('Episode 3')`;
  ok('the phone shows it under Continue', await b.until(cont, LONG), await b.run(`JSON.stringify(Object.keys(D.plays||{}).length)+' '+document.getElementById('main').innerText.slice(0,300)`));
  await b.shot('1-continue-dark'); await b.theme('light'); await b.shot('1-continue-light'); await b.theme('dark'); await b.fits('Podcasts');
  ok('and what is next', await b.run(`podNext().map(id=>podEp(id).title).join()==='Episode 2: Low water'`));
  await b.click('.podrow .podgo'); ok('it plays from the computer\u2019s place', await b.until(PLAYS) && Math.abs(await b.run(T) - await a.run(T)) < 5, `${await a.run(T)} ${await b.run(T)}`); await b.fits('the bar'); await b.shot('2-bar');
  await b.click('#podbar .podopen'); await sleep(300); await b.shot('3-full-dark'); await b.fits('the full view'); await b.theme('light'); await b.shot('3-full-light'); await b.theme('dark');
  await b.key('Escape'); for (const k of ['chat', 'browser', 'files', 'feeds']) { await b.run(`goSection('${k}');true`); await sleep(500); const over = await b.run(EVERY); ok(`the phone: in ${k} likewise`, !over, over); if (k === 'chat') await b.shot('6-chat'); } await b.click('#podbar .podopen');
  await b.run(`podJump(170);true`); await sleep(400); await b.run(`history.back();true`); await sleep(500); ok('Back closes the full view', await b.run(`!document.getElementById('modal').classList.contains('on')&&U.sel==='feeds'`)); await b.click('#podbar .podplay');
  const said = await b.run(T);
  ok('the computer goes on from where the phone got to', await a.until(`ENGINE.syncOnce().then(()=>{const p=podPlace(POD.ep.id);return p&&p.t>=169})`, LONG)); await a.click('#podbar .podplay'); ok('and is not pulled back to its own old place', await a.until(PLAYS) && await a.run(T) >= said - 2, `${said} ${await a.run(T)}`); await a.click('#podbar .podplay');
  await a.run(`podJump(20);true`); await sleep(2000); ok('going back on purpose reaches the phone', await b.until(`ENGINE.syncOnce().then(()=>podPlace(POD.ep.id).t===20)`, LONG), await b.run(`JSON.stringify(podPlace(POD.ep.id))`));

  // what is said of it, and where
  const log = await a.run(`JSON.stringify(ENGINE.raw())`); ok('the log has the places, and no episode\u2019s address in them', log.includes('podcast-place') && !log.includes('.wav') && !log.includes('/e3?auth'));
  const n = await a.run(`ENGINE.raw().filter(e=>e.kind==='podcast-place').length`); ok('few entries for all that', n < 40, String(n)); console.log(`   ${n} places in the log, ${Math.round(await a.run(`JSON.stringify(ENGINE.raw().filter(e=>e.kind==='podcast-place')).length`) / n)} characters each with two devices`);

  // kept on this device, and its host gone
  await b.run(`feedOpen(D.feeds[0].id+'|${AT}/e2?auth=${KEY}');true`); await sleep(300); await b.click('[data-podkeep]'); ok('an episode is kept', await b.until(`!!document.querySelector('[data-podkeep]')&&document.querySelector('[data-podkeep]').textContent.includes('Remove')`)); await b.shot('4-kept'); await b.fits('an episode');
  ok('and nothing of it is in the shared log', !(await b.run(`JSON.stringify(ENGINE.raw())`)).includes('/e2?auth') && !await b.run(`ENGINE.view().some(e=>e.op==='file+'||e.op==='media+')`));
  gone = true; asked.length = 0; await b.reload(); await b.until(READY, LONG); await b.run(shows); ok('with the host gone it is still there to play', await b.until(`[...document.querySelectorAll('.gt')].some(g=>g.textContent==='DOWNLOADED')`)); await b.shot('5-offline');
  await b.run(`${row(2)}.querySelector('.podgo').click();true`); ok('and plays, asking its host for nothing', await b.until(PLAYS) && !asked.some((u) => u.endsWith('.wav')), asked.join()); await b.run(`podJump(120);true`); ok('and can be moved about in', await b.until(`${T}>=120&&${T}<130&&${PLAYS}`));
  await b.run(`podToggle(POD.ep.key);${row(2)}.querySelector('.fitem').click();true`); await sleep(300); await b.click('[data-podkeep]'); ok('and is removed', await b.run(`EODB_MEDIA.fileFor('pod-'+POD.ep.id).then(f=>!f)`) && await b.run(`document.querySelector('[data-podkeep]').textContent.includes('Download')`));
  gone = false; await a.click('#podbar .podx'); ok('the bar is closed', await a.run(`!document.getElementById('podbar')&&!document.body.classList.contains('podon')`));
  ok('no errors on either page', !a.errors.length && !b.errors.length, [...a.errors, ...b.errors].join(' | ')); await a.close(); await b.close();
} catch (e) { ok(e.message, false, e.stack); }
finally { web2.closeAllConnections(); web2.close(); site.close(); relay.server.closeAllConnections(); relay.server.close(); }
console.log(`screenshots: ${SHOTS}`); done();
