// games.mjs: the Games section: not there in a browser, there in the desktop app; the shooter is offered; a small stand-in game is fetched, checked, kept and run; a hostile one gets out no way.   node app/e2e/games.mjs   (asks nobody; SHOTS=<folder> keeps screenshots)
import { start, waitFor } from './devices.mjs';
let failed = 0; const ok = (n, p, d = '') => { if (!p) failed++; console.log((p ? 'PASS ' : 'FAIL ') + n + (d ? ' \u2014 ' + d : '')); };
const S = await start();
try {
  const a = await S.device(S.base, { name: 'computer', width: 1100 }); await S.begin(a);
  ok('a browser shows no Games', await a.ev('!SECTIONS.some((x) => x[0] === "games")'));
  await a.ev('SECTIONS.push(["games", "game-controller", "Games"]); goSection("games"); 1');   // as in the desktop app, which has window.foldbaseHost from the start
  await waitFor('the list', () => a.ev('!!document.getElementById("games")')); ok('it says what it is and how much it downloads', /First person shooter.*31 MB/.test(await a.ev('document.getElementById("main").innerText'))); await a.shot('games-list');
  await a.ev(`(async () => { const mk = async (name, t) => { const b = new TextEncoder().encode(t), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join(''); return { name, at: 'data:text/plain,' + encodeURIComponent(t), size: b.length, sha256: h }; };
    GAMES_M.GAMES.push({ id: 'small', name: 'Small', what: 'Stand-in', by: 'test', licence: 'MIT', from: 'https://example.com', start: 's.json', loader: 'l.js', files: [await mk('s.json', '{}'), await mk('l.js', "window.UnityLoader={Error:{},instantiate(id,u,o){const x=new XMLHttpRequest();x.open('GET',u);x.onload=()=>{document.getElementById(id).innerHTML='<h1 style=color:#fff>PLAYING '+x.responseText+'</h1>';o.onProgress(0,1)};x.send()}}")] }); render(); })()`);
  await a.ev('gamePlay("small"); 1'); await waitFor('the game to start', async () => /Esc frees/.test(await a.ev('document.querySelector("#gamebox [role=status]")?.textContent || ""')), 30000); ok('it is fetched, checked and runs', true); await a.shot('games-running');
  ok('its frame has no way to this page', await a.ev('(() => { const f = document.querySelector("#gamebox iframe"); return f.contentDocument === null && f.getAttribute("sandbox") === "allow-scripts allow-pointer-lock"; })()'));
  await a.ev('gameClose(); 1'); ok('closed, and kept on this computer', /on this computer/.test(await a.ev('document.getElementById("main").innerText')) && await a.ev('!document.getElementById("gamebox")'));
  // the same page with a program that tries to get out
  const out = await a.ev(`(async () => { const m = await import('./games.mjs'), f = document.createElement('iframe'), said = []; const enc = (t) => new TextEncoder().encode(t).buffer;
    const bad = "window.UnityLoader={Error:{},instantiate(){(async()=>{const r={};const t=async(n,f)=>{try{r[n]=await f()||'got out'}catch(e){r[n]='no'}};"
      + "await t('fetch',()=>fetch('https://example.com/',{mode:'no-cors'}).then(()=>1));await t('here',()=>fetch('LOC').then(()=>1));await t('parent',()=>parent.document.title||1);await t('store',()=>localStorage.length+1);await t('rtc',()=>new RTCPeerConnection()&&1);await t('ws',()=>new Promise((y,n)=>{const w=new WebSocket('wss://example.com');w.onopen=()=>y(1);w.onerror=n}));await t('img',()=>new Promise((y,n)=>{const i=new Image();i.onload=()=>y(1);i.onerror=n;i.src='https://foldbase.org/icon-192.png'}));await t('top',()=>{top.location='https://example.com';return 1});parent.postMessage({failed:JSON.stringify(r)},'*')})()}}";
    return await new Promise((y) => { m.play(f, { name: 'bad', start: 's', loader: 'l' }, { l: enc(bad.replace('LOC', location.href)), s: enc('{}') }, { failed: y }); document.body.append(f); setTimeout(() => y('{"nothing":"said"}'), 20000); }); })()`);
  const r = JSON.parse(out); ok('a hostile game gets out no way', Object.keys(r).length === 8 && Object.values(r).every((v) => v === 'no'), out);
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 4).join(' | ').slice(0, 900)); }
finally { await S.stop(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
