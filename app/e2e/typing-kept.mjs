// typing-kept.mjs: how soon typed words are kept, in a real browser at phone size: on this device at each key (the sealed slot), in the log at the pause,
// and in the person's Gmail folder after it. Then the browser is killed between a key and the pause, and opened again: the words must be there.
// Gmail is a stand-in IMAP server on this computer (test/mail-standins.mjs), never Google. The app has no test door: this script hands the page its own copy of sealed-net.mjs
// (through the DevTools protocol, with the service worker bypassed) whose sealedLine dials the stand-in.
//   node app/e2e/typing-kept.mjs        (SHOTS=<folder> keeps pictures; skips without Chrome)
// NOT MEASURED here: a real Google account, the pipe and in-page TLS (the stand-in is plain IMAP on loopback), a phone's own speed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { host, ok, done, sleep, SHAPES } from './offline-lib.mjs';
import * as S from '../test/mail-standins.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typing-kept-')), profile = path.join(dir, 'p'), shots = process.env.SHOTS, web = await host();
const g = S.gmailImap(); await new Promise((r) => g.server.listen(0, '127.0.0.1', r)); const imapPort = g.server.address().port;
const appends = [];   // when the stand-in was asked to file each message
{ const push = g.stats.said.push.bind(g.stats.said); g.stats.said.push = (c) => { if (/^APPEND /.test(c)) appends.push(Date.now()); return push(c); }; }   // regex-ok: an IMAP verb

// the page's IMAP line, carried by the DevTools protocol to the stand-in: the page calls __imapOut, Node answers with __imapIn / __imapOver
const DIAL = `(()=>{const lines={};let n=0;window.__imapIn=(id,b)=>{const l=lines[id];if(l)l.take(Uint8Array.from(atob(b),(c)=>c.charCodeAt(0)));};window.__imapOver=(id)=>{const l=lines[id];if(l){delete lines[id];l.over();}};
 window.__IMAP_DIAL=(take,over)=>{const id=++n;lines[id]={take,over};__imapOut(JSON.stringify({id,op:'open'}));const b64=(u)=>{let s='';for(const c of u)s+=String.fromCharCode(c);return btoa(s);};
  return Promise.resolve({send:(u)=>__imapOut(JSON.stringify({id,op:'send',b:b64(typeof u==='string'?new TextEncoder().encode(u):u)})),close:()=>__imapOut(JSON.stringify({id,op:'close'}))});};})();`;

async function open() {
  const b = await launch(profile, { args: ['--disable-background-networking', '--disable-component-update'] }); fs.rmSync(path.join(profile, 'DevToolsActivePort'), { force: true });
  const cdp = await connect(b.version.webSocketDebuggerUrl), s = await openTab(cdp), socks = new Map(), errors = [];
  cdp.on((m) => {
    if (m.sessionId !== s) return;
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Fetch.requestPaused') {   // sealed-net.mjs, as served, with its sealedLine going to the stand-in instead
      const id = m.params.requestId;
      cdp.send('Fetch.getResponseBody', { requestId: id }, s).then((r) => {
        const src = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
        const mine = src.replace('export async function sealedLine(', 'async function sealedLineAsServed(') + '\nexport async function sealedLine(host, port, take, over) { return window.__IMAP_DIAL(take, over); }\n';
        return cdp.send('Fetch.fulfillRequest', { requestId: id, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(mine).toString('base64') }, s);
      }).catch((e) => errors.push('stand-in line: ' + e.message));
      return;
    }
    if (m.method !== 'Runtime.bindingCalled' || m.params.name !== '__imapOut') return;
    const { id, op, b: bytes } = JSON.parse(m.params.payload);
    if (op === 'open') { const c = net.connect(imapPort, '127.0.0.1'); socks.set(id, c); c.on('data', (d) => cdp.send('Runtime.evaluate', { expression: `__imapIn(${id},'${d.toString('base64')}')` }, s).catch(() => {})); c.on('close', () => cdp.send('Runtime.evaluate', { expression: `__imapOver(${id})` }, s).catch(() => {})); c.on('error', () => {}); }
    if (op === 'send') socks.get(id)?.write(Buffer.from(bytes, 'base64'));
    if (op === 'close') socks.get(id)?.destroy();
  });
  for (const d of ['Page', 'Runtime']) await cdp.send(`${d}.enable`, {}, s);
  await cdp.send('Runtime.addBinding', { name: '__imapOut' }, s);
  await cdp.send('Network.enable', {}, s); await cdp.send('Network.setBypassServiceWorker', { bypass: true }, s);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*sealed-net.mjs*', requestStage: 'Response' }] }, s);
  const v = SHAPES.phone; await cdp.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: true }, s);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: DIAL }, s);
  const run = async (expression) => { const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (expression, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await run(expression).catch(() => false)) return true; return false; };
  const key = (t) => cdp.send('Input.insertText', { text: t }, s);
  const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, s); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64')); };
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${web.port}/` }, s);
  const kill = () => { b.process.kill('SIGKILL'); for (const c of socks.values()) c.destroy(); cdp.close(); };
  const close = async () => { await cdp.send('Browser.close').catch(() => {}); cdp.close(); await new Promise((r) => (b.process.exitCode !== null ? r() : b.process.on('exit', r))); };
  const tab = async () => { const t = await openTab(cdp); await cdp.send('Runtime.enable', {}, t); await cdp.send('Page.enable', {}, t); await cdp.send('Page.navigate', { url: `http://127.0.0.1:${web.port}/` }, t);
    const r2 = async (expression) => { const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, t); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    return { run: r2, until: async (e, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await r2(e).catch(() => false)) return true; return false; } }; };
  return { run, until, key, shot, kill, close, errors, tab };
}
const READY = 'typeof D!=="undefined"&&!!D&&!!window.ENGINE&&!document.querySelector(".bootwrap")';
const textOf = (id) => `(DOC(${JSON.stringify(id)})||{blocks:[]}).blocks.map((b)=>b.x).join(' ')`;
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

