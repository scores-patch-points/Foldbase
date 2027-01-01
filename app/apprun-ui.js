/* An app from a store, run here (apprun.mjs). What passes in and out of it is written in the person's own account log (flow-watch.js), what it saves in this space's; each entry is an update of the one before it. Heimdall shows it. */
let APR = null, APP_ON = null; const APP_FOUND = new Map(); const APP_SETTLE = 1500;   // typed gap: set by hand, as presence's is
import('./apprun.mjs').then((m) => { APR = m; }).catch((e) => console.warn('apprun:', (e && e.message) || e));
function appFind(repo) { if (!APR) return Promise.resolve(null); if (!APP_FOUND.has(repo)) { const p = APR.kept(repo).then((k) => k || APR.published(repo)); APP_FOUND.set(repo, p); p.catch(() => APP_FOUND.delete(repo)); } return APP_FOUND.get(repo); }
const runButton = (p, name) => (p.size > APR.MOST_BYTES || p.files.length > APR.MOST_FILES ? '' : '<button type="button" class="b p" data-repo="' + esc(p.repo) + '" data-name="' + esc(name) + '" onclick="appRun(this.dataset.repo,this.dataset.name)">Run</button>');

/** the last things each app sent or tried to send, word for word: in this page's memory only, never written down, gone when it is closed */
const APP_SEEN = [];
const appSeenHtml = (app, host) => { const L = APP_SEEN.filter((x) => x.app === app && x.host === host).slice(-3); return L.length ? '<details class="hmseen"><summary>Exactly what</summary>' + L.map((x) => '<pre>' + esc(x.url + (x.text ? '\n\n' + x.text : '')) + '</pre>').join('') + '</details>' : ''; };
/** the newest entry of this device for one app and one thing (by who signed it: a device that had just begun is called otherwise afterwards, and `by` in the entry keeps the old name): written here a moment ago, or in the log */
const appLasts = (E) => (E.__appLast ||= new Map());   // on the engine: several windows of one person write to one account, and it is one line
function appLast(app, k, E = ENGINE) {
  const at = app + ' ' + k, had = appLasts(E).get(at); if (had) return had; let e = null; const me = E.nodeId;
  for (const x of E.view()) if (x.op === 'app=' && x.body && x.body.app === app && x.body.k === k && String(x.writer).split('.').includes(me.slice(2))) e = x; return e;
}
function appWrite(app, k, body, E = ENGINE) {
  if (E.mirror) return false; const was = appLast(app, k, E); try { const e = E.append('app=', { by: E.nodeId, app, k, ...body }, was ? [was.id] : undefined); appLasts(E).set(app + ' ' + k, e); return true; } catch (e) { return false; }   // a link that may not write
}
/** what an app saved here: one line of entries for each thing, so a save writes only what changed */
function appKeeps(app, E = ENGINE) {
  const out = {}, me = E.nodeId; for (const x of E.view()) if (x.op === 'app=' && x.body && x.body.app === app && x.body.k.startsWith('keep:') && String(x.writer).split('.').includes(me.slice(2))) { const k = x.body.k.slice(5); if (x.body.v == null) delete out[k]; else out[k] = x.body.v; } return out;
}
const appHosts = (app) => { const e = appLast(app, 'allow'); return e && Array.isArray(e.body.hosts) ? e.body.hosts : []; };
const appMay = (app, host) => appHosts(app).includes(host);
function appAllow(app, host, yes = true) { const L = appHosts(app).filter((h) => h !== host); if (yes) L.push(host); if (!appWrite(app, 'allow', { hosts: L })) alert('This Foldbase cannot be changed from here.'); render(); }

