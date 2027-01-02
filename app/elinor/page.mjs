// page.mjs: Elinor by herself, at one address. Her own chat (chat/page.html, chat/chat.mjs) and nothing beside it, run on this device by ../native: this page fetches her files, starts her, and shows the chat's own page with its
// calls answered from here. There is no second chat: what is changed in chat/ is what is shown here.
//   sizes   as published (elinor-files/sizes.json); the one picked is kept. A newer one is looked for at each start, and only what changed is fetched: a little at once, before the start; much only when asked for, so nobody is kept out of a
//           chat that is on the device by a long download. What happens is always said (first.js says it until this is loaded)
import { openNativeDoor, ELSEWHERE } from '../native/client.mjs'; import { install, missing, offer, sizes, NoRoom } from '../native/install.mjs'; import { installed } from '../native/store.mjs';
const $ = (i) => document.getElementById(i), FROM = new URL(globalThis.ELINOR_PLACE || '../elinor-files/', location.href), MB = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const now = (t) => { $('now').textContent = t; }, show = (...on) => { for (const i of ['sizes', 'go', 'bar']) $(i).hidden = !on.includes(i); };
// Foldbase's own moving mark (../load-mark.js): the whole proof while her files come or she starts, the short one in the chat while she thinks. For whoever asked for less motion it stands still
const moving = (on) => { if (on === !$('mark').hidden) return; $('mark').hidden = !on; $('mark').innerHTML = on ? loading('', true) : ''; };
let door = null; globalThis.elinorLoaded?.();   // from here on this script says what happens (first.js)

/** the chat's own page, with its calls going to her door and its own script set in it */
async function chat() {
  const text = async (p) => (await door.fetch(p)).text(), css = (f) => fetch(new URL(f, import.meta.url)).then((r) => r.text()), [page, guide, own, all] = await Promise.all([text('/'), text('/guide.js'), css('look.css'), css('../styles/37-browse.css')]), look = own + all.split('\n').filter((l) => /^[.:].*\.lmk.*\}$/.test(l)).join('\n');
  const calls = `<script>{const P=parent.elinorDoor,far=window.fetch.bind(window);window.fetch=(u,o)=>typeof u==="string"&&u.startsWith("/")?P.fetch(u,o):far(u,o);navigator.sendBeacon=(u,b)=>{P.fetch(u,{method:"POST",body:b});return true};addEventListener("DOMContentLoaded",()=>{const L=document.getElementById("log"),b=document.body;b.classList.add("first");new MutationObserver(()=>b.classList.toggle("first",!L.querySelector(".me"))).observe(L,{childList:true,subtree:true});const m=parent.loadMark();new MutationObserver(()=>{for(const s of L.querySelectorAll(".think>summary")){const on=s.textContent.startsWith("Thinking"),i=s.parentElement.previousElementSibling,has=i?.classList.contains("mk-now");if(on&&!has){const k=document.createElement("span");k.className="mk-now";k.setAttribute("aria-hidden","true");k.innerHTML=m;s.parentElement.before(k)}else if(!on&&has)i.remove()}for(const k of L.querySelectorAll(".mk-now"))if(!k.nextElementSibling?.matches(".think"))k.remove()}).observe(L,{childList:true,subtree:true})})}</scr` + 'ipt>';
  $('chat').srcdoc = page.replace('<title>', () => calls + '<title>').replace('</style>', () => `\n${look}</style>`).replace('<script src="/guide.js"></script>', () => `<script>${guide.replaceAll('</script', '<\\/script')}</scr` + 'ipt>');
  moving(false); $('start').hidden = true; $('chat').hidden = false; $('new').hidden = false;
}
async function start() {
  show(); moving(true); now('Starting…');
  try { door = await openNativeDoor({ onDead: (why) => { console.error(why); door = null; $('chat').hidden = true; $('start').hidden = false; $('new').hidden = true; again(`Elinor stopped: ${String(why).split('\n')[0].slice(0, 160)}`); } }); }
  catch (e) { console.error(e); return again(String(e.message).includes(ELSEWHERE) ? ELSEWHERE : `Elinor did not start: ${String(e.message ?? e).split('\n')[0].slice(0, 160)}`); }
  globalThis.elinorDoor = door; await chat(); now(''); return true;
}
function again(why) { moving(false); now(why); $('go').textContent = 'Start again'; $('go').onclick = start; show('go'); }

