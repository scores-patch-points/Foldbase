// page.mjs: Elinor by herself, at one address. Her own chat (chat/page.html, chat/chat.mjs) and nothing beside it, run on this device by ../native: this page fetches her files, starts her, and shows the chat's own page with its
// calls answered from here. There is no second chat: what is changed in chat/ is what is shown here.
//   sizes   as published (elinor-files/sizes.json); the one picked is kept. A newer one is looked for at each start, and only what changed is fetched, after the chat is open; it is used from the next start on
import { openNativeDoor, ELSEWHERE } from '../native/client.mjs'; import { install, offer, sizes, NoRoom } from '../native/install.mjs'; import { installed } from '../native/store.mjs';
const $ = (i) => document.getElementById(i), FROM = new URL(globalThis.ELINOR_PLACE || '../elinor-files/', location.href), MB = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const now = (t) => { $('now').textContent = t; }, show = (...on) => { for (const i of ['sizes', 'go', 'bar']) $(i).hidden = !on.includes(i); };
// Foldbase's own moving mark (../load-mark.js): the whole proof while her files come or she starts, the short one in the chat while she thinks. For whoever asked for less motion it stands still
const moving = (on) => { if (on === !$('mark').hidden) return; $('mark').hidden = !on; $('mark').innerHTML = on ? loading('', true) : ''; };
let door = null;
// THE WORKERS SHARE MEMORY where the page is served with two headers, and a plain web host sends none: this page's own service worker (sw.js) sets them, from the second time the page is read. So on a first visit it is read twice, before
// anything is shown to do. Where that does not take (a hard reload, a browser without it) she runs all the same, slower
const ISO = 'elinor-shared', once = { get: () => { try { return sessionStorage.getItem(ISO); } catch { return 'no'; } }, set: (v) => { try { v ? sessionStorage.setItem(ISO, v) : sessionStorage.removeItem(ISO); } catch { /* kept nowhere */ } } };
if (globalThis.crossOriginIsolated) once.set(null);
else if (navigator.serviceWorker && !once.get()) { once.set('tried'); try { const reg = await navigator.serviceWorker.register(new URL('sw.js', import.meta.url), { scope: new URL('./', import.meta.url).href }), sw = reg.installing || reg.waiting || reg.active; if (sw.state !== 'activated') await Promise.race([new Promise((ok) => sw.addEventListener('statechange', () => sw.state === 'activated' && ok())), new Promise((ok) => setTimeout(ok, 5000))]); location.reload(); await new Promise(() => {}); } catch (e) { console.error(e); } }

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

async function get(size) {
  show('bar'); moving(true); $('bar').value = 0;
  try {
    const m = await offer(FROM, size); if (!m) throw new Error('there is no download here yet'); let was = -1;
    await install(FROM, (f) => { $('bar').value = f; const p = Math.floor(f * 100); if (p !== was) { was = p; now(`Downloading ${MB(m.packed)}: ${p}%. Once only; you can close this page and go on later.`); } }, m);
  } catch (e) {
    console.error(e); moving(false); now(e instanceof NoRoom ? `This device needs ${MB(e.bytes)} free for that.` : `The download stopped: ${String(e.message ?? e).split('\n')[0].slice(0, 140)}`); $('go').textContent = 'Go on'; $('go').onclick = () => get(size); return show('sizes', 'go');
  }
  return start();
}
/** a newer one of the same size: fetched once she is open, in place only when the page is next opened */
async function newer(have) { /* TYPED GAP: her files are in use while she runs, so the change is fetched at the next start, before she is started, and that start waits for it */ const s = await sizes(FROM).catch(() => null), z = s?.sizes[have.size ?? s?.usual]; return z && z.version !== have.version ? { size: have.size ?? s.usual, z } : null; }

// how she works, and the very versions this copy is made of: from the list that came with the files, so it never says another
const REPOS = { Ground: [['khora', 'Khōra', 'senses'], ['janus', 'Jānus', 'reasons'], ['penelope', 'Pēnelopē', 'decides']], Figure: [['Zenodotus', 'Zēnodotos', 'holds the sources'], ['Panini', 'Pāṇini', 'reads who does what'], ['pharos', 'Pharos', 'records each step']], Pattern: [['heimdall', 'Heimdallr', 'delivers'], ['Foldbase', 'Foldbase', 'is where you meet'], ['tekne', 'Tekhnē', 'holds the skills', true]] };   // each name as its own language has it: χώρα, Jānus, Πηνελόπη, Ζηνόδοτος, पाणिनि, Φάρος, Heimdallr, τέχνη. Across: tells apart, relates, brings forth. The last one's repo is not public, so it is named and not linked
let deck = null;
$('about').onclick = async () => {
  if (!deck) { const more = document.createElement('div'); more.className = 'more'; more.append($('more').content.cloneNode(true)); deck = (await import('./how.mjs')).slides($('how'), more);
    const list = (parts) => { more.querySelector('#repos').replaceChildren(...Object.entries(REPOS).flatMap(([row, R]) => { const h = document.createElement('li'); h.className = 'row'; h.textContent = row; return [h, ...R.map(([r, name, does, shut]) => { const li = document.createElement('li'), a = document.createElement(shut ? 'b' : 'a'), at = /^[0-9a-f]{40}$/.test(parts[r] ?? '') ? parts[r] : null; if (!shut) a.href = `https://github.com/scores-patch-points/${r}` + (at ? `/tree/${at}` : ''); a.textContent = name; li.append(a, does); return li; })]; })); for (const a of more.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } };
    list({}); sizes(FROM).then((s) => list(s?.parts ?? {})).catch(() => {}); }
  deck.open();
};
$('new').onclick = () => chat();
if (!navigator.storage?.getDirectory || !navigator.serviceWorker || !globalThis.DecompressionStream) now('This browser cannot run Elinor. A current Chrome, Edge, Firefox or Safari can.');
else {
  const have = await installed(), S = await sizes(FROM);
  $('which').textContent = '';
  if (have) { const n = navigator.onLine ? await newer(have) : null; await (n ? get(n.size) : start()); }
  else if (!S) now('The download is not there yet.');
  else {
    let pick = S.usual; try { pick = localStorage.getItem('elinor-size') ?? pick; } catch { /* kept nowhere */ } if (!S.sizes[pick]) pick = S.usual;
    const draw = () => { $('sizes').replaceChildren(...Object.entries(S.sizes).map(([k, z]) => { const b = document.createElement('button'), t = document.createElement('b'), d = document.createElement('span'); b.type = 'button'; t.textContent = `${z.name}, ${MB(z.packed)}`; d.textContent = z.says; b.append(t, d); b.setAttribute('aria-pressed', String(k === pick)); b.onclick = () => { pick = k; try { localStorage.setItem('elinor-size', k); } catch { /* kept nowhere */ } draw(); }; return b; })); };
    draw(); $('go').textContent = 'Download and start'; $('go').onclick = () => get(pick); show('sizes', 'go');
  }
}
