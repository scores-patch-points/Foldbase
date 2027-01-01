// private-passkey.mjs: messages locked with a passkey and no password, in the real page, with a virtual authenticator that answers as real ones do (PRF). The recovery key is shown, and opens them too.
//   node app/e2e/private-passkey.mjs            (SHOTS=<folder> keeps pictures)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { host, browser, ok, done, sleep, READY } from './offline-lib.mjs';
if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-passkey-')), web = await host(), shots = process.env.SHOTS, js = JSON.stringify, PEER = `'n:'+'a1'.repeat(32)`;
const press = (t) => `(()=>{const b=[...document.querySelectorAll('#sheet button,#main button')].find(e=>e.innerText.trim()===${js(t)});if(!b)return false;b.click();return true})()`;
let a;
try {
  a = await browser(path.join(dir, 'a'), { shape: 'phone', routes: [], args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });   // a passkey needs a name, not a number
  const tap = async (t) => { const r = await a.cdp.send('Runtime.evaluate', { expression: press(t), returnByValue: true, userGesture: true }, a.s); return r.result.value; };   // a passkey is asked for by a person's own press
  const auth = async (o = {}) => (await a.cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true, ...o } }, a.s)).authenticatorId;
  const shot = async (n) => { if (shots) { await sleep(300); fs.writeFileSync(path.join(shots, n + '.png'), Buffer.from((await a.cdp.send('Page.captureScreenshot', { format: 'png' }, a.s)).data, 'base64')); } };
  await a.cdp.send('WebAuthn.enable', {}, a.s); const id = await auth();
  await a.go(`http://localhost:${web.port}/`); ok('starts', await a.until(READY, 200000), a.errors.join(' / ')); await a.run('(async()=>{await keepNow();return 1})()'); await a.until('!UNSAVED&&PRIV.of===ENGINE', 30000);
  await a.run(`(async()=>{await appendQ('mesh+',{id:'old1',peer:${PEER},who:'Ann',x:'from before the lock',hops:0});await ENGINE.settle();refreshLog();goSection('messages');render();return 1})()`);
  await a.until(`/Give messages their own lock/.test(document.getElementById('main').innerText)`); await a.run(press('Give messages their own lock')); await a.until(`!!document.getElementById('pv2')`);
  await a.run(`(()=>{const c=navigator.credentials,real=c.create.bind(c);c.create=async()=>{c.create=real;throw new DOMException('not now','NotAllowedError')}})();1`); await tap('Use a passkey instead'); ok('stopping at the passkey makes nothing, and says so', await a.until(`/was not used/.test(document.getElementById('pvsaid').textContent)`, 20000) && await a.run(`!PRIV.area&&PRIV.show==null&&!privHas()`), await a.run(`document.getElementById('sheet').innerText`));
  await tap('Use a passkey instead');
  ok('the recovery key is shown', await a.until(`!!document.querySelector('#sheet code')`, 20000), await a.run(`document.getElementById('sheet').innerText`)); await sleep(1500); const key = await a.run(`(document.querySelector('#sheet code')||{}).textContent||''`); ok('and stays until it is kept, with old messages waiting', key.length === 44 && await a.run(`document.getElementById('modal').classList.contains('on')&&document.querySelector('#sheet code').getBoundingClientRect().width>0`), await a.run(`document.getElementById('sheet').innerText`)); await shot('key');
  await a.run(press('I kept it')); ok('then the old ones are offered', await a.until(`/1 message is in your Foldbase/.test(document.getElementById('sheet').innerText)`, 30000)); await a.run('closeM();1');
  await a.run(`(async()=>{await talkPut('mesh+',{id:'new1',peer:${PEER},who:'Ann',x:'after the lock',hops:0});render();return 1})()`); ok('the key is not in the page or the Foldbase afterwards', await a.run(`PRIV.show==null&&!JSON.stringify(ENGINE.viewAll()).includes(${js(key)})&&!JSON.stringify(Object.values(localStorage)).includes(${js(key)})`));
  await a.run('privLock();1'); ok('locked, it asks for the passkey', await a.until(`/Use passkey/.test(document.getElementById('main').innerText)&&talkLog().length===0`)); await shot('locked-passkey');
  await tap('Use passkey'); ok('the passkey opens them', await a.until(`/after the lock/.test(document.getElementById('main').innerText)`, 60000), await a.run(`document.body.innerText.slice(0,300)`));
  await a.reload(); await a.until(READY, 200000); await a.run(`goSection('messages');1`); ok('after starting again they are locked', await a.until(`/Messages are locked/.test(document.getElementById('main').innerText)`)); 
  await a.cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: id }, a.s); await a.run(press('Use password')); await a.until(`!!document.getElementById('pv2')`); await a.run(`document.getElementById('pv2').value=${js(key)};1`); await a.run(press('Open')); ok('with the passkey lost, the recovery key opens them', await a.until(`/after the lock/.test(document.getElementById('main').innerText)`, 60000), await a.run(`document.getElementById('sheet').innerText`));
  ok('no errors in the page', !a.errors.length, a.errors.join(' / '));
} catch (e) { ok('ran to the end', false, String(e && e.stack || e)); }
if (a) await a.close(); web.close(); fs.rmSync(dir, { recursive: true, force: true });
done();
