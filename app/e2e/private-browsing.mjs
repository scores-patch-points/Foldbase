// private-browsing.mjs: the web version's Browser reading sites that refuse a frame (sealed-page.mjs), in a real Chrome, with sites made up here and a sealed line that is a stand-in
// (the line itself: test/two-relays.test.mjs, test/pipe.test.mjs). Every made-up name leads to a trap on this computer, so anything the
// frame reaches for by itself is seen; every other name (Chrome's own errands) leads nowhere.
//   node app/e2e/private-browsing.mjs            screenshots in SHOTS
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

if (!CHROME) { console.log('no Chrome here: skipped'); process.exit(0); }
const app = fileURLToPath(new URL('..', import.meta.url)), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'private-browsing-shots'); fs.mkdirSync(SHOTS, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-'));
let failed = 0; const check = (ok, what, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '}${what}${ok || !more ? '' : `: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); if (!ok) failed++; };

const caught = []; const trap = net.createServer((c) => { c.on('error', () => {}); caught.push('a line'); c.once('data', (d) => { caught.push(d.toString('latin1')); c.destroy(); }); }); await new Promise((r) => trap.listen(0, '127.0.0.1', r)); const TRAP = trap.address().port;
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
const web = http.createServer((q, r) => { const p = path.join(app, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (q.url === '/blank') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%}#bz{position:fixed;inset:0}</style><div id="bz"></div>'); }
  fs.readFile(p, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[p.split('.').pop()] || 'application/octet-stream' }); r.end(e ? '' : b); }); }); await new Promise((r) => web.listen(0, '127.0.0.1', r));
const AT = `http://127.0.0.1:${web.address().port}`;

