// room-ui.js: room of one's own, when the shared room is not enough. Two things: where this person's files go, with how much of what Foldbase gives they have used, all their devices together (relay-pools.mjs), and a way to connect storage they rent or run
// (storage-services.mjs). What is typed is tried before it is kept, and stays on this device. Everything is locked before it is sent (bulk-places.mjs). A classic script: it uses the page's helpers (esc, ic, render, ENGINE).
'use strict';
const CLOUD = { pool: null, asked: 0, seen: -1, busy: false };
const OWN_SERVER = { id: 'server', name: 'My own server', kind: 'server', fields: [['url', 'Address', 'https://…', 'url'], ['token', 'Password (its token)', '', 'password']], place: (c) => ({ kind: 'server', config: { url: c.url, token: c.token } }),
  setup: () => 'MAILBOX_TOKEN=PASSWORD node app/mailbox/mailbox.mjs --datadir mailbox --big FOLDER --port 8790 --cors' };

/** this device and this Foldbase on one key, so that all a person's spaces and devices are counted together. Nothing is written for a space nobody saved */
async function poolKeep() {
  if (CLOUD.busy || !window.ENGINE || UNSAVED || ENGINE.mirror || CLOUD.seen === LOG.length) return; CLOUD.busy = true;
  try { const E = ENGINE, n = LOG.length; await EODB_BIG.settlePool(E, { get: () => localStorage.getItem('foldbase-pool'), set: (v) => localStorage.setItem('foldbase-pool', v) }); if (E === ENGINE) CLOUD.seen = n; } catch (e) { console.warn('pool:', e && e.message || e); } finally { CLOUD.busy = false; }
}
/** what the fullest of the shared places says, or null where none counts by person */
async function poolAsk() {
  CLOUD.asked = Date.now(); await poolKeep(); const all = await ENGINE.poolUse().catch(() => []);
  CLOUD.pool = all.sort((a, b) => b.used / b.most - a.used / a.most)[0] || null; return CLOUD.pool;
}
/** would this much more not fit in the shared room? Then it goes to storage of one's own, as a large file does */
const poolFull = (size) => !!CLOUD.pool && CLOUD.pool.used + size > CLOUD.pool.files;
/** where files go: one list, one press. What Foldbase gives is small and shared out by person; what is the person's own has no limit here */
function poolCard() {
  if (ENGINE.mirror) return '';
  if (Date.now() - CLOUD.asked > 60_000) poolAsk().then(poolDraw);   // typed gap: asked again after a minute
  return '<div class="gt">WHERE FILES GO</div><div class="card" id="poolcard">' + poolInside() + '</div>';
}
const poolDraw = () => { const el = document.getElementById('poolcard'); if (el) el.innerHTML = poolInside(); };
function poolInside() {
  const p = CLOUD.pool, all = ENGINE.big ? ENGINE.big.places() : [], own = all.filter((x) => x.kind !== 'device'), dev = all.find((x) => x.kind === 'device'), now = ENGINE.big ? bigChosen() : null;
  const row = (id, icon, name, small, more = '') => '<button class="srow kept' + ((now ? now.id : '') === id ? ' on' : '') + '" role="radio" aria-checked="' + ((now ? now.id : '') === id) + '" data-place="' + esc(id) + '" onclick="placeFiles(this.dataset.place)">' + ic(icon) + '<span class="u-grow">' + esc(name) + '<small class="note">' + esc(small) + '</small>' + more + '</span>' + ((now ? now.id : '') === id ? ic('check') : '') + '</button>';
  return '<div role="radiogroup" aria-label="Where files go">' +
    row('', 'cloud', 'Foldbase', p ? sizeWords(p.used) + ' of ' + sizeWords(p.most) + ', all your devices' : 'Small files only', p ? '<progress max="' + p.most + '" value="' + Math.min(p.used, p.most) + '" aria-label="Foldbase space used"></progress>' : '') +
    own.map((x) => row(x.id, bigIcon(x.kind), x.label[0].toUpperCase() + x.label.slice(1), 'No limit')).join('') + (dev ? row(dev.id, 'broadcast', 'This device', 'Only here') : '') + '</div>' +
    (now ? '<label class="placeall"><input type="checkbox"' + (bigAll() ? ' checked' : '') + ' onchange="placeAll(this.checked)"><span>Small files too<small class="note">Others need that storage to open them</small></span></label>' : '') +
    (ENGINE.big ? '<div class="u-mt10"><button class="b' + (own.length ? '' : ' p') + '" onclick="cloudAdd()">' + ic('plus') + ' Add a place</button></div>' : '');
}
/** new files go there from now on; what is stored already stays where it is */
function placeFiles(id) { if (id) localStorage.setItem(bigKey(), id); else { localStorage.removeItem(bigKey()); placeAll(false); } poolDraw(); }
function placeAll(on) { if (on) localStorage.setItem('eodb-big-all:' + ENGINE.name, '1'); else localStorage.removeItem('eodb-big-all:' + ENGINE.name); }
async function cloudAdd() { const id = await askBig('New files go there.', { title: 'Where should files go?', foot: '' }); if (id) { localStorage.setItem(bigKey(), id); render(); } }