/** what is told of a download while it goes: how much is here, how fast it comes, how long it will be, and when nothing comes */
function pace(packed) {
  let f = null, came = 0, last = Date.now(); const seen = [], left = (s) => (s < 50 ? 'less than a minute' : s < 90 ? 'about a minute' : s < 5400 ? `about ${Math.round(s / 60)} minutes` : `about ${Math.round(s / 3600)} hours`);
  return { at(now_, got) { if (got !== came) last = Date.now(); f = now_; came = got; },
    said() { if (f === null) return ''; const t = Date.now(); seen.push([t, came]); while (seen.length > 15) seen.shift(); const quiet = Math.round((t - last) / 1000), rate = (came - seen[0][1]) / Math.max(1, (t - seen[0][0]) / 1000), here = `Downloading: ${MB(f * packed).replace(/ MB$/, packed < 1e9 ? '' : ' MB')} of ${MB(packed)}`;
      if (f >= 1) return 'All of it is here. Putting it in place…'; if (quiet >= 8) return `${here}. Nothing has come for ${quiet} seconds; still trying.`;
      return `${here}${rate > 0 && seen.length > 3 ? `, ${rate >= 1e6 ? `${(rate / 1e6).toFixed(1)} MB` : `${Math.round(rate / 1e3)} kB`} a second, ${left((1 - f) * packed / rate)} left` : ''}. Once only; you can close this page and go on later.`; } };
}
async function get(size) {
  show('bar'); moving(true); $('bar').value = 0; now('Looking at what is already here…'); $('now').setAttribute('aria-live', 'off'); $('newer').hidden = true; let tick = 0;
  try {
    const m = await offer(FROM, size); if (!m) throw new Error('there is no download here yet'); 
    const P = pace(m.packed); tick = setInterval(() => P.said() && now(P.said()), 1000);
    await install(FROM, (f, came) => { $('bar').value = f; P.at(f, came); }, m); clearInterval(tick);
  } catch (e) {
    clearInterval(tick); console.error(e); moving(false); now(e instanceof NoRoom ? `This device needs ${MB(e.bytes)} free for that.` : `The download stopped: ${String(e.message ?? e).split('\n')[0].slice(0, 140)}`); $('go').textContent = 'Go on'; const on = () => { removeEventListener('online', on); get(size); }; $('go').onclick = on; if (!(e instanceof NoRoom)) addEventListener('online', on); return show('sizes', 'go');
  }
  return start();
}
/** a newer one of the size that is here: { size, packed: about how much of it is to come }, or null; a network that says nothing is not waited for */
const LITTLE = 30e6, ASKED = 'elinor-newer';   // typed gap: how much is fetched without being asked for, before a start
async function newer(have) { const late = new Promise((ok) => setTimeout(() => ok(null), 4000)), look = async () => { const s = await sizes(FROM), size = have.size ?? s?.usual, z = s?.sizes[size]; return z && z.version !== have.version ? { size, packed: await missing(FROM, size) } : null; }; return Promise.race([look().catch(() => null), late]); }

$('new').onclick = () => chat();
if (!navigator.storage?.getDirectory || !navigator.serviceWorker || !globalThis.DecompressionStream) now('This browser cannot run Elinor. A current Chrome, Edge, Firefox or Safari can.');
else {
  const have = await installed(); let S;
  if (have) {
    now('Looking for a newer version…'); const n = navigator.onLine ? await newer(have) : null; let yes = null; try { yes = sessionStorage.getItem(ASKED); sessionStorage.removeItem(ASKED); } catch { /* kept nowhere */ }
    if (n && (yes || n.packed <= LITTLE)) await get(n.size);
    else { await start(); if (n && door) { $('newer').textContent = `Update, ${MB(n.packed)}`; $('newer').hidden = false; $('newer').onclick = () => { try { sessionStorage.setItem(ASKED, '1'); } catch { /* kept nowhere */ } location.reload(); }; } }
  } else if (now('Looking for the download…'), !(S = await sizes(FROM))) { now(navigator.onLine === false ? 'There is no network, and Elinor is not on this device yet.' : 'The download could not be reached.'); $('go').textContent = 'Try again'; $('go').onclick = () => location.reload(); show('go'); }
  else {
    now('');
    let pick = S.usual; try { pick = localStorage.getItem('elinor-size') ?? pick; } catch { /* kept nowhere */ } if (!S.sizes[pick]) pick = S.usual;
    const draw = () => { $('sizes').replaceChildren(...Object.entries(S.sizes).map(([k, z]) => { const b = document.createElement('button'), t = document.createElement('b'), d = document.createElement('span'); b.type = 'button'; t.textContent = `${z.name}, ${MB(z.packed)}`; d.textContent = z.says; b.append(t, d); b.setAttribute('aria-pressed', String(k === pick)); b.onclick = () => { pick = k; try { localStorage.setItem('elinor-size', k); } catch { /* kept nowhere */ } draw(); }; return b; })); };
    draw(); $('go').textContent = 'Download and start'; $('go').onclick = () => get(pick); show('sizes', 'go');
  }
}