const direct = `http://127.0.0.1:${TRAP}`, DENY = { 'x-frame-options': 'DENY' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8Dwn4EIwDiqEAAcvgP/2s0k5wAAAABJRU5ErkJggg==';
const font = ['/System/Library/Fonts/Supplemental/Andale Mono.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'].find((f) => fs.existsSync(f));
const hostile = `<!doctype html><html onclick="top.pwned=1"><head><title>Hostile &lt;b&gt;</title>
<meta http-equiv="refresh" content="0;url=${direct}/refresh"><meta http-equiv="Content-Security-Policy" content="default-src *"><base target="_top">
<link rel="preconnect" href="https://preconnect.example"><link rel="dns-prefetch" href="//dns.example"><link rel="prefetch" href="${direct}/prefetch"><link rel="preload" as="image" href="${direct}/preload"><link rel="icon" href="${direct}/icon"><link rel="manifest" href="${direct}/manifest">
<link rel="stylesheet" href="/evil.css"><style>@import "${direct}/import.css";body{background:url(${direct}/bg)} @font-face{font-family:x;src:url(${direct}/font)} body{font-family:x}</style>
<script>parent.postMessage({sealed:1,go:'https://stolen.example/'},'*');top.pwned=1;fetch('${direct}/fetch')</script></head>
<body onload="top.pwned=1" background="${direct}/body"><h1>Words that should show</h1>
<img src="${direct}/img" onerror="top.pwned=1"><img src="x" srcset="${direct}/set 1x" onerror="parent.pwned=1"><img src=x onerror=parent.pwned=1>
<iframe src="${direct}/iframe"></iframe><iframe srcdoc="<script>top.pwned=1</script>"></iframe><object data="${direct}/object"></object><embed src="${direct}/embed"><video src="${direct}/video" poster="${direct}/poster" autoplay></video><audio src="${direct}/audio" autoplay></audio>
<svg><script>top.pwned=1</script><use href="${direct}/use#x"/><image href="${direct}/svgimage" width="9" height="9"/><a><animate attributeName="href" values="${direct}/animate"/><text y="9">t</text></a><foreignObject><iframe src="${direct}/foreign"></iframe></foreignObject></svg>
<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=${direct}/mx onerror=parent.pwned=1&gt;"></table></mtext></math>
<noscript><p title="</noscript><img src=x onerror=parent.pwned=1>"></noscript><template shadowrootmode="open"><img src="${direct}/shadow"></template>
<p style="background:url('${direct}/style');-webkit-mask:image-set('${direct}/set' 1x)">styled</p>
<noscript><link rel="preconnect" href="${direct}/nolink"><meta http-equiv="refresh" content="0;url=${direct}/nometa"></noscript><script type="speculationrules">{"prefetch":[{"source":"list","urls":["${direct}/speculate"]}]}</script>
<table background="${direct}/table"><tr><td>x</table><input type="image" src="${direct}/input"><svg fill="url(${direct}/fill#a)" filter="url(${direct}/filter#a)"><style>@\\69mport "${direct}/escaped";text{background:u\\72l(${direct}/url)}</style><filter><feImage href="${direct}/fe"/></filter><rect mask="url(${direct}/mask#a)" width="9" height="9"/></svg><math href="${direct}/math"><mi>x</mi></math>
<form name="querySelectorAll"><input name="attributes"><input name="localName"><input name="removeAttributeNode"></form><img name="addEventListener"><img name="getElementById">
<form id="f" action="${direct}/form" method="get" onsubmit="top.pwned=1"><input name="q" autofocus onfocus="top.pwned=1"><button id="sub" formaction="${direct}/formaction">Send</button></form>
<form id="p" action="${direct}/post" method="post"><button id="post">Post</button></form>
<a id="js" href="javascript:top.pwned=1">script</a> <a id="ping" href="https://next.example/x" ping="${direct}/ping" target="_top">next</a> <a id="top" href="${direct}/top" target="_top">top</a></body></html>`;
const long = '<p>Plain words of an article that is long enough to be read by a person. </p>'.repeat(8);
const SITES = {
  'https://hostile.example/': [200, { 'content-type': 'text/html', ...DENY }, hostile],
  'https://hostile.example/evil.css': [200, { 'content-type': 'text/css' }, `@import url(${direct}/deep.css);h1{color:rgb(1,2,3);background:url("${direct}/css")}`],
  'https://old.example/': [302, { location: '/a/page' }, ''],
  'https://old.example/a/page': [301, { location: 'http://www.old.example/a/page?x=1' }, ''],
  'https://www.old.example/a/page?x=1': [200, { 'content-type': 'text/html; charset=windows-1251', 'content-security-policy': "frame-ancestors 'self'" }, Buffer.concat([Buffer.from('<!doctype html><title>'), Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), Buffer.from(`</title><link rel="stylesheet" href="../s/main.css"><h1 id="h">H</h1><img id="near" src="pic.png" width="40" height="30"><img id="lazy" class="lazy" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="//cdn.example/lazy.png"><p><a id="rel" href="../b?y=2#part">rel</a> <a id="frag" href="#h">up</a></p>${long}<form action="/search"><input type="hidden" name="k" value="1"><input id="q" name="q"><button id="find">Find</button></form><div style="height:5000px"></div><img id="far" src="far.png">`)])],
  'https://www.old.example/s/main.css': [200, { 'content-type': 'text/css' }, '@import "more.css";@font-face{font-family:F;src:url(f.woff2)}@font-face{font-family:Unused;src:url(unused.woff2)}h1{font-family:F}'],
  'https://www.old.example/s/more.css': [200, { 'content-type': 'text/css' }, 'h1{color:rgb(9,8,7);background-image:url("../bg.png")}.never{background:url(never.png)}'],
  'https://www.old.example/b?y=2': [200, { 'content-type': 'text/html', ...DENY, 'set-cookie': 'a=1' }, `<title>B</title>${long}<div style="height:3000px"></div><h2 id="part">Part</h2>`],
  'https://www.old.example/search?k=1&q=caf%C3%A9+%26': [200, { 'content-type': 'text/html', ...DENY }, `<title>Found</title>${long}`],
  'https://app.example/': [200, { 'content-type': 'text/html', ...DENY }, '<title>App</title><div id=root></div><script src=a.js></script>'],
  'https://login.example/': [200, { 'content-type': 'text/html', ...DENY }, `<title>In</title>${long}<form method=post><input type=password id=pw><button id=in>In</button></form>`],
  'https://open.example/': [200, { 'content-type': 'text/html' }, '<title>Open</title>ok'],
  'https://file.example/x.zip': [200, { 'content-type': 'application/zip' }, 'zip'],
};
for (const p of ['https://www.old.example/a/pic.png', 'https://cdn.example/lazy.png', 'https://www.old.example/a/far.png', 'https://www.old.example/bg.png']) SITES[p] = [200, { 'content-type': 'image/png' }, Buffer.from(PNG, 'base64')];
SITES['https://www.old.example/s/f.woff2'] = [200, { 'content-type': 'font/woff2' }, font ? fs.readFileSync(font) : ''];

