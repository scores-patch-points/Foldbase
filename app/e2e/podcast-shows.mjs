// podcast-shows.mjs: Podcasts as a level of shows, in a real browser, on a phone and on a computer, over stand-in feeds served here: two shows with
// different last episodes and one that fails. The order (latest, then by name, kept on this device), opening a show, an episode playing, Back by
// the arrow, Escape and the browser's Back, Try again on the failing row, focus back on the row opened, a feed of words with one episode far down it under an old name, and nothing wider than the screen. Screenshots in SHOTS.
//   node app/e2e/podcast-shows.mjs
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'podcast-shows-shots');
const PORT = Number(process.env.PORT || 8877), FEED_PORT = PORT + 1, AT = `https://127.0.0.1:${FEED_PORT}`;
if (!CHROME) { console.log('no Chrome here: skipped'); process.exit(0); }
await mkdir(SHOTS, { recursive: true });
const profile = await mkdtemp(path.join(os.tmpdir(), 'ps-'));
const home = await mkdtemp(path.join(os.tmpdir(), 'ps-home-'));

// the stand-in feeds: a followed feed must be https, so a certificate of its own that only this test's Chrome is told to accept
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(home, 'k.pem'), '-out', path.join(home, 'c.pem'), '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
const wav = (() => { const n = 8000 * 3, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(40 * Math.sin(i / 6)); return b; })();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ep = (show, n, date) => `<item><title>${show} episode ${n}</title><guid>${show}-${n}</guid><pubDate>${new Date(date).toUTCString()}</pubDate><description>Notes for episode ${n}.</description><enclosure url="${AT}/${show}-${n}.wav" type="audio/wav" length="${wav.length}"/></item>`;
let bdown = true;
const FEEDS = {
  '/a.xml': () => `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Harbour Talk</title><itunes:image href="${AT}/a.png"/>${ep('a', 1, '2026-12-01T09:00:00Z')}${ep('a', 2, '2026-12-20T09:00:00Z')}</channel></rss>`,
  '/b.xml': () => `<?xml version="1.0"?><rss version="2.0"><channel><title>Allotment Hour</title>${ep('b', 1, '2026-10-02T09:00:00Z')}${ep('b', 2, '2026-11-01T09:00:00Z')}</channel></rss>`,
  '/c.xml': () => (bdown ? null : `<?xml version="1.0"?><rss version="2.0"><channel><title>Back Again</title>${ep('c', 1, '2026-12-24T09:00:00Z')}</channel></rss>`),
  // a feed of words with one episode far down it, kept under a name from before names were read as words
  '/m.xml': () => `<?xml version="1.0"?><rss version="2.0"><channel><title>NYT &gt; Daily</title>${Array.from({ length: 61 }, (_, n) => `<item><title>Story ${n}</title><guid>m-w${n}</guid><pubDate>${new Date(Date.UTC(2026, 11, 22, 0, n)).toUTCString()}</pubDate><description>Words.</description></item>`).join('')}${ep('m', 1, '2026-09-01T09:00:00Z')}</channel></rss>`,
  '/w.xml': () => `<?xml version="1.0"?><rss version="2.0"><channel><title>Only Words</title><item><title>A post</title><guid>w1</guid><pubDate>${new Date('2026-12-23T09:00:00Z').toUTCString()}</pubDate><description>Words.</description></item></channel></rss>`,
};
const feeds = https.createServer({ key: await readFile(path.join(home, 'k.pem')), cert: await readFile(path.join(home, 'c.pem')) }, (q, r) => {
  const u = q.url.split('?')[0], head = { 'access-control-allow-origin': '*' };
  if (FEEDS[u]) { const x = FEEDS[u](); if (x === null) { r.writeHead(500, head); r.end('down'); return; } r.writeHead(200, { ...head, 'content-type': 'application/rss+xml' }); r.end(x); return; }
  if (u === '/a.png') { r.writeHead(200, { ...head, 'content-type': 'image/png' }); r.end(png); return; }
  if (u.endsWith('.wav')) { r.writeHead(200, { ...head, 'content-type': 'audio/wav', 'content-length': wav.length }); r.end(wav); return; }
  r.writeHead(404, head); r.end();
});
await new Promise((ok) => feeds.listen(FEED_PORT, '127.0.0.1', ok));