/** the apps this person has run, newest last, on every device of theirs: in their own account's log, or, with none, this device's own */
function appsRun() {
  const A = typeof acctEngine === 'function' ? acctEngine() : null, E = A || ENGINE, m = new Map(); if (!E) return []; const me = E.nodeId.slice(2);
  for (const x of E.view()) if (x.op === 'app=' && x.body && x.body.k === 'have' && (A || String(x.writer).split('.').includes(me))) { if (x.body.on) m.set(x.body.app, { repo: x.body.app, name: String(x.body.name || x.body.app) }); else m.delete(x.body.app); }
  return [...m.values()];
}
function appHave(repo, name, on = true) { const E = (typeof acctEngine === 'function' && acctEngine()) || ENGINE; if (appsRun().some((a) => a.repo === repo) !== on) appWrite(repo, 'have', { name, on }, E); }

function appClose() { const a = APP_ON; if (!a) return; APP_ON = null; a.stop.abort(); if (a.end) a.end(); a.write(true); a.box.remove(); render(); }
async function appRun(repo, name) {
  if (APP_ON) return; closeM(); if (!await keepNow() || APP_ON) return;   // a space not kept yet is kept first: what the app saves would go to the one that is about to be put away
  const box = document.createElement('div'), stop = new AbortController(), engine = ENGINE; const kept = appKeeps(repo); let rows = [], timer = 0, data = null;
  const write = (now) => { clearTimeout(timer); timer = 0; if (ENGINE !== engine) return; if (rows.length) { flowKeep(repo, name, rows); rows = []; } if (data) { for (const [k, v] of Made.changedKeeps(kept, data)) if (appWrite(repo, 'keep:' + k, { v })) { if (v == null) delete kept[k]; else kept[k] = v; } data = null; } if (!now && U.sel === 'heimdall') render(); };
  const soon = () => { if (!timer) timer = setTimeout(write, APP_SETTLE); }, me = APP_ON = { box, stop, end: null, write };
  box.id = 'appbox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', name); box.innerHTML = '<header><b>' + esc(name) + '</b><span class="note" role="status"></span><button class="b g" type="button" data-do="seen" hidden></button><button class="b" type="button" data-do="close">Close</button></header><main></main>'; document.body.append(box);
  const say = (t) => { box.querySelector('[role=status]').textContent = t; }, seen = box.querySelector('[data-do=seen]'); let no = 0; box.querySelector('[data-do=close]').onclick = appClose; seen.onclick = () => { appClose(); HEIM.f = 'Apps'; HEIM.pick = null; goSection('heimdall'); };
  try {
    const app = await appFind(repo); if (!app) throw new Error('This app has no finished files to run.'); const all = []; 
    const files = await APR.load(app, { signal: stop.signal, progress: (p) => say('Opening ' + Math.round(p * 100) + '%'), get: async (...a) => { const r = await FLOW.raw(...a); APR.addUp(all, { host: new URL(a[0]).host, dir: 'In', what: 'the app itself', ok: true, bytes: Number(r.headers.get('content-length')) || 0 }); return r; } }); if (APP_ON !== me) return;
    for (const f of all) APR.addUp(rows, f); if (all.length) soon(); say('Starting\u2026'); const f = document.createElement('iframe'); f.title = name;
    me.end = APR.run(f, files, { get: FLOW.raw, seen: (x) => { APP_SEEN.push({ app: repo, ...x }); if (APP_SEEN.length > 100) APP_SEEN.shift(); }, data: { ...kept }, allowed: (h) => appMay(repo, h), flow: (x) => { APR.addUp(rows, x); if (!x.ok) { seen.hidden = false; seen.textContent = ++no + ' stopped'; } soon(); }, keep: (d) => { data = d; soon(); }, shown: () => { say(''); f.focus(); appHave(repo, name); },
      save: (n, b) => { const u = URL.createObjectURL(new Blob([b])), a = document.createElement('a'); a.href = u; a.download = n; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); } });
    box.querySelector('main').append(f);
  } catch (e) { if (APP_ON === me) say(e instanceof TypeError ? 'No connection.' : (e && e.message) || 'It could not be opened.'); }
}