try {
  let b = await open();
  ok('the app opens', await b.until(READY, 120000), b.errors.join(' / '));
  await b.run('keepNow()');   // kept on this device, as Start does
  await b.run(`ENGINE.setGoogle({id:'0123456789abcdef',address:'me@gmail.com',pass:'abcdefghijklmnop'},DEFAULT_ROUTES)`);
  for (let i = 0; i < 300 && !appends.length; i++) await sleep(100);
  ok('Gmail (the stand-in) takes the first copy', appends.length > 0, b.errors.join(' / '));
  await sleep(4000);   // the first copy settles

  b.run('keepNew(false)').catch(() => {}); await b.until('!!document.getElementById("ktxt")', 10000);
  await b.run('document.getElementById("ktxt").focus()');
  const slot = [], log = [], mail = [];
  for (let i = 0; i < 5; i++) {
    const word = `word${i} `, t0 = Date.now(); await b.key(word);
    await b.until(`ENGINE.typingLeft().then((v)=>!!v&&JSON.stringify(v).includes(${JSON.stringify(`word${i}`)}))`, 5000); slot.push(Date.now() - t0);
    const sent = appends.length;
    await b.until(`(()=>{const s=KEEP_SNAP();return !!s.id&&LOG.some((e)=>e.body&&e.body.doc===s.id&&String(e.body.x||'').includes(${JSON.stringify(`word${i}`)}));})()`, 10000); log.push(Date.now() - t0);
    for (let k = 0; k < 200 && appends.length === sent; k++) await sleep(25); mail.push(appends.length > sent ? appends[sent] - t0 : NaN);
    await sleep(800);
  }
  console.log(`   key -> this device's sealed slot: median ${med(slot)} ms (${slot.join(', ')})`);
  console.log(`   key -> the log (pause ${600} ms included): median ${med(log)} ms (${log.join(', ')})`);
  console.log(`   key -> Gmail stand-in APPEND: median ${med(mail)} ms (${mail.join(', ')})`);
  ok('every key is on this device within 300 ms', slot.every((x) => x < 300), slot.join(', '));
  ok('each pause reaches Gmail within 5 s of the key', mail.every((x) => x < 5000), mail.join(', '));
  ok('after the pause the slot is emptied', await b.until('ENGINE.typingLeft().then((v)=>!v)', 5000));
  const id = await b.run('KEEP_SNAP().id');
  await b.shot('typing-1-note');

  // a second tab of the same Foldbase neither reads back nor empties the words the first is typing
  await b.key('typed-in-tab-one'); await b.until('ENGINE.typingLeft().then((v)=>!!v&&JSON.stringify(v).includes("typed-in-tab-one"))', 2000);
  const t2 = await b.tab(); ok('a second tab opens', await t2.until(READY + '&&typeof TYPING_MINE!=="undefined"', 120000)); await sleep(1500);
  ok('the second tab does not keep the slot', (await t2.run('TYPING_MINE')) === false && (await b.run('TYPING_MINE')) === true);
  ok('and it did not write the first tab\'s words as "unsaved"', !(await t2.run('(document.getElementById("snack")||{}).textContent||""')).includes('Unsaved') && (await t2.run('LOG.filter((e)=>e.op==="doc+").length')) === (await b.run('LOG.filter((e)=>e.op==="doc+").length')));
  await t2.run('window.close()').catch(() => {});

  // killed between a key and the pause: no save, no page hiding, nothing
  await b.key('lost-before-the-pause'); await b.until('ENGINE.typingLeft().then((v)=>!!v&&JSON.stringify(v).includes("lost-before-the-pause"))', 2000);
  const killedAt = Date.now(); b.kill(); await sleep(500);
  b = await open();
  ok('opened again after the kill', await b.until(READY, 120000), b.errors.join(' / '));
  ok('the words typed just before the kill are back', await b.until(`${textOf(id)}.includes('lost-before-the-pause')`, 15000), await b.run(textOf(id)).catch((e) => e.message));
  await b.until('((document.getElementById("snack")||{}).textContent||"").includes("Unsaved words kept")', 15000);   // told once they are on this device's disk
  const told = await b.run('(document.getElementById("snack")||{}).textContent||""');
  ok('and the person is told, with Undo', told.includes('Unsaved words kept') && told.includes('Undo'), told + ' ' + JSON.stringify(await b.run(`LOG.filter((e)=>JSON.stringify(e.body||{}).includes('lost-before')).map((e)=>[e.op,e.ts-${killedAt}])`)));
  await b.shot('typing-2-back');
  ok('they become a saved version, and so go to Gmail too', await (async () => { const n = appends.length; for (let k = 0; k < 200 && appends.length === n; k++) await sleep(50); return appends.length > n; })());
  await b.close();
} finally { web.close(); g.server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
done();
