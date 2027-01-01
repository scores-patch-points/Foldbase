/* App stores: the page over stores.mjs. A store is asked only when it is opened, by this device, and nothing it says is kept in the log. */
let STM = null, STR = null; const STO = { store: 'here', q: '', place: '', n: 24, list: null, err: '', turn: 0 };
Promise.all([import('./stores.mjs'), import('./box-plan.mjs')]).then(([m, b]) => { STM = m; STR = m.reader((u, o) => fetch(u, o), { plan: b.canPlan }); boxLook(); if (typeof U !== 'undefined' && (U.sel === 'stores' || U.sel === 'apps')) render(); }).catch((e) => console.warn('stores:', (e && e.message) || e));
/** the name an app goes by once it has been run */
const keptAs = (a) => (a.box ? 'box:' + a.store + ':' + a.id : a.repo || '');
const storeHere = () => STM.thisPlace(navigator);

/** where an app works, as chips: what is only said by its author has a question mark */
function storeRuns(a) {
  if (!a.runs.length) return '<span class="chip c-n">Not known</span>';
  if (a.box && boxCan()) return '<span class="chip c-ok">Runs here</span>';
  return a.runs.map((r) => '<span class="chip ' + (r.sure ? (r.place === 'server' || r.place === 'desktop' ? 'c-w' : r.place === 'none' ? 'c-n' : 'c-ok') : 'c-n') + '" title="' + esc(r.why) + '">' + STM.placeName(r.place) + (r.sure ? '' : '?') + '</span>').join('');
}
const storeIcon = (a) => '<i class="sticon" aria-hidden="true">' + (a.icon ? '<img src="' + esc(a.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : ic('squares-four')) + '</i>';
function storeRows() {
  if (STO.err) return '<p class="note" role="alert">' + esc(STO.err) + '</p><button type="button" class="b" onclick="storeLoad()">Try again</button>';
  if (!STO.list) return '<p class="note" role="status">Loading…</p>';
  if (!STO.list.length) return '<p class="note">Nothing found.</p>';
  return STO.list.map((a, i) => '<button type="button" class="strow" onclick="storeApp(' + i + ')">' + storeIcon(a) + '<span class="stmain"><b>' + esc(a.name) + '</b><small>' + esc(a.line) + '</small><span class="stchips">' + storeRuns(a) + '</span></span></button>').join('')
    + (STO.more ? '<button type="button" class="b wide" onclick="STO.n+=24;storeLoad()">More</button>' : '');
}
function storeDraw() { const e = document.getElementById('storelist'); if (e) e.innerHTML = storeRows(); }
async function storeLoad() {
  if (!STM) return; const turn = ++STO.turn, s = STM.storeOf(STO.store), q = STO.q.trim().toLowerCase(); STO.err = ''; storeDraw();
  try {
    let list, more = false;
    if (s.kind === 'tools') list = STM.LISTS[s.id].filter((t) => (t.name + ' ' + t.line).toLowerCase().includes(q));
    else if (s.kind === 'search') { list = await STR.search(s.id, q, STO.place || storeHere()); more = list.length > STO.n; list = list.slice(0, STO.n); }
    else { const ids = (await STR.ids(s.id)).filter((id) => id.toLowerCase().includes(q)); more = ids.length > STO.n; list = (await Promise.all(ids.slice(0, STO.n).map((id) => STR.app(s.id, id)))).filter((a) => a && !a.gone); }
    if (turn !== STO.turn) return; STO.list = list; STO.more = more;
  } catch (e) { if (turn !== STO.turn) return; STO.list = null; STO.err = e instanceof TypeError ? 'No connection.' : e.message; }
  storeDraw();
}
function storePick(id) { STO.store = id; STO.n = 24; STO.list = null; STO.err = ''; render(); }
let STO_T = 0; function storeFind(v) { STO.q = v; STO.n = 24; clearTimeout(STO_T); STO_T = setTimeout(() => { STO.list = null; storeLoad(); }, 400); }
function vStores() {
  if (!STM) return '<h1>App stores</h1><p class="note" role="status">Loading…</p>';
  const s = STM.storeOf(STO.store); if (!STO.list && !STO.err) queueMicrotask(storeLoad);
  return '<h1>App stores</h1><div class="sttabs" role="tablist">' + STM.STORES.map((x) => '<button type="button" role="tab" aria-selected="' + (x.id === s.id) + '" onclick="storePick(\'' + x.id + '\')">' + x.name + '</button>').join('') + '</div>'
    + '<div class="stbar"><input class="txt" type="search" aria-label="Search ' + esc(s.name) + '" placeholder="Search" value="' + esc(STO.q) + '" oninput="storeFind(this.value)">'
    + (s.places ? '<select class="txt" aria-label="Works on" onchange="STO.place=this.value;STO.n=24;STO.list=null;storeDraw();storeLoad()">' + STM.PLACES.filter((p) => !['server', 'desktop', 'none'].includes(p.id)).map((p) => '<option value="' + p.id + '"' + (p.id === (STO.place || storeHere() || 'android') ? ' selected' : '') + '>' + p.name + '</option>').join('') + '</select>' : '')
    + '</div><div id="storelist" class="stlist">' + storeRows() + '</div>';
}
/** a page of an app opens in Foldbase's own Browser; where there is none here, a tab of the browser this page is in */
function storeLink(u) { if (typeof needsExtension === 'function' && needsExtension()) return true; closeM(); webGo(u); return false; }
/** one app: what is known of where it works and why, and the ways to it */
async function storeApp(i) {
  const first = STO.list[i]; if (!first) return; let shown = null, ready = null;
  const draw = (a, wait, err) => {
    const link = (u, t, main) => u ? '<a class="b' + (main ? ' p' : '') + '" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer" onclick="return storeLink(this.href)">' + t + '</a>' : '', here = STM.worksHere(a.runs, storeHere());
    const files = (a.files || []).filter((f) => f.url && STM.runsByFiles([f.name]).length), mine = files.filter((f) => STM.runsByFiles([f.name])[0].place === storeHere()), inBrowser = a.runs.some((r) => r.place === 'browser');
    const body = '<div id="storeapp"><p>' + esc(a.line) + '</p><ul class="stwhy">' + (a.runs.length ? a.runs.map((r) => '<li><b>' + STM.placeName(r.place) + (r.sure ? '' : '?') + '</b><small>' + esc(r.why) + '</small></li>').join('') : '<li><b>Not known</b></li>') + '</ul>'
      + (wait ? '<p class="note" role="status">Checking…</p>' : err ? '<p class="note" role="alert">' + esc(err) + '</p>' : here === 'no' ? '<p class="note">Not for this device.</p>' : here === 'server' ? '<p class="note">Foldbase cannot run it yet.</p>' : '')
      + mine.slice(0, 6).map((f) => '<a class="stfile" href="' + esc(f.url) + '" target="_blank" rel="noopener noreferrer">' + ic('download-simple') + '<span>' + esc(f.name) + '</span></a>').join('')
      + '<div class="stgo">' + (ready ? runButton(ready, a.name) : a.box && boxCan() ? boxButton(a) : '') + (inBrowser ? link(a.site, 'Open', true) : '') + link(a.page, 'Open in store', !inBrowser) + link(a.source, 'Source') + (appsRun().some((x) => x.repo === keptAs(a)) ? '<button type="button" class="b" data-repo="' + esc(keptAs(a)) + '" onclick="appHave(this.dataset.repo,\'\',false);closeM();render()">Remove from Apps</button>' : '') + (inBrowser ? '' : link(a.site, 'Website')) + '</div>' + (a.licence ? '<p class="note">Licence: ' + esc(a.licence) + '</p>' : '') + '</div>';
    if (!shown) bottomSheet(a.name, body); else { const e = document.getElementById('storeapp'); if (!e || shown !== e.dataset.turn) return; e.outerHTML = body; }
    const e = document.getElementById('storeapp'); shown = first.id + '/' + STO.turn; if (e) e.dataset.turn = shown;
  };
  draw(first, !!first.repo); if (!first.repo) return; appFind(first.repo).then((p) => { const e = document.getElementById('storeapp'); if (!p || !e || e.dataset.turn !== shown) return; ready = p; e.querySelector('.stgo').insertAdjacentHTML('afterbegin', runButton(p, first.name)); }).catch(() => {});
  try { const a = await STR.look(first); if (STO.list && STO.list[i] === first) { STO.list[i] = a; storeDraw(); } draw(a); } catch (e) { draw(first, false, e instanceof TypeError ? 'No connection.' : e.message); }
}
