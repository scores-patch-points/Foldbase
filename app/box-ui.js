/* Apps in containers, seen from any of a person's devices. Whichever of their own active devices can run one does (box-run.mjs there); here it opens in Foldbase's window the same way, wherever that device is. */
let BOX_ASKED = false, BOX = { on: false, apps: [], far: [] }, BOX_FAR = null, BOX_END = null, BOX_SIG = '', BOX_WHO = null;
const boxAsk = async (what, post, body) => { const r = await fetch('./box/' + what, { method: post ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'No answer (' + r.status + ').'); return j; };
/** one question to the device an app is on: this one ('') or another of mine */
const boxTell = (pub, ask, q = {}) => (pub ? BOX_FAR.ask(pub, { ask, ...q }) : boxAsk(ask + '?' + new URLSearchParams(Object.entries(q).map(([k, v]) => [k, v === true ? 1 : v === false ? 0 : v])), !['facts', 'list', 'job', 'files'].includes(ask)));
const boxCan = () => BOX.on || BOX.far.some((f) => f.can);
let BOX_LOOK = null, BOX_KEY = null;
/** this computer's apps keep their files sealed (box-files.mjs): the key is in my own log, and its helper is given it. `make`: one is made if there is none. Once given, the apps that were on go on */
const boxKey = (make) => (BOX_KEY ||= (async () => {
  if (FRAMED || UNSAVED || !homeHere()) return;   // not from a Foldbase that is not kept yet: it is dropped when the kept one is made, and the key with it
  const f = await boxAsk('facts').catch(() => null); if (!f || !f.locked || (!make && !f.has)) return; const { boxKeys } = await import('./box-key.mjs'), A = acctEngine(), keys = [];
  for (const E of new Set([A, ENGINE].filter(Boolean))) keys.push(...await boxKeys(E, { make: false })); if (!keys.length && make) keys.push(...await boxKeys(A || ENGINE)); if (keys.length) await boxAsk('key', true, { keys });
})().finally(() => { BOX_KEY = null; }));
/** what my devices can do, asked when Apps is opened. No Docker is woken by it. Each is taken in as it answers */
function boxLook() {
  return BOX_LOOK ||= (async () => {
    const draw = (was) => { if (JSON.stringify([BOX.on, BOX.apps, BOX.far.map((f) => [f.pub, f.can])]) !== was && ['apps', 'stores'].includes(U.sel) && !APP_ON) render(); }, as = () => JSON.stringify([BOX.on, BOX.apps, BOX.far.map((f) => [f.pub, f.can])]);
    const near = boxKey(true).catch((e) => console.warn('apps:', e && e.message || e)).then(() => boxAsk('facts')).then((f) => { const w = as(); BOX.near = { pub: '', ...f }; BOX.on = !!f.can; BOX.apps = f.apps; draw(w); }, () => { BOX.on = false; BOX.apps = []; BOX.near = null; });
    const far = BOX_FAR ? BOX_FAR.facts((f) => { const w = as(); BOX.far = BOX.far.filter((x) => x.pub !== f.pub).concat(f); draw(w); }).then((L) => { BOX.far = L; }) : Promise.resolve(); await Promise.all([near, far]);
  })().finally(() => { BOX_LOOK = null; });
}
/** from the account's own pass (index.html homeTick): who my devices are. This one answers the others while it has a helper and the page is its own; it asks them from anywhere */
async function boxLineTick({ acct, me, sign }) {
  if (FRAMED) return; if (!BOX_ASKED) { BOX_ASKED = true; boxKey(false).catch((e) => console.warn('apps:', e && e.message || e)); } const sig = acct && HOME_OWN.includes(me) && HOME_OWN.length > 1 ? acct + ' ' + me : ''; BOX_WHO = sig ? { acct, me } : null; if (sig === BOX_SIG) return; BOX_SIG = sig; if (BOX_END) { BOX_END.stop(); BOX_END = null; } if (BOX_FAR) { BOX_FAR.close(); BOX_FAR = null; BOX.far = []; } if (!sig) return;
  const [{ homeEnd }, { farBoxes }, { RELAYS }] = await Promise.all([import('./home-line.mjs'), import('./box-far.mjs'), import('./relays.mjs')]), relay = window.EODB_APPS_RELAY || (RELAYS.find((r) => r.only === 'first') || {}).at; if (!relay || BOX_SIG !== sig) return; const cfg = { relay, acct, me, sign, own: () => HOME_OWN }; BOX_FAR = farBoxes(cfg);
  if (!homeHere() || !await boxAsk('facts').then((f) => f.can, () => false) || BOX_SIG !== sig) return;
  await boxKey(true).catch((e) => console.warn('apps:', e && e.message || e)); if (BOX_SIG !== sig) return;
  BOX_END = homeEnd({ ...cfg, use: 'apps', waiting: 1, dial: (what, { data, end, dev }) => new Promise((ok) => {
    const ws = new WebSocket('ws://' + location.host + '/box/line'); ws.binaryType = 'arraybuffer'; let up = false; const mine = () => HOME_OWN.includes(dev);   // asked at every message: a device put out of the account is out at once
    ws.onopen = () => { up = true; ok({ send: (b) => { if (mine()) ws.send(b); else ws.close(); }, close: () => ws.close() }); }; ws.onmessage = (e) => { if (mine()) data(new Uint8Array(e.data)); else ws.close(); }; ws.onclose = () => { if (up) end(); else ok(null); }; }) });
}
const boxButton = (a) => '<button type="button" class="b p" data-id="' + esc(a.id) + '" data-store="' + esc(a.store) + '" data-name="' + esc(a.name) + '" onclick="boxRun(this.dataset.store,this.dataset.id,this.dataset.name)">Run</button>';
/** any app of the Apps page, by what it was kept as */
function appAgain(repo, name) { const [kind, store, id] = repo.split(':'); return kind === 'box' ? boxRun(store, id, name) : appRun(repo, name); }
/** the device an app lives on, as my devices' log has it: null when none is said. A key, never a name */
const boxLog = () => acctEngine() || (BOX_WHO ? ENGINE : null);   // where my devices read the same: my account's log, or else the Foldbase that is mine alone (own-home.mjs)
function boxHome(repo) { const E = boxLog(); if (!E) return null; let at = null; for (const e of E.view()) if (e.op === 'app=' && e.body && e.body.app === repo && e.body.k === 'at') at = typeof e.body.pub === 'string' ? e.body.pub : null; return at; }
const boxName = (pub) => { try { const E = acctEngine(), d = (E ? EODB_ACCOUNT.devices(E) : DA.linkedDevices(ENGINE)).find((x) => x.pub === pub); return (E ? d.name : deviceTitle(d)) || 'its device'; } catch (e) { return 'its device'; } };

async function boxRun(store, id, name) {
  if (APP_ON) return; closeM(); if (!await keepNow() || APP_ON) return; const box = document.createElement('div'), stopAll = new AbortController(), me = APP_ON = { box, stop: stopAll, end: null, write: () => {} }, repo = 'box:' + store + ':' + id, q = { store, id };
  box.id = 'appbox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', name); box.innerHTML = '<header><b>' + esc(name) + '</b><span class="note" role="status"></span><button class="b g" type="button" data-do="net" hidden></button><button class="b g" type="button" data-do="files" hidden>Files</button><button class="b g" type="button" data-do="stop" hidden>Stop</button><button class="b" type="button" data-do="close">Close</button></header><main><div class="boxwait" hidden><progress max="1"></progress></div></main>'; document.body.append(box);
  const $ = (s) => box.querySelector(s), say = (t) => { $('[role=status]').textContent = t; }, wait = $('.boxwait'), bar = $('progress'), net = $('[data-do=net]'), stop = $('[data-do=stop]'); $('[data-do=close]').onclick = appClose; wait.hidden = false; let pub = '', open = false;
  const netSay = () => { net.textContent = open ? 'Internet on' : 'Internet off'; net.setAttribute('aria-pressed', String(open)); };
  net.onclick = async () => { net.disabled = true; try { await boxTell(pub, 'internet', { id, on: !open }); open = !open; netSay(); } catch (e) { say(e.message); } net.disabled = false; };
  const files = $('[data-do=files]'); files.onclick = () => { const on = files.getAttribute('aria-pressed') !== 'true'; files.setAttribute('aria-pressed', String(on)); $('.boxfiles')?.remove(); const f = $('iframe'); if (f) f.hidden = on; if (on) boxFiles($('main'), pub, id, '', say); };
  stop.onclick = async () => { stop.disabled = true; say('Stopping\u2026'); try { await boxTell(pub, 'stop', { id }); } catch (e) { say(e.message); stop.disabled = false; return; } if (APP_ON === me) appClose(); boxLook(); };
  try {
    await boxKey(true).catch((e) => console.warn('apps:', e && e.message || e)); const F = await import('./box-far.mjs'); let home = boxHome(repo); if (home && BOX_WHO && home === BOX_WHO.me) home = ''; if (home && !HOME_OWN.includes(home)) home = null;
    const known = () => [BOX.near, ...BOX.far].filter(Boolean); let c = F.choose(known(), id, home); if (c.off || c.none || home === null) { say('Looking\u2026'); await boxLook(); c = F.choose(known(), id, home); } if (APP_ON !== me) return;
    if (c.off !== undefined) throw new Error('This app is on ' + (c.off ? boxName(c.off) : 'this computer') + ', which is not answering.'); if (c.none) throw new Error('None of your devices that are on can run this.');
    let j = null, first = ''; const cannot = new Set();
    for (;;) {   // a device that cannot start it is passed over for the next, until the app has run somewhere: from then on it is where its data is
      pub = c.pub; const had = known().find((d) => d.pub === pub).apps.find((a) => a.id === id); open = !!(had && had.internet); netSay(); let lost = 0;
      try { j = await boxTell(pub, 'run', q); while (!j.done) { if (APP_ON !== me) return; say(j.say + '\u2026'); if (j.part == null) bar.removeAttribute('value'); else bar.value = j.part; await new Promise((r) => setTimeout(r, 700)); try { j = await boxTell(pub, 'job', { id }); lost = 0; } catch (e) { if (++lost > 5) throw e; } } } catch (e) { j = { error: e.message }; }
      if (APP_ON !== me) return; if (!j.error) break; first ||= j.error; if (had || home !== null) throw new Error(j.error); cannot.add(pub); c = F.choose(known().filter((d) => !cannot.has(d.pub)), id, null); if (c.pub === undefined) throw new Error(first);
    }
    if (BOX_WHO && home === null) appWrite(repo, 'at', { pub: pub || BOX_WHO.me }, boxLog());
    const f = document.createElement('iframe'); f.title = name; f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals'); f.allow = 'clipboard-write; fullscreen';
    if (!pub) { f.src = j.url; f.onload = () => f.focus(); wait.remove(); $('main').append(f); } else await boxFar(F, f, { pub, id, name, path: j.path, main: $('main'), wait, signal: stopAll.signal, say }); if (APP_ON !== me) return;
    say(j.login ? 'Sign in: ' + [j.login.user, j.login.password].filter(Boolean).join(' / ') : ''); net.hidden = files.hidden = stop.hidden = false; appHave(repo, name); boxLook();
  } catch (e) { if (APP_ON === me) { if (wait.isConnected) wait.hidden = true; say(e instanceof TypeError ? 'No connection.' : e.message); } }
}
/** an app on another device, opened at its own address here: that page says it is ready, and is given a port it asks through */
function boxFar(F, f, { pub, id, name, path, main, wait, signal, say }) {
  const at = F.placeOf(id); return new Promise((ok, no) => {
    const t = setTimeout(() => done(no, new Error('This app could not be opened here.')), 30000), done = (g, x) => { clearTimeout(t); removeEventListener('message', heard); g(x); };   // typed gap: hand-set
    const heard = (e) => { if (e.source !== f.contentWindow || e.origin !== at || !e.data) return; if (e.data.foldbase === 'cannot') { console.warn('apps:', e.data.why); return done(no, new Error('This browser cannot open apps from your other devices.')); } if (e.data.foldbase !== 'ready') return;
      const ch = new MessageChannel(); BOX_FAR.serve(ch.port1, pub, id, { lost: () => say('Connecting\u2026') }); const serve = ch.port1.onmessage; ch.port1.onmessage = (m) => { if (m.data && m.data.shown) { if (wait.isConnected) wait.remove(); f.style.visibility = ''; f.focus(); return done(ok); } serve(m); }; signal.addEventListener('abort', () => ch.port1.close()); f.contentWindow.postMessage({ foldbase: 'door', name, path }, at, [ch.port2]); };
    signal.addEventListener('abort', () => done(ok)); addEventListener('message', heard); f.style.cssText = 'visibility:hidden;position:absolute'; f.src = at + '/__foldbase/'; main.append(f); f.addEventListener('load', () => { f.style.position = ''; });
  });
}
/** an app's own files, wherever they are: a folder is a list, and a file is made and brought only when it is pressed */
async function boxFiles(main, pub, id, path, say) {
  let box = main.querySelector('.boxfiles'); if (!box) { box = document.createElement('div'); box.className = 'boxfiles'; main.append(box); } let L; try { L = (await boxTell(pub, 'files', { id, path })).files; } catch (e) { box.textContent = e.message; return; }
  box.textContent = ''; const row = (icon, name, more, go) => { const b = document.createElement('button'); b.type = 'button'; b.innerHTML = ic(icon) + '<span></span><span class="note"></span>'; b.children[1].textContent = name; b.lastChild.textContent = more; b.onclick = go; box.append(b); };
  if (path) row('arrow-left', path.split('/').pop(), '', () => boxFiles(main, pub, id, path.split('/').slice(0, -1).join('/'), say));
  for (const f of L) { const p = (path ? path + '/' : '') + f.name; row(f.folder ? 'folder' : 'file', f.name, f.folder ? '' : fmtSize(f.size), () => (f.folder ? boxFiles(main, pub, id, p, say) : boxSave(pub, id, p, f.name, say))); }
  if (!L.length) { const e = document.createElement('div'); e.className = 'note'; e.textContent = 'Empty'; box.append(e); }
}
async function boxSave(pub, id, path, name, say) {
  const a = document.createElement('a'); a.download = name; let url = '';
  try { if (pub) { say('0%'); url = URL.createObjectURL(await BOX_FAR.file(pub, id, path, (n, of) => say(Math.floor(100 * n / (of || 1)) + '%'))); a.href = url; } else a.href = './box/file?' + new URLSearchParams({ id, path }); document.body.append(a); a.click(); say(''); } catch (e) { say(e.message); } a.remove(); if (url) setTimeout(() => URL.revokeObjectURL(url), 60000);
}