const chrome = await launch(profile, { args: ['--hide-scrollbars', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-features=IsolateSandboxedIframes', `--host-resolver-rules=MAP *.example 127.0.0.1:${TRAP}, MAP *.invalid 127.0.0.1:${TRAP}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] });
const tooLong = setTimeout(() => { console.log('FAIL took too long'); chrome.process.kill(); process.exit(1); }, 170_000);
try {
  const cdp = await connect(chrome.version.webSocketDebuggerUrl), session = await openTab(cdp), send = (m, p) => cdp.send(m, p, session), contexts = new Map(), said = [];
  cdp.on((m) => { if (m.method === 'Runtime.executionContextCreated') contexts.set(m.params.context.id, m.params.context); if (m.method === 'Runtime.executionContextDestroyed') contexts.delete(m.params.executionContextId); if (m.method === 'Runtime.executionContextsCleared') contexts.clear(); if (m.method === 'Runtime.exceptionThrown') console.log('threw:', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); if (m.method === 'Runtime.consoleAPICalled') said.push(JSON.stringify(m.params.args.map((a) => a.value))); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Page.navigate', { url: `${AT}/blank` }); await sleep(800);
  const evaluate = async (expression, contextId) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...(contextId ? { contextId } : {}) }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const inFrame = (e) => { const c = [...contexts.values()].filter((x) => x.origin !== AT && x.auxData?.isDefault).at(-1); return c ? evaluate(e.replaceAll('document.querySelector', 'Q.querySelector').replace(/^/, 'var Q={querySelector:(s)=>Document.prototype.querySelector.call(document,s),querySelectorAll:(s)=>Document.prototype.querySelectorAll.call(document,s)};'), c.id) : Promise.reject(new Error('no frame')); };
  const until = async (f, what, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await f().catch(() => false)) return true; check(false, `waited for ${what}`, await tab().catch(String)); return false; };
  const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
  const shot = async (n) => fs.writeFileSync(path.join(SHOTS, `${n}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await size(1100, 750);
  const sites = Object.fromEntries(Object.entries(SITES).map(([k, [s, h, b]]) => [k, [s, h, Buffer.from(b).toString('base64')]]));
  await evaluate(`(async()=>{ const SITES=${JSON.stringify(sites).replaceAll('<', '\\u003c')}, page=await import('/sealed-page.mjs'), {framedHost}=await import('/browser-host-framed.mjs'), {mountBrowser}=await import('/browser-ui.mjs');
    window.ASKED=[]; window.WROTE=[]; window.OPENED=[]; window.CLOSED=0; window.DOWN=false; window.SLOW=0; window.ABORTED=0;
    const line={...page,pipes:()=>1,ownPipe:()=>false,siteSession:async()=>({ async get(u,{signal}={}){ ASKED.push(u); if(SLOW){ await new Promise((r,j)=>{setTimeout(r,SLOW);signal.addEventListener('abort',()=>{ABORTED++;j(signal.reason)})}); } if(DOWN) throw new Error('The second relay did not answer.'); const s=SITES[u.split('#')[0]]; if(!s) return new Response('no',{status:404,headers:{'content-type':'text/html'}}); const b=Uint8Array.from(atob(s[2]),c=>c.charCodeAt(0)); const h=new Headers(s[1]); return {status:s[0],ok:s[0]===200,headers:h,body:new Response(b).body}; }, close(){CLOSED++;} })};
    const host=framedHost({line:async()=>line,wide:'wss://pipe.example/',open:u=>OPENED.push(u)});
    window.B=mountBrowser({root:document.getElementById('bz'),host,device:'d'.repeat(64),space:{view:()=>[],append:(op,body)=>WROTE.push([op,body]),onChange:()=>()=>{}}}); })()`);
  const go = (u) => evaluate(`B.command('open',${JSON.stringify(u)})`), tab = () => evaluate('(()=>{const s=B.state();return s.tabs.find(t=>t.id===s.active)})()'), strip = () => evaluate("document.querySelector('.bz-way')?.textContent||document.querySelector('.bz-note')?.textContent||''");
  const settled = async (u) => until(async () => { const t = await tab(); return t.url.startsWith(u) && !t.loading; }, u), asked = () => evaluate('ASKED');
  const key = async (sel) => inFrame(`document.querySelector(${JSON.stringify(sel)}).click()`);

  // ---- a page that tries everything
  await go('https://hostile.example/'); await settled('https://hostile.example'); await sleep(1500);
  check((await inFrame('document.body.innerText')).includes('Words that should show'), 'a hostile page\u2019s words are shown'); await shot('hostile');
  check(await inFrame('getComputedStyle(document.querySelector("h1")).color') === 'rgb(1, 2, 3)', 'and its own styles');
  check((await inFrame('self.origin')) === 'null', 'its origin is its own, and nobody\u2019s');
  check(!(await evaluate('window.pwned')) && !(await inFrame('window.pwned')), 'none of its scripts ran');
  check(await inFrame(`document.querySelectorAll('script,iframe,object,embed,meta,link,base,template,animate,video,audio').length`) === 0, 'nothing that acts is left in it');
  check(await inFrame(`[...document.querySelectorAll('*')].every(n=>[...Object.getOwnPropertyDescriptor(Element.prototype,'attributes').get.call(n)].every(a=>!a.name.startsWith('on')&&!(a.name==='href'&&a.value[0]!=='#'&&!a.value.startsWith('https://held.invalid/'))&&!(a.name==='src'&&!/^(data|blob):/.test(a.value))))`), 'no handler, and no address, is left in it');
  for (const [id, says] of [['js', 'Address hidden'], ['post', 'form does not work'], ['sub', 'does not go there'], ['top', 'does not go there'], ['ping', 'Reading page']]) { await go('https://hostile.example/'); await settled('https://hostile.example'); await key(`#${id}`); await sleep(400); check((await strip()).includes(says), `pressing "${id}" in it: ${says}`, await strip()); }
  await go('https://hostile.example/'); await settled('https://hostile.example');
  check(!(await evaluate('window.pwned')), 'nor after pressing what is in it');
  check(caught.length === 0, 'the frame reached nothing by itself', caught.map((c) => c.slice(0, 60)));
  // what if the cleaning missed something: the frame's own policy stops it
  const tried = await inFrame(`(async()=>{const o={};o.fetch=await fetch('${direct}/f').then(()=>1,()=>0);o.img=await new Promise(r=>{const i=new Image();i.onload=()=>r(1);i.onerror=()=>r(0);i.src='${direct}/i'});const s=document.createElement('script');s.textContent='window.ran=1';document.head.append(s);o.script=window.ran||0;const l=document.createElement('link');l.rel='stylesheet';l.href='${direct}/l';document.head.append(l);try{o.ls=!!localStorage}catch{o.ls=0}try{o.top=top.document.title}catch{o.top=0}await new Promise(r=>setTimeout(r,600));return o})()`);
  check(Object.values(tried).every((x) => !x) && caught.length === 0, 'and its policy would stop a script, a picture, a style or a request that was missed', { tried, caught: caught.map((c) => c.slice(0, 60)) });

  // ---- an ordinary page
  await evaluate('ASKED.length=0'); await go('https://old.example/'); await settled('https://www.old.example/a/page'); await sleep(1500);
  let t = await tab(); check(t.title === '\u041f\u0440\u0438\u0432\u0435\u0442', 'redirects followed, http made https, and its character set read', t.title);
  check(/Reading page/.test(await strip()) && /Open in a normal tab/.test(await strip()), 'it says it is a reading page', await strip());
  check(await inFrame('getComputedStyle(document.querySelector("h1")).color') === 'rgb(9, 8, 7)', 'a style another style asks for is there'); await shot('page');
  const loaded = (sel) => inFrame(`(()=>{const i=document.querySelector('${sel}');return i.src.startsWith('blob:')&&i.complete&&i.naturalWidth===1})()`);
  check(await loaded('#near') && await loaded('#lazy'), 'pictures, a lazy one too'); let a = await asked();
  check(!a.includes('https://www.old.example/a/far.png'), 'a picture far down is not fetched yet'); await inFrame('scrollTo(0,99999)'); check(await until(() => loaded('#far'), 'the far picture'), 'and is when it comes near');
  check(a.includes('https://www.old.example/bg.png') && a.includes('https://www.old.example/s/f.woff2') && !a.some((u) => /never|unused/.test(u)), 'of a style\u2019s pictures and fonts, only the ones in use', a);
  check(await inFrame('getComputedStyle(document.querySelector("h1")).backgroundImage.includes("blob:")') && (!font || await inFrame('[...document.fonts].some(f=>f.status==="loaded")')), 'and they are drawn', await inFrame('[getComputedStyle(document.querySelector("h1")).backgroundImage,...[...document.fonts].map(f=>f.family+f.status)]'));
  const n = (await asked()).length; await key('#frag'); await sleep(200); check((await asked()).length === n && await inFrame('scrollY') < 100, 'a link inside the page moves in it');
  await inFrame(`document.querySelector('#q').value='caf\u00e9 &'`); await key('#find'); await settled('https://www.old.example/search?k=1&q=caf%C3%A9+%26'); check((await tab()).title === 'Found', 'a search form works');
  await evaluate("document.querySelector('.bz-bar button').click()"); await settled('https://www.old.example/a/page'); check((await tab()).canForward, 'Back goes back');
  await sleep(400); await key('#rel'); await settled('https://www.old.example/b?y=2'); check(await until(() => inFrame('scrollY > 500'), 'the part'), 'a link to a part of another page lands there');
  check((await asked()).every((u) => u.startsWith('https://')) && caught.length === 0, 'everything went over the sealed line', caught.map((c) => c.slice(0, 60)));

  // ---- said plainly
  await go('https://app.example/'); await settled('https://app.example'); await sleep(300); check(/needs scripts/.test(await strip()), 'a page that is only scripts says so', await strip());
  await evaluate("[...document.querySelectorAll('.bz-way button')].at(-1).click()"); check((await evaluate('OPENED')).at(-1) === 'https://app.example/', 'and opens in a normal tab');
  await go('https://login.example/'); await settled('https://login.example'); await sleep(300); check(/cannot sign in/.test(await strip()) && await inFrame("document.querySelector('#pw').disabled"), 'a sign-in page says so, and takes no password', await strip());
  await key('#in'); await sleep(200); check(/form does not work/.test(await strip()), 'so does a form that sends'); await size(375, 700); await sleep(300); await shot('phone'); await size(1100, 750);
  await go('https://file.example/x.zip'); await settled('https://file.example'); check(/a file, not a page/.test(await strip()), 'and a file');
  await go('https://open.example/'); await until(async () => (await tab()).way === 'reading' && !(await tab()).loading, 'the reading page'); await sleep(500); check(caught.length === 0 && /Address hidden/.test(await strip()), 'a site that allows a frame is read over the line too', await strip());
  await evaluate("[...document.querySelectorAll('.bz-way button')].find(b=>b.textContent==='Full page').click()"); await until(async () => (await tab()).way === 'direct', 'the full page'); check(/Full page/.test(await strip()) && /Address shown/.test(await strip()), 'Full page shows it whole, and it says the address shows'); await sleep(500);
  check(caught.length > 0, 'the trap does catch what Chrome loads by itself'); caught.length = 0;
  await evaluate("document.querySelector('.bz-way button').click()"); await until(async () => (await tab()).way === 'reading', 'the reading page'); await sleep(500); check(caught.length === 0, 'and back over the line');
  await evaluate('DOWN=true;ASKED.length=0'); await go('https://open.example/'); await until(async () => (await tab()).error, 'the failure'); await sleep(500); check(/did not answer/.test(await strip()) && caught.length === 0, 'when the line fails it says so, and does not go around it', await strip()); await shot('failed'); await evaluate('DOWN=false');
  await evaluate('SLOW=5000;ABORTED=0'); await go('https://app.example/'); await sleep(400); await evaluate("B.command('closetab')"); await sleep(300); check(await evaluate('ABORTED') === 1, 'leaving stops what was being fetched'); await evaluate('SLOW=0');

  // ---- nothing is written down
  await sleep(3500); const kept = await evaluate('JSON.stringify({ls:Object.entries(localStorage).filter(([k])=>k!=="bz-history"),ss:{...sessionStorage},cookie:document.cookie})');
  check((await evaluate('WROTE')).length === 0, 'nothing went to the space'); check(!/\.example/.test(kept), 'nor to this device, but the Browser\u2019s own history', kept); check(!said.some((x) => /\.example/.test(x)), 'nor to the console', said);
  check(await evaluate('(async()=>(await caches.keys()).length+(await indexedDB.databases()).length)()') === 0, 'and no store was made');
} catch (e) { check(false, e.stack); } finally { clearTimeout(tooLong); chrome.process.kill(); web.close(); web.closeAllConnections(); trap.close(); await sleep(500); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
