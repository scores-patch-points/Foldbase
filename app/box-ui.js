/* Apps in containers, seen from the page: the computer's own helper (box.mjs) sets them up and runs them; here is the button, how far it is, and the app itself in Foldbase's window. */
let BOX = { on: false, apps: [] };
const boxAsk = async (what, post) => { const r = await fetch('./box/' + what, { method: post ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store' }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'No answer (' + r.status + ').'); return j; };
/** is there a helper here that can: asked when Apps is opened, and no Docker is woken by it */
async function boxLook() { const was = JSON.stringify(BOX); try { BOX = { on: true, apps: (await boxAsk('list')).apps }; } catch (e) { BOX = { on: false, apps: [] }; } if (JSON.stringify(BOX) !== was && ['apps', 'stores'].includes(U.sel) && !APP_ON) render(); }
const boxButton = (a) => '<button type="button" class="b p" data-id="' + esc(a.id) + '" data-store="' + esc(a.store) + '" data-name="' + esc(a.name) + '" onclick="boxRun(this.dataset.store,this.dataset.id,this.dataset.name)">Run</button>';
/** any app of the Apps page, by what it was kept as */
function appAgain(repo, name) { const [kind, store, id] = repo.split(':'); return kind === 'box' ? boxRun(store, id, name) : appRun(repo, name); }

async function boxRun(store, id, name) {
  if (APP_ON) return; closeM(); if (!await keepNow() || APP_ON) return; const q = '?store=' + encodeURIComponent(store) + '&id=' + encodeURIComponent(id), box = document.createElement('div'), me = APP_ON = { box, stop: new AbortController(), end: null, write: () => {} };
  box.id = 'appbox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', name); box.innerHTML = '<header><b>' + esc(name) + '</b><span class="note" role="status"></span><button class="b g" type="button" data-do="net" hidden></button><button class="b g" type="button" data-do="stop" hidden>Stop</button><button class="b" type="button" data-do="close">Close</button></header><main><div class="boxwait" hidden><progress max="1"></progress></div></main>'; document.body.append(box);
  const $ = (s) => box.querySelector(s), say = (t) => { $('[role=status]').textContent = t; }, wait = $('.boxwait'), bar = $('progress'), net = $('[data-do=net]'), stop = $('[data-do=stop]'); $('[data-do=close]').onclick = appClose; wait.hidden = false;
  if (!BOX.on) await boxLook(); let open = ((BOX.apps.find((a) => a.id === id) || {}).internet) === true; const netSay = () => { net.textContent = open ? 'Internet on' : 'Internet off'; net.setAttribute('aria-pressed', String(open)); }; netSay();
  net.onclick = async () => { net.disabled = true; try { await boxAsk('internet' + q + '&on=' + (open ? 0 : 1), true); open = !open; netSay(); } catch (e) { say(e.message); } net.disabled = false; };
  stop.onclick = async () => { stop.disabled = true; say('Stopping\u2026'); try { await boxAsk('stop' + q, true); } catch (e) { say(e.message); stop.disabled = false; return; } if (APP_ON === me) appClose(); boxLook(); };
  try {
    if (!BOX.on) throw new Error('Open the Foldbase desktop app on your computer to run this.'); let j = await boxAsk('run' + q, true);
    while (!j.done) { if (APP_ON !== me) return; say(j.say + '\u2026'); if (j.part == null) bar.removeAttribute('value'); else bar.value = j.part; await new Promise((r) => setTimeout(r, 700)); j = await boxAsk('job' + q); } if (APP_ON !== me) return; if (j.error) throw new Error(j.error);
    const f = document.createElement('iframe'); f.title = name; f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals'); f.allow = 'clipboard-write; fullscreen'; f.src = j.url; f.onload = () => f.focus(); wait.remove(); $('main').append(f);
    say(j.login ? 'Sign in: ' + [j.login.user, j.login.password].filter(Boolean).join(' / ') : ''); net.hidden = stop.hidden = false; appHave('box:' + store + ':' + id, name); boxLook();
  } catch (e) { if (APP_ON === me) { wait.hidden = true; say(e instanceof TypeError ? 'No connection.' : e.message); } }
}
