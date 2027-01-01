// mesh.mjs: a mesh radio in the real page, with a stand-in for the radio (nothing goes on the air): what is heard is shown and kept, what is written is sent, and
// messages with another Foldbase are packed small by the page's own worker.
//   node app/e2e/mesh.mjs [desktop|phone]            (SHOTS=<folder> keeps pictures; MODEL=1 also fetches the model, 145 MB)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME } from './chrome.mjs';
import { host, browser, ok, done, sleep, READY } from './offline-lib.mjs';

if (!CHROME) { console.log('no Chrome here: not run'); process.exit(0); }
function radio() {   // runs in the page: a Bluetooth device that answers with the firmware's frames (companion v1.19.0)
  const E = new TextEncoder(), T = (s, n) => { const b = new Uint8Array(n); b.set(E.encode(s).slice(0, n)); return [...b]; }, U4 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255], t = Math.floor(Date.now() / 1000), ann = Array(32).fill(0xa1), utf = new TextDecoder('utf-8', { ignoreBOM: true });
  let cb, off; const f = { sent: [], queue: [] }, say = (a) => cb({ target: { value: new DataView(Uint8Array.from(a).buffer) } });
  const write = async (x) => { const b = [...x]; setTimeout(() => {
    if (b[0] === 1) say([5, 1, 22, 22, ...Array(32).fill(9), ...U4(0), ...U4(0), 0, 0, 0, 0, ...U4(910525), ...U4(62500), 7, 5, ...E.encode('Me')]);
    else if (b[0] === 22) say([13, 11, 50, 2, ...U4(1), ...T('x', 12), ...T('Heltec V3', 40), ...T('v1.19.0', 20)]);
    else if (b[0] === 31) say([18, b[1], ...T(b[1] ? '' : 'Public', 32), ...Array(16).fill(b[1] ? 0 : 7)]);
    else if (b[0] === 4) { say([2, ...U4(1)]); say([3, ...ann, 1, 0, 255, ...Array(64).fill(0), ...T('Ann <b>', 32), ...U4(t - 600), ...U4(0), ...U4(0), ...U4(1)]); say([4, ...U4(1)]); }
    else if (b[0] === 10) say(f.queue.shift() || [10]);
    else if (b[0] === 3) { f.sent.push(utf.decode(Uint8Array.from(b.slice(7)))); say([0]); }
    else if (b[0] === 2) { f.sent.push(utf.decode(Uint8Array.from(b.slice(13)))); say([6, 0, 1, 2, 3, f.sent.length, ...U4(2000)]); setTimeout(() => say([0x82, 1, 2, 3, f.sent.length, ...U4(5)]), 50); }
    else say([0]);
  }, 2); };
  f.device = { addEventListener: (n, x) => { off = x; }, removeEventListener() {}, gatt: { connected: false, connect: async () => { f.device.gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristic: async (u) => (u.includes('0002') ? { writeValueWithResponse: write } : { addEventListener: (n, x) => { cb = x; }, startNotifications: async () => {} }) }) }; }, disconnect() { f.device.gatt.connected = false; off(); } } };
  f.fromAnn = (text) => { f.queue.push([16, 20, 0, 0, ...ann.slice(0, 6), 255, 0, ...U4(t), ...E.encode(text)]); say([0x83]); };
  f.onPublic = (text) => { f.queue.push([17, 20, 0, 0, 0, 2, 0, ...U4(t), ...E.encode(text)]); say([0x88, 26, 200, 0x15, 2, 1, 2, 9]); say([0x83]); };
  return f;
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-')), web = await host(), shots = process.env.SHOTS;
const LONG = 'I am at the church on Main Street with the kids. The road by the river is closed, so come the other way. We have water and food for a few days. Can you bring the blue bag from the hall and let mom know we are all safe?\nCall when you leave.';
try {
  for (const shape of process.argv[2] ? [process.argv[2]] : ['desktop', 'phone']) {
    console.log(`-- ${shape}`); const b = await browser(path.join(dir, shape), { shape, routes: [], args: process.env.MODEL ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.local, EXCLUDE huggingface.co, EXCLUDE *.huggingface.co, EXCLUDE *.hf.co'] : [] }), js = JSON.stringify, shot = async (n) => { if (shots) fs.writeFileSync(path.join(shots, `mesh-${shape}-${n}.png`), Buffer.from((await b.cdp.send('Page.captureScreenshot', { format: 'png' }, b.s)).data, 'base64')); };
    await b.go(`http://127.0.0.1:${web.port}/`); ok('starts', await b.until(READY, 200000), b.errors.join(' / '));
    await b.run(`(async()=>{window.R=(${radio})();MESH.device=R.device;MESH.want=true;await meshJoin();return 1})()`); ok('connects, and knows the network', await b.run('meshNet()') === 'TennMesh', await b.run('MESH.err'));
    await b.run(`R.onPublic('Bob: the bridge is <i>open</i>\\nagain');1`); ok('what is heard is kept', await b.until(`LOG.some(e=>e.op==='mesh+')&&!UNSAVED`));
    await b.run(`meshOpen('c:Public','Public');1`); await b.until(`!!document.querySelector('.ib.them')`);
    ok('the name is on a line of its own, and the words are as written', await b.run(`(()=>{const m=document.querySelector('.ib.them'),n=m.querySelector('small'),t=m.querySelector('span');return n.textContent==='Bob'&&t.textContent==='the bridge is <i>open</i>\\nagain'&&n.getBoundingClientRect().bottom<=t.getBoundingClientRect().top+2&&t.getBoundingClientRect().height>30})()`)); await shot('channel');
    ok('the packing reader learns its lessons in the worker', await b.until(`(async()=>{window.Z=await meshWords().pack('Are you home? Call me when you get this.');return Z.length>0})()`, 120000));
    await b.run(`R.fromAnn(Z);1`); ok('a packed message is shown as its words', await b.until(`LOG.some(e=>e.op==='mesh+'&&e.body.fb&&e.body.x==='Are you home? Call me when you get this.')`));
    await b.run(`meshOpen('n:'+'a1'.repeat(32),'Ann');1`); await b.until(`!!document.getElementById('meshroom')`);
    await b.run(`(()=>{const q=document.getElementById('msgq');q.value=${js(LONG)};q.dispatchEvent(new Event('input',{bubbles:true}))})()`); ok('while writing, how much is left', await b.until(`/^\\d+% left$/.test(document.getElementById('meshroom').textContent)`), await b.run(`document.getElementById('meshroom').textContent`)); console.log('  ', LONG.length, 'letters:', await b.run(`document.getElementById('meshroom').textContent`)); await shot('writing');
    await b.run('msgSend();1'); ok('and it goes, packed, with a receipt', await b.until(`R.sent.length===1&&LOG.some(e=>e.op==='mesh-done+'&&e.body.got===true&&e.body.b<=156)`), await b.run('JSON.stringify([R.sent,MESH.err])'));
    ok('what went on the air opens to the same words', await b.run(`(async()=>{const S=await import('./mesh-seal.mjs'),o=await S.open(R.sent[0],{mine:[],theirs:null,at:0,mark:'\\r'});return o.k&&o.k.length===64?meshWords().open(o.air):'no key came with it'})()`) === LONG); await b.until(`/delivered, \\d+ bytes/.test(document.getElementById('ithread').innerText)`); await shot('sent');
    await b.run(`(async()=>{window.P=await meshWords().pack('Is the blue bag from the hall still there? I am at the church on Main Street',1,{shared:[${js(LONG)}]});R.fromAnn(P);return 1})()`); ok('a message that points at what was said is shown whole, and shows that Ann has it', await b.until(`LOG.some(e=>e.op==='mesh+'&&e.body.x==='Is the blue bag from the hall still there? I am at the church on Main Street'&&(e.body.named||[]).length===1)`), await b.run(`JSON.stringify(LOG.filter(e=>e.op==='mesh+').at(-1).body)`));
    await b.run(`(()=>{const q='n:'+'a1'.repeat(32);ENGINE.appendSealed('mesh-key+',{id:'k1',peer:q,pair:'nobody',q:'5a'.repeat(32),side:'a'}).then(()=>{refreshLog();render()});return 1})()`);
    ok('a talk Foldbase locks says so, with a lock beside the name', await b.until(`!!document.querySelector('.msg-head .ivia[aria-label="Locked by Foldbase"] svg, .msg-head .ivia[aria-label="Locked by Foldbase"] i')&&/Foldbase/.test(document.querySelector('.msg-head .ivia').textContent)&&/Nobody else can read it/.test(document.getElementById('ithread').innerText)`), await b.run(`document.querySelector('.msg-head').outerHTML.slice(0,900)`)); await shot('locked');
    await b.run(`document.querySelector('.msg-head [aria-label="Whose radio is this?"]').click();1`); ok('and whose radio it is can be said', await b.until(`/Whose radio is this/.test(document.body.innerText)&&/Connect with them in Foldbase first/.test(document.body.innerText)`)); await shot('whose'); await b.run('closeM();1');
    await b.run(`(async()=>{await ENGINE.share({routes:[]});const k='a1'.repeat(32),key='foldbase-mesh-data:'+ENGINE.logName,base=btoa(String.fromCharCode(...await ENGINE.deltaSummary()));localStorage.setItem(key,JSON.stringify({on:{[k]:{line:[],in:{},out:null,base}},spent:[]}));
      for(const n of ['Water list','Who is where'])await appendQ('tb+',{id:'t'+n.length,name:n});refreshLog();MESH.data=meshDataOf(ENGINE,MESH.radio);await meshWho('n:'+k);return 1})()`);
    ok('changes that wait are listed by name, each with a way to go next', await b.until(`(()=>{const q=document.getElementById('meshq');return q&&/Water list/.test(q.innerText)&&/Who is where/.test(q.innerText)&&q.querySelectorAll('button').length>=2})()`), await b.run(`(document.getElementById('meshq')||document.body).innerText.slice(0,400)`)); await shot('queue');
    await b.run(`[...document.querySelectorAll('#meshq .irow')].find(r=>/Water list/.test(r.innerText)).querySelector('button').click();1`); ok('and the one asked for is next', await b.until(`(()=>{const p=JSON.parse(localStorage.getItem('foldbase-mesh-data:'+ENGINE.logName)).on['a1'.repeat(32)];return p.first&&p.first.length>0})()`)); await b.run('closeM();1');
    ok('nothing is wider than the screen', await b.run('document.documentElement.scrollWidth<=innerWidth'));
    await b.run(`goSection('logins');1`); await sleep(500); await b.run(`[...document.querySelectorAll('.gt')].find(e=>/MESH RADIO/.test(e.textContent)).scrollIntoView();1`); await shot('card');
    if (process.env.MODEL) {   // the real 145 MB from huggingface.co, by the button a person presses
      const LESS = 'Power is out but we have water and food for a few days. Can you let mom know?', before = (await b.run(`meshWords().pack(${js(LESS)},2)`)).length;
      ok('the button for the model is there', await b.run(`!![...document.querySelectorAll('button')].find(e=>/145 MB/.test(e.textContent))`)); await b.run(`[...document.querySelectorAll('button')].find(e=>/145 MB/.test(e.textContent)).click();1`);
      ok('it says how far it is', await b.until(`/%$/.test(MESH.model)`, 60000), await b.run('MESH.model')); ok('it is fetched, checked and opened', await b.until(`MESH.model==='ready'`, 400000), await b.run('MESH.model')); await shot('model');
      const z = await b.run(`(async()=>{window.t=performance.now();const z=await meshWords().pack(${js(LESS)},2);window.t=performance.now()-window.t;return z})()`); ok('a message is smaller with it, and comes back', z.length < before && await b.run(`meshWords().open(${js(z)})`) === LESS, `${before} letters before, ${z.length} now, ${Math.round(await b.run('window.t'))} ms to pack`); console.log(`   ${LESS.length} letters: ${before} before, ${z.length} with the model, ${Math.round(await b.run('window.t'))} ms`);
      await b.reload(); await b.until(READY, 200000); ok('it is still here after a reload', await b.run(`meshWords().open(${js(z)})`) === LESS);
      await b.run(`meshWords().drop()`); ok('removed when asked', await b.until(`MESH.model==='none'`) && await b.run(`(async()=>{const d=await navigator.storage.getDirectory();for await(const n of d.keys())if(n.startsWith('mesh-model'))return false;return true})()`));
    }
    ok('no errors in the page', !b.errors.length, b.errors.join(' / ')); await b.close();
  }
} finally { web.close(); fs.rmSync(dir, { recursive: true, force: true }); }
done();