const server = spawn(process.execPath, [path.join(app, 'serve.mjs'), String(PORT)], { stdio: 'ignore', env: { ...process.env, HOME: home, EODB_NO_BRIDGES: '1' } });
const chrome = await launch(profile, { args: ['--hide-scrollbars', '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required'] });
let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };
try {
  const cdp = await connect(chrome.version.webSocketDebuggerUrl);
  const session = await openTab(cdp);
  const send = (m, p) => cdp.send(m, p, session);
  const errors = [];
  cdp.on((m) => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  await send('Runtime.enable'); await send('Page.enable');
  // this copy reads feeds itself, as one with no sealed line does: the stand-ins are on this computer
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.EODB_PIPE_WIDE='';" });
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (expression, what) => { for (let i = 0; i < 100; i++) { if (await run(expression).catch(() => false)) return true; await sleep(100); } check(false, 'waited for ' + what); return false; };
  const size = async (w, h, mobile) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile }); await send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); await sleep(200); };
  const shot = async (name) => { await sleep(300); const r = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };
  const at = (sel) => run(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+Math.min(r.height/2,20)}})()`);
  const click = async (sel) => { const p = await at(sel); if (!p) { check(false, 'there is no ' + sel); return; } for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(350); };
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: { Escape: 27, Enter: 13 }[k] || 0, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); await sleep(300); };
  const focused = `(()=>{const e=document.activeElement;return e&&(e.dataset.f||e.dataset.k)||''})()`;
  const shows = `[...document.querySelectorAll('.fshow .fsopen b')].map(b=>b.textContent)`;
  // a row of chips that scrolls on its own is not the page going sideways
  const narrow = async (what) => { const wide = await run(`[document.documentElement.scrollWidth>innerWidth?'page '+document.documentElement.scrollWidth:'',...[...document.querySelectorAll('#main *')].filter(e=>{const r=e.getBoundingClientRect();let a=e.parentElement;while(a&&!['auto','scroll'].includes(getComputedStyle(a).overflowX))a=a.parentElement;return r.width>0&&r.right>innerWidth+1&&!a}).map(e=>e.tagName+'.'+e.className+' '+Math.round(e.getBoundingClientRect().right))].filter(Boolean)`); check(!wide.length, what + ': nothing wider than the screen ' + wide.slice(0, 4).join(', ')); };
  const page = `(document.querySelector('.vhead .nm')||{}).textContent||(document.querySelector('.fsort')?'shows':'')`;

  for (const [name, w, h, mobile] of [['phone', 390, 844, true], ['desktop', 1280, 800, false]]) {
    bdown = true;
    await size(w, h, mobile);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
    await until(`typeof ENGINE!=='undefined'&&!!ENGINE&&!!D&&D.ws.length>0`, 'the app');
    await run(`(async()=>{localStorage.removeItem('eodb-feed-order');localStorage.removeItem('eodb-feed-read');
      if(!D.feeds.length){for(const [id,f,t] of [['fa','a','Harbour Talk'],['fb','b','Allotment Hour'],['fc','c','Back Again'],['fw','w','Only Words'],['fm','m','NYT &gt; Daily']])await appendQ('feed+',{id,url:'${AT}/'+f+'.xml',title:t});D=fold();}
      FEEDS.got.clear();FEEDS.show='podcasts';goSection('feeds');return true;})()`);
    await until(`${shows}.length===4&&!document.querySelector('.fshow button[disabled]')`, name + ' the shows');
    await until(`!!document.querySelector('.fpic img')`, name + ' the picture');
    check(JSON.stringify(await run(shows)) === JSON.stringify(['Harbour Talk', 'Allotment Hour', 'NYT > Daily', 'Back Again']), name + ': newest last episode first, the failing one last ' + JSON.stringify(await run(shows)));
    check(await run(`!!document.querySelector('.fshow.bad .fserr')&&document.querySelector('.fshow.bad button.b').textContent==='Try again'&&!document.querySelector('.alert')`), name + ': the failing show says why and offers Try again on its row, no banner');
    check(await run(`document.querySelector('.fshow .fsopen small').textContent.startsWith('2 new')`), name + ': unplayed episodes are counted');
    await narrow(name + ' shows'); await shot(name + '-1-shows');

    await run(`(()=>{const s=document.querySelector('.fsort select');s.value='name';s.dispatchEvent(new Event('change'));return true;})()`); await sleep(200);
    check(JSON.stringify(await run(shows)) === JSON.stringify(['Allotment Hour', 'Back Again', 'Harbour Talk', 'NYT > Daily']), name + ': by name');
    await run('window.__before=1;true'); await send('Page.reload'); await until(`!window.__before&&typeof ENGINE!=='undefined'&&!!ENGINE&&!!D&&D.ws.length>0&&typeof FEEDS!=='undefined'`, 'the app again');
    await run(`FEEDS.show='podcasts';goSection('feeds');true`); await until(`${shows}.length===4`, name + ' the shows again');
    check(await run(`document.querySelector('.fsort select').value==='name'`) && JSON.stringify(await run(shows)) === JSON.stringify(['Allotment Hour', 'Back Again', 'Harbour Talk', 'NYT > Daily']), name + ': the order is kept on this device');
    await run(`(()=>{const s=document.querySelector('.fsort select');s.value='last';s.dispatchEvent(new Event('change'));return true;})()`); await sleep(200);

    await run(`document.querySelector('.fsopen[data-f="fa"]').focus();true`); await key('Enter');
    check(await run(page) === 'Harbour Talk', name + ': a show opens by Enter');
    check(JSON.stringify(await run(`[...document.querySelectorAll('.fitem b')].map(b=>b.textContent)`)) === JSON.stringify(['a episode 2', 'a episode 1']), name + ': its episodes newest first');
    await narrow(name + ' show'); await shot(name + '-2-show');
    await click('.fitem');
    check(await run(`!!document.querySelector('.podacts .podgo')`), name + ': an episode opens with its sound');
    const played = await run(`(async()=>{document.querySelector('.podacts .podgo').click();const a=document.getElementById('podsound');for(let i=0;i<40&&a.currentTime<0.3;i++)await new Promise(r=>setTimeout(r,100));const t=a.currentTime;podClose();return t;})()`).catch((e) => String(e));
    check(typeof played === 'number' && played > 0.2, name + ': it plays (' + played + ')');
    await narrow(name + ' episode'); await shot(name + '-3-episode');
    await click('.vhead .back');
    check(await run(page) === 'Harbour Talk', name + ': the arrow goes back to the show');
    check(await run(focused) === 'fa|a-2', name + ': on the episode that was opened');
    check(await run(`document.querySelectorAll('.fitem.unread').length===1`), name + ': the episode heard is marked');
    await key('Escape');
    check(await run(page) === 'shows', name + ': Escape goes back to the shows');
    check(await run(focused) === 'fa', name + ': on the show that was opened');
    check(await run(`document.querySelector('.fshow .fsopen small').textContent.startsWith('1 new')`), name + ': the count follows');

    await click('.fsopen[data-f="fm"]');
    check(await run(page) === 'NYT > Daily' && JSON.stringify(await run(`[...document.querySelectorAll('.fitem b')].map(b=>b.textContent)`)) === JSON.stringify(['m episode 1']), name + ': a name from before reads as words; the one episode far down its feed is listed');
    await click('.fitem');
    check(await run(`!!document.querySelector('.podacts .podgo')`), name + ': and it opens');
    await click('.vhead .back'); await key('Escape');
    // a show that has episodes and could not be read again: the reason across the page, not in the picture's column
    await run(`FEEDS.got.get('fa').err='It answered 500. Try again.';feedShowOpen('fa');true`);
    const why = await run(`(()=>{const e=document.querySelector('.vfile .fshow.bad .fserr');return e?{t:e.textContent,w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}:null})()`);
    check(why && why.t === 'It answered 500' && why.w > 150 && why.h < 40, name + ': a show page says why in a line ' + JSON.stringify(why));
    await narrow(name + ' show that failed'); await shot(name + '-2b-failed');
    await run(`delete FEEDS.got.get('fa').err;feedBack();true`); await sleep(200);

    await click('.fsopen[data-f="fb"]'); await click('.fitem');
    await run('history.back();true'); await sleep(500);
    check(await run(page) === 'Allotment Hour', name + ': Back goes from an episode to its show');
    await run('history.back();true'); await sleep(500);
    check(await run(page) === 'shows', name + ': Back goes from a show to the shows');

    bdown = false; await click('.fshow.bad button.b');
    await until(`${shows}[0]==='Back Again'&&!document.querySelector('.fshow.bad')`, name + ' the failing show read again');
    check(JSON.stringify(await run(shows)) === JSON.stringify(['Back Again', 'Harbour Talk', 'Allotment Hour', 'NYT > Daily']), name + ': Try again reads it, and it takes its place');
    await shot(name + '-4-again');
    await run(`FEEDS.show='all';render();true`); await sleep(200);
    check(await run(`[...document.querySelectorAll('.fitem b')].map(b=>b.textContent).includes('A post')`), name + ': All is as it was');
    await run(`FEEDS.show='podcasts';render();true`);
  }
  check(!errors.length, 'no errors on the page ' + errors.join(' | '));
} finally {
  chrome.process.kill(); server.kill(); feeds.close(); await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {}); await rm(home, { recursive: true, force: true }).catch(() => {});
}
console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
