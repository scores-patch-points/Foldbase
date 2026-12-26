// google-ui.js: "Continue with Google": one app password signs in, finds the Foldbases kept in that mailbox and keeps this one there (google-login.mjs, gmail-store.mjs).
// Several people may use one login, so nothing opens by itself: the person always picks a Foldbase or starts their own.
'use strict';
const googleRoot = (l) => { try { return window.__EODB_BOOT.rootOf(l); } catch (e) { return l; } };
/** a card over everything, the first screen too. body(o, done) fills it in; resolves with what done is given, or null */
function googleCard(html, wire) {
  return new Promise((resolve) => {
    const o = document.createElement('div'); o.className = 'gcard'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
    o.innerHTML = '<div class="card">' + html + '</div>'; document.body.appendChild(o);
    const key = (e) => { if (e.key === 'Escape') done(null); }, done = (v) => { o.remove(); removeEventListener('keydown', key); resolve(v); }; addEventListener('keydown', key);
    o.querySelector('[data-x]')?.addEventListener('click', () => done(null)); wire((s) => o.querySelector(s), done, o);
  });
}
const googleHead = (t) => '<div class="fh u-mb10"><h2>' + esc(t) + '</h2><button class="b g u-push" data-x aria-label="Close">' + ic('x') + '</button></div>';
/** address and app password, tried at Google: { address, pass, car, ways }, or null */
function googleAsk({ address = '', title = 'Continue with Google' } = {}) {
  const G = window.EODB_GOOGLE, I = window.EODB_GMAIL_IMAP;
  return googleCard(googleHead(title) + '<form class="gapp"><ol><li><a class="b" href="' + G.APP_PASSWORDS + '" target="_blank" rel="noopener noreferrer">Make an app password</a></li><li>Paste it here</li></ol>' + (window.EODB_SHELL ? '<p class="note">It opens in your browser. Come back here after.</p>' : '') +
    '<input id="gkaddr" class="txt" type="email" inputmode="email" autocapitalize="off" autocomplete="email" placeholder="you@gmail.com" aria-label="Gmail address" value="' + esc(address) + '"' + (address ? ' readonly' : '') + '>' +
    '<input id="gkpass" class="txt u-mt8" type="password" autocomplete="off" autocapitalize="off" placeholder="App password" aria-label="App password">' +
    '<div id="gksay" class="note u-mt8" role="status"></div><button class="b p wide u-mt8" id="gkgo" type="submit">Continue</button>' +
    '<p class="note">Google asks for <a href="https://myaccount.google.com/signinoptions/two-step-verification" target="_blank" rel="noopener noreferrer">2-Step Verification</a> first. An app password opens your whole mailbox. Foldbase shows you your mail and keeps its own folder there.</p></form>', (q, done) => {
    const say = (t) => { const e = q('#gksay'); if (e) e.textContent = t; }; q(address ? '#gkpass' : '#gkaddr').focus();
    q('form').onsubmit = async (ev) => {
      ev.preventDefault(); const at = I.mailAddress(q('#gkaddr').value), pass = I.appPassword(q('#gkpass').value);
      if (!at) return say('Type your Gmail address.'); if (!pass) return say('An app password is 16 letters. Do not use your Google password.');
      const go = q('#gkgo'); go.disabled = true; say('Connecting\u2026'); const car = G.googleShelf({ address: at, pass });
      try { const ways = await G.waysIn(car, { sameAs: googleRoot }); done({ address: at, pass, car, ways }); }
      catch (e) { car.close(); say(String((e && e.message) || e)); if (go.isConnected) go.disabled = false; }
    };
  });
}
const googleWhen = (s) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
/** which one: { open: entry }, { start: true, name, lock }, or null. `mine`: this Foldbase is being kept, so nothing else is offered to open */
function googlePick(ways, { mine = false, name = '', open = false } = {}) {   // `open`: only to open one, nothing started here
  const list = mine ? [] : ways.open, locked = mine ? 0 : ways.locked.length, any = list.length + locked > 0;
  return googleCard(googleHead(mine ? 'Keep this Foldbase in Google' : open ? 'Open' : any ? 'Open or start' : 'Start your Foldbase') +
    list.map((e, i) => '<button class="b wide gkway" data-i="' + i + '">' + ic('database') + '<span><b>' + esc(e.label || 'A Foldbase') + '</b><small class="note">' + esc([e.by, googleWhen(e.saved)].filter(Boolean).join(', ')) + '</small></span></button>').join('') +
    (locked ? '<button class="b wide gkway" id="gklocked">' + ic('lock') + '<span><b>Open with a password</b><small class="note">' + locked + (locked === 1 ? ' is' : ' are') + ' locked</small></span></button>' : '') +
    (open ? (any ? '' : '<p class="note">Nothing is kept in this Gmail yet.</p>') + '<div id="gksay" class="note" role="status"></div>' : (any ? '<div class="gt u-mt14">START MY OWN</div>' : '') +
    '<input id="gkname" class="txt" placeholder="Name" aria-label="Name" maxlength="60" value="' + esc(name) + '">' +
    '<label class="mrow" style="cursor:pointer"><input type="checkbox" id="gkonly"><span>Only I can open it</span></label>' +
    '<input id="gkpw" class="txt" type="password" autocomplete="new-password" placeholder="Extra password (' + KEEP_MIN + ' or more characters)" aria-label="Extra password" hidden>' +
    '<p class="note" id="gkwho"></p><div id="gksay" class="note" role="status"></div><button class="b ' + (any ? '' : 'p ') + 'wide" id="gkstart">' + (mine ? 'Keep it' : 'Start') + '</button>'), (q, done, o) => {
    const say = (t) => { q('#gksay').textContent = t; };
    o.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => done({ open: list[+b.dataset.i] }); });
    if (locked) q('#gklocked').onclick = async () => { const pw = await askSecret('Its extra password or recovery key. It is checked on this device.', false); if (!pw) return; say('Opening\u2026'); const got = await window.EODB_GOOGLE.unlockWays(ways.locked, pw, { sameAs: googleRoot });
      if (!got.length) return say('That did not open anything here.'); const e = got.length === 1 ? got[0] : got[+(await askPick('Which one?', got.map((x, i) => [String(i), x.label || 'A Foldbase']), 'database') || -1)]; if (e) done({ open: e }); };
    if (open) return;
    const who = () => { const on = q('#gkonly').checked; q('#gkpw').hidden = !on; q('#gkwho').textContent = on ? 'A new device needs this password. If you lose it, nobody can get it back.' : 'Anyone who can open this mailbox can open it. So can Google.'; if (on) q('#gkpw').focus(); };
    who(); q('#gkonly').onchange = who;
    q('#gkstart').onclick = () => { const lock = q('#gkonly').checked ? q('#gkpw').value : ''; if (q('#gkonly').checked && lock.length < KEEP_MIN) return say('Use at least ' + KEEP_MIN + ' characters.'); done({ start: true, name: q('#gkname').value.trim().slice(0, 60), lock }); };
  });
}
/** the first screen's button: 'opened', what keepNow needs to make a new one and keep it, or null */
async function googleStart() {
  const s = await googleAsk(); if (!s) return null;
  const p = await googlePick(s.ways); s.car.close(); if (!p) return null;
  if (p.open) return await googleOpen(p.open, s) ? 'opened' : null;
  return { address: s.address, pass: s.pass, lock: p.lock, name: p.name };
}
/** Settings, "Open one you already have": a Foldbase kept in a Gmail, opened. Nothing is started here */
async function googleOpenOne() {
  const s = await googleAsk(); if (!s) return false;
  try { const p = await googlePick(s.ways, { open: true }); return !!(p && p.open && await googleOpen(p.open, s)); } finally { s.car.close(); }
}
/** a recovery key where there is no relay to look in (the Android app): the Gmail it is kept in is signed in to, and the key tried on what is locked there. 'opened', 'bad' (no key), 'none', or 'cancelled' */
async function keyByGoogle(text) {
  const key = window.EODB_RECOVERY.normalizeRecoveryKey(text); if (!key) return 'bad'; if (!window.EODB_GOOGLE || !window.EODB_PIPE_WIDE) return 'none';
  const s = await googleAsk({ title: 'Where it is kept' }); if (!s) return 'cancelled';
  try {
    const got = await window.EODB_GOOGLE.unlockWays(s.ways.locked, key, { sameAs: googleRoot }); if (!got.length) return 'none';
    const e = got.length === 1 ? got[0] : got[+(await askPick('Which one?', got.map((x, i) => [String(i), x.label || 'A Foldbase']), 'database') || -1)];
    return e && await googleOpen(e, s) ? 'opened' : 'cancelled';
  } finally { s.car.close(); }
}
const googleOpen = (e, { address, pass }) => openKeptSpace(e.link, { id: e.place, address, pass });
/** keep the open Foldbase in this account: the way in first, then what is in it. The old way in goes only once the new one reads back */
async function googleKeep({ address, pass, lock = '', name = '' }) {
  const G = window.EODB_GOOGLE, had = ENGINE.google(), same = had && G.sameAddress(had.address) === G.sameAddress(address), id = same ? had.id : G.newGmailId(), kept = await ENGINE.keptGoogle();
  const label = name || (kept && kept.label) || (D && D.name) || 'My Foldbase', car = G.googleShelf({ address, pass });
  try {
    const link = await ENGINE.ownLink({ routes: DEFAULT_ROUTES, refreshable: true });
    const way = await G.saveWay(car, { link, label, role: 'Administrator', place: id, by: ENGINE.deviceName || '' }, { lock, replaces: same && kept ? [kept.google] : [] });
    await ENGINE.rememberKept({ google: way.name, lock, label, role: 'Administrator' });
    await Promise.race([ENGINE.setGoogle({ id, address, pass }, DEFAULT_ROUTES), new Promise((r) => setTimeout(r, 15000))]);   // what is in it goes on being sent after this
    localStorage.setItem('eodb-gmail-app', JSON.stringify({ address, pass })); if (typeof gmailForget === 'function') gmailForget();
    return way;
  } finally { car.close(); }
}
/** after a change of key (turnCheck): the way in, written again */
async function googleRefresh(k, link) {
  const g = ENGINE.google(); if (!g) return; const G = window.EODB_GOOGLE, car = G.googleShelf(g);
  try { const way = await G.saveWay(car, { link, label: k.label, role: k.role, place: g.id, by: ENGINE.deviceName || '' }, { lock: k.lock, replaces: [k.google] }); await ENGINE.rememberKept({ ...k, google: way.name }); } finally { car.close(); }
}
/* ---- Settings: Sign in ---- */
function vGoogle() {
  if (!window.EODB_GOOGLE || !window.EODB_PIPE_WIDE || ENGINE.mirror || typeof ENGINE.google !== 'function') return ''; const g = ENGINE.google(), r = g && ENGINE.routeList().find((x) => x.uri === 'gmail:' + g.id), bad = r && r.ok === false ? r.error : '';
  const row = (note, buttons) => '<div class="mrow">' + ic('envelope') + '<span><b>Google</b><div class="note">' + note + '</div></span>' + buttons + '</div>';
  if (!g) return row('Sign in with an app password. A copy is kept in your Gmail.', '<button class="b p" onclick="googleSet()">Set up</button>');
  return row(esc(g.address) + (bad ? '<br>' + esc(bad) : ''), (bad ? '<button class="b p" onclick="googleAgain()">Sign in again</button>' : '') + (ENGINE.role === 'guest' ? '' : '<button class="b" onclick="googleLock()">Extra password</button>') + '<button class="b g" onclick="googleOut()">Sign out</button>');
}
async function googleSet() {
  const s = await googleAsk(); if (!s) return;
  try {
    if (ENGINE.role === 'guest') {   // this device did not make it: the maker's way in says which folder is this Foldbase's
      let e = s.ways.open.find((x) => googleRoot(x.link) === ENGINE.rootPub);
      if (!e && s.ways.locked.length) { const pw = await askSecret('Its extra password. It is checked on this device.', false); if (!pw) return; e = (await window.EODB_GOOGLE.unlockWays(s.ways.locked, pw, { sameAs: googleRoot })).find((x) => googleRoot(x.link) === ENGINE.rootPub); }
      if (!e) return alert('This Foldbase is not kept in that account. Set up Google on the device that made it.');
      await ENGINE.setGoogle({ id: e.place, address: s.address, pass: s.pass }, DEFAULT_ROUTES); localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: s.address, pass: s.pass }));
    } else { if (UNSAVED && !await keepNow()) return; const p = await googlePick(s.ways, { mine: true, name: (D && D.name) || '' }); if (!p) return; await googleKeep({ ...s, lock: p.lock, name: p.name }); }
  } catch (e) { alert('Not kept in Google: ' + ((e && e.message) || e)); } finally { s.car.close(); refreshLog(); D = fold(); render(); }
}
async function googleAgain() {
  const g = ENGINE.google(); if (!g) return googleSet(); const s = await googleAsk({ address: g.address, title: 'Sign in again' }); if (!s) return; s.car.close();
  await Promise.race([ENGINE.setGoogle({ ...g, pass: s.pass }, DEFAULT_ROUTES), new Promise((r) => setTimeout(r, 15000))]); localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: g.address, pass: s.pass })); gmailForget(); render();
}
/** a password on the way in. The key changes too: a link read while it was open must not go on working */
async function googleLock() {
  const g = ENGINE.google(); if (!g) return; const lock = await askSecret('A new device will need this password as well as Google. If you lose it, nobody can get it back.', true); if (!lock) return;
  if (lock.length < KEEP_MIN) return alert('Use at least ' + KEEP_MIN + ' characters.');
  try { const way = await googleKeep({ ...g, lock }); await ENGINE.rotateKeys(); await turnCheck(); alert('Done. A new device now needs this password.' + (way.left ? ' ' + way.left : '') + ' Copies someone already opened stay with them.'); } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); } render();
}
async function googleOut() {
  if (!confirm('Sign this device out of Google? What is kept there stays there. To end the app password itself, remove it at Google.')) return;
  localStorage.removeItem('eodb-gmail-app'); if (ENGINE.google && ENGINE.google()) await ENGINE.dropGoogle(); gmailForget(); if (typeof GMAIL !== 'undefined') GMAIL.address = ''; U.mid = null; refreshLog(); D = fold(); render();
}