/** pick a service, then fill it in -> the id of the place, or null. `kind`: only those of one kind (signing in again to what is already used) */
function chooseCloud(kind, as) {
  const list = EODB_BIG.SERVICES.filter((s) => !kind || s.kind === kind); if (list.length === 1) return connectSheet(list[0], as);
  return new Promise((res) => {
    const o = document.createElement('div'); o.className = 'whover';
    o.innerHTML = '<div class="sheet where" role="dialog" aria-modal="true" aria-label="Cloud storage"><h2>Cloud storage</h2><p class="note">Your own account. They see only locked pieces.</p>' +
      list.map((s) => '<button class="srow" data-service="' + s.id + '">' + ic('cloud') + '<span class="u-grow">' + esc(s.name) + (s.note ? '<small class="note" style="display:block">' + esc(s.note) + '</small>' : '') + '</span></button>').join('') +
      '<div class="whbtns"><button class="b" data-no>Cancel</button></div></div>';
    const done = (v) => { removeEventListener('keydown', key, true); o.remove(); res(v); }, key = (e) => { if (e.key === 'Escape' && document.body.lastElementChild === o) { e.stopPropagation(); done(null); } };
    o.onclick = async (e) => {
      if (e.target === o || e.target.closest('[data-no]')) return done(null);
      const b = e.target.closest('[data-service]'), s = b && EODB_BIG.service(b.dataset.service); if (!s) return;
      const id = s.fields ? await connectSheet(s, as) : await bigConnect(s.kind, as); if (id) done(id);
    };
    addEventListener('keydown', key, true); document.body.appendChild(o); o.querySelector('[data-service]').focus();
  });
}
/** one service: what it needs, how to make it ready, and a try before it is kept. What was typed stays until it works or the person stops */
function connectSheet(s, as) {
  return new Promise((res) => {
    const o = document.createElement('div'); o.className = 'whover';
    o.innerHTML = '<form class="sheet where" role="dialog" aria-modal="true" aria-label="' + esc(s.name) + '" autocomplete="off"><h2>' + esc(s.name) + '</h2>' +
      s.fields.map(([n, w, eg, t]) => '<label class="note">' + esc(w) + '<input class="txt" name="' + n + '" type="' + (t || 'text') + '" placeholder="' + esc(eg || '') + '" required spellcheck="false" autocapitalize="off"' + (t === 'password' ? ' autocomplete="new-password"' : '') + '></label>').join('') +
      (s.setup ? '<details class="setmore"><summary>Set it up</summary><p class="note">Run these where you manage it. Fill in the words in capitals.' + (s.help ? ' <a href="' + esc(s.help) + '" target="_blank" rel="noopener">Get it</a>' : '') + '</p><pre class="view" tabindex="0" aria-label="Commands"></pre><button class="b" type="button" data-copy>Copy</button> <button class="b" type="button" data-term>In a terminal</button></details>' : '') +
      '<p class="note" role="status" data-say>Keys stay on this device.</p><div class="whbtns"><button class="b" type="button" data-no>Cancel</button><button class="b p" type="submit">Connect</button></div></form>';
    const f = o.querySelector('form'), say = o.querySelector('[data-say]'), go = f.querySelector('[type=submit]'), pre = o.querySelector('pre'); let over = false;
    const typed = () => Object.fromEntries(s.fields.map(([n, , , t]) => [n, t === 'password' && n !== 'link' ? f.elements[n].value : f.elements[n].value.trim()]));
    const draw = () => { if (pre) pre.textContent = s.setup(typed(), location.origin); }; draw(); f.oninput = draw;
    const done = (v) => { over = true; removeEventListener('keydown', key, true); o.remove(); res(v); }, key = (e) => { if (e.key === 'Escape' && document.body.lastElementChild === o) { e.stopPropagation(); done(null); } };
    o.querySelector('[data-no]').onclick = () => done(null); addEventListener('keydown', key, true);
    if (pre) o.querySelector('[data-term]').onclick = () => { const cmd = pre.textContent; done(null); document.querySelectorAll('.whover').forEach((x) => x.remove()); openTerminals({ name: s.name, cmd }); };
    if (pre) o.querySelector('[data-copy]').onclick = async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(pre.textContent); b.textContent = 'Copied'; } catch (x) { getSelection().selectAllChildren(pre); } };
    f.onsubmit = async (e) => {
      e.preventDefault(); go.disabled = true; say.textContent = 'Trying it\u2026';
      try {
        const { kind, config } = s.place(typed()), ready = kind === 's3' || kind === 'azure' ? await EODB_SIGNIN.prepare(config) : config;
        await EODB_BIG.checkPlace(EODB_BIG.openPlace(kind, ready)); if (over) return;
        const id = await ENGINE.big.addPlace({ kind, label: cloudLabel(s, ready), config: ready, ...(as ? { as } : {}) }); done(id);
      } catch (x) { if (over) return; say.textContent = EODB_BIG.whyNot(x); go.disabled = false; }
    };
    document.body.appendChild(o); f.querySelector('input').focus();
  });
}
/** the name others in this space see beside a file kept there: the service, and the host only where it is the person's own machine. Never the bucket or the account */
const cloudLabel = (s, c) => (s.id === 'server' ? 'your server (' + new URL(c.url).hostname + ')' : s.id === 'webdav' ? 'your network folder (' + new URL(c.url).hostname + ')' : s.id === 'rclone' ? 'your cloud, through rclone' : s.id === 's3' ? 'your bucket' : 'your ' + s.name);
if (typeof setInterval === 'function') { setTimeout(() => { if (window.ENGINE && !UNSAVED) poolAsk(); }, 5000); setInterval(poolKeep, 60_000); }
