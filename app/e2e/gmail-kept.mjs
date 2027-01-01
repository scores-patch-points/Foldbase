// gmail-kept.mjs: Gmail in a saved Foldbase, in a real browser, against the stand-in on this computer: a letter is shown as its sender laid it out and nothing in it runs or calls home; after a
// reload Mail is there at once with Google cut off; what is on the disk cannot be read; signing out removes it.   node app/e2e/gmail-kept.mjs   (SHOTS=<folder> keeps screenshots)
import http from 'node:http';
import { SAMPLE, startStandin } from '../test/google-standin.mjs';
import { start, waitFor } from './devices.mjs';
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + String(detail).slice(0, 500) : '')); };
const called = [], web = http.createServer((q, r) => { called.push(q.url); r.end('x'); }); await new Promise((r) => web.listen(0, '127.0.0.1', r)); const home = `http://127.0.0.1:${web.address().port}`;
const letter = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><html><head><style>.deal{background:#0a7d4f;color:#fff}</style><meta http-equiv="refresh" content="0;url=${home}/refresh"><base href="${home}/"></head>
<body onload="parent.__pwned=1"><table width="100%"><tr><td class="deal" style="padding:24px;font-size:28px">Winter seeds</td></tr></table><p>Quarterly parsnip report</p><img src="cid:dot@x" width="40" height="40"><img src="${home}/pixel.png" width="1" height="1"><img src="${home}/photo.png" width="200" height="80">
<a id="go" href="https://shop.example/">Shop</a><a id="bad" href="javascript:parent.__pwned=2">Bad</a><script>parent.__pwned=3;fetch('${home}/script')</script><svg onload="parent.__pwned=4"></svg><iframe src="${home}/frame"></iframe><form action="${home}/form"><input name="p"></form></body></html>`;
const raw = ['From: Garden <g@example.org>', 'To: me@example.org', 'Subject: Winter seeds', 'Date: Tue, 15 Dec 2026 10:00:00 +0000', 'Content-Type: multipart/related; boundary="o"', '', '--o', 'Content-Type: text/html; charset=utf-8', '', letter, '--o', 'Content-Type: image/png', 'Content-ID: <dot@x>', 'Content-Transfer-Encoding: base64', '', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', '--o--', ''].join('\r\n');
const google = await startStandin({ mail: [{ id: 'html1', unread: true, at: Date.UTC(2026, 11, 15, 10), from: 'Garden <g@example.org>', subject: 'Winter seeds', snippet: 'Seeds', raw }, ...SAMPLE] }), S = await start();
const onDisk = (work) => `(async()=>{const db=await new Promise((r)=>{const q=indexedDB.open('foldbase-mail');q.onsuccess=()=>r(q.result)}),o=db.transaction('o').objectStore('o'),g=(q)=>new Promise((r)=>{q.onsuccess=()=>r(q.result)});const v=await g(o.getAll()),k=await g(o.getAllKeys());db.close();return ${work}})()`;
try {
  const token = 'access-e2e', PW = 'nine patient otters'; google.state.access.add(token); google.state.scopeOf.set(token, 'https://www.googleapis.com/auth/gmail.readonly');
  const d = await S.device(S.base, { name: 'mac', config: `window.EODB_ROUTES=['relay:${S.relayUrl}'];window.EODB_GOOGLE_STANDIN=${JSON.stringify(google.url)};` });
  await S.begin(d); await d.ev('void keepNow(true); 1'); await waitFor('the password screen', () => d.ev('!!document.getElementById("bpw2")'), 20000);
  const lock = (sel) => d.ev(`(()=>{for(const i of ${JSON.stringify(sel)})document.getElementById(i).value=${JSON.stringify(PW)};const a=document.getElementById('bask');if(a)a.checked=true;document.getElementById('bgo').click();return 1})()`);   // asked for every time, so that nothing here remembers it
  await lock(['bpw', 'bpw2']); await d.ready(); await waitFor('a saved one', () => d.ev('!UNSAVED'), 90000); await d.note('a note');
  const sign = () => d.ev(`GMAIL.token=${JSON.stringify(token)};GMAIL.until=Date.now()+3e6;U.sel="mail";U.mid=null;render();1`), main = () => d.ev('document.getElementById("main").innerText');
  await sign(); await waitFor('the inbox', async () => (await main()).includes('Winter seeds')); ok('the inbox shows', true); await d.shot('inbox');
  await d.ev('document.querySelector(\'[data-gmail="html1"]\').click()'); await waitFor('the letter', () => d.ev('!!document.querySelector("#gmhost iframe")')); await new Promise((r) => setTimeout(r, 1500));
  const inside = async (expr) => {
    // Chrome gives a sandboxed frame a process of its own, so it is reached as a target; an older one keeps it in the page's frame tree
    const own = (await S.cdp('Target.getTargets', { filter: [{ type: 'iframe' }] })).targetInfos.at(-1), at = own ? (await S.cdp('Target.attachToTarget', { targetId: own.targetId, flatten: true })).sessionId : d.tab;
    const tree = (await S.cdp('Page.getFrameTree', {}, at)).frameTree, f = own ? tree : (tree.childFrames || []).find((x) => x.frame.url === 'about:srcdoc'), { executionContextId } = await S.cdp('Page.createIsolatedWorld', { frameId: f.frame.id }, at);
    const r = await S.cdp('Runtime.evaluate', { expression: expr, contextId: executionContextId, returnByValue: true }, at); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value;
  };
  const look = await inside(`(()=>{const e=document.querySelector('.deal'),c=getComputedStyle(e);return{bg:c.backgroundColor,size:c.fontSize,wide:e.getBoundingClientRect().width>300,picture:document.querySelector('img').naturalWidth,words:document.body.innerText,target:document.getElementById('go').target,bad:document.getElementById('bad').hasAttribute('href'),ahead:document.querySelector('meta[http-equiv="x-dns-prefetch-control"]')?.content,left:document.querySelectorAll('script,iframe,base,meta[http-equiv=refresh]').length,mode:document.compatMode,dots:document.querySelectorAll('img[width="1"]').length}})()`);
  ok('the letter keeps its colours, sizes, table and the picture it carries', look.bg === 'rgb(10, 125, 79)' && look.size === '28px' && look.wide && look.picture === 1 && look.words.includes('Quarterly parsnip report') && look.mode === 'CSS1Compat', JSON.stringify(look));
  ok('its frame has room on the screen', await d.ev('(()=>{const r=document.querySelector("#gmhost iframe").getBoundingClientRect();return r.height>300&&r.width>300})()'));
  ok('links open elsewhere, one that runs leads nowhere, and nothing that acts is left', look.target === '_blank' && !look.bad && look.left === 0 && look.dots === 0 && look.ahead === 'off', JSON.stringify(look));
  ok('nothing in it ran and nothing was fetched', (await d.ev('window.__pwned === undefined')) && called.length === 0, called.join(' ')); await d.shot('letter');
  ok('new mail arriving does not disturb the letter being read', await d.ev('window.__same=document.querySelector("#gmhost iframe");gmailLoad().then(()=>document.querySelector("#gmhost iframe")===window.__same)'));
  await d.press('Show'); await waitFor('the pictures', async () => (await inside('document.querySelector("meta").content')).includes('https:'));
  ok('pictures from the web come only when asked for, and over https', !(await main()).includes('Pictures from the web are off') && (await inside('document.querySelectorAll("img")[1].src')).startsWith('https://127.0.0.1') && called.length === 0, called.join(' '));
  await waitFor('the newest to be kept', () => d.ev('gmailKept().then(async (k) => (await k.has("html1")) && (await k.has("a1")) && (await k.has("b2")) && (await k.has("c3")))'));
  const disk = await d.ev(onDisk("{n:v.length,all:k.join()+v.map((b)=>new TextDecoder('latin1').decode(b)).join('')}"));
  ok('what is kept is on the disk and cannot be read there', disk.n >= 6 && !/parsnip|Winter|Garden|Lovelace|example\.org|html1/.test(disk.all), disk.n);   // regex-ok: the stand-in's own words
  ok('and none of it is in the space', !/parsnip|Lovelace/.test(await d.ev('JSON.stringify(LOG)')));   // regex-ok: the stand-in's own words
  // again, with Google out of reach
  await d.ev('EODB_VAULT.settled()'); await S.cdp('Page.reload', {}, d.tab); await new Promise((r) => setTimeout(r, 800));
  await waitFor('the password box', () => d.ev('!!document.getElementById("bpw")&&!document.getElementById("bpw2")')); ok('while it is locked the key to the mail cannot be read', (await d.ev('localStorage.getItem("eodb-gmail-key")')) === null); await lock(['bpw']);
  await d.ready(); await waitFor('the saved one', () => d.ev('!UNSAVED&&!!window.EODB_GMAIL_KEEP&&!!localStorage.getItem("eodb-gmail-key")'));
  const asked = google.state.seen.length; await d.ev('{const no=async()=>{await new Promise((r)=>setTimeout(r,5000));throw new Error("Google is out of reach.")};window.EODB_GMAIL={...window.EODB_GMAIL,gmailReader:()=>({address:no,inbox:no,message:no})}};window.__t=performance.now();1');
  await sign(); await waitFor('the kept inbox', async () => (await main()).includes('Winter seeds'), 4000); ok(`after a reload the inbox is there before Google answers (${Math.round(await d.ev('performance.now()-window.__t'))} ms, as seen from outside)`, true);
  await d.ev('document.querySelector(\'[data-gmail="html1"]\').click()'); await waitFor('the kept letter', () => d.ev('!!document.querySelector("#gmhost iframe")'), 4000); await new Promise((r) => setTimeout(r, 300));
  ok('and a letter opens with no Google', (await inside('document.body.innerText')).includes('Quarterly parsnip report') && google.state.seen.length === asked);
  await d.ev('U.mid=null;render();void gmailSignOut();1'); await waitFor('it to be gone', () => d.ev(onDisk('v.length===0&&!localStorage.getItem("eodb-gmail-key")'))); ok('signing out removes all of it', true);
  ok('the page threw nothing', S.errors.length === 0, S.errors.join(' | '));
} catch (e) { ok('the run finished', false, e.message + ' ' + S.errors.join(' | ')); } finally { await S.stop(); await google.close(); web.close(); }
console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
