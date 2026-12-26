// google-ui.js: "Continue with Google": one app password signs in, finds the Foldbase kept in that mailbox and opens it, or keeps this one there (google-login.mjs, gmail-store.mjs).
// One Foldbase per Google account (the owner, 26 Dec 2026: "if we login to the same google account we see the same data"): what this device had before is brought into it (google-one.mjs).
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
  return googleCard(googleHead(title) + '<form class="gapp"><ol><li><a class="b" href="' + G.APP_PASSWORDS + '" target="_blank" rel="noopener noreferrer">Make an app password</a></li><li>Paste it here</li></ol>' +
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
/** the first screen's button: 'opened', what keepNow needs to make a new one and keep it, or null */
async function googleStart() {
  const s = await googleAsk(); if (!s) return null;
  try {
    const w = await googleWayOf(s); if (!w) return null;
    if (w.way) return await googleOpenAccount(w.way, s) ? 'opened' : null;
    return { address: s.address, pass: s.pass, lock: '', name: '' };   // none yet: this one is made and kept there
  } finally { s.car.close(); }
}
/** the account's way in: { way }, { none: true } when it holds none, or null when the person gave up. A mailbox with only locked ones asks for the extra password */
async function googleWayOf(s) {
  const G = window.EODB_GOOGLE; let open = s.ways.open;
  if (!open.length && s.ways.locked.length) {
    const pw = await askSecret('Its extra password. It is checked on this device.', false); if (!pw) return null;
    open = await G.unlockWays(s.ways.locked, pw, { sameAs: googleRoot }); if (!open.length) { alert('That password did not open anything here.'); return null; }
  }
  const way = await window.EODB_GOOGLE_ONE.chooseWay(open, (w) => googleSize(s, w));
  return way ? { way, open } : { none: true };
}
/** how many pieces a way in's folder holds: how the one with most in it is found, with no key and no joining */
async function googleSize(s, w) { const c = window.EODB_GOOGLE.googlePlace(w.place, () => ({ address: s.address, pass: s.pass })); try { return (await c.list()).length; } finally { c.close && c.close(); } }
/** open the account's Foldbase. Before the page reloads into it, what is to be brought in is written down: this device's Foldbases, and any other way in the mailbox holds (joined here first, and left as they are) */
async function googleOpenAccount(way, s) {
  const B = window.__EODB_BOOT, root = googleRoot(way.link), from = [...new Set([currentSpace(), ...listSpaces()])];
  const here = window.ENGINE && !UNSAVED ? ENGINE.rootPub : null, others = (s.ways.open || []).filter((o) => o !== way && googleRoot(o.link) !== root && googleRoot(o.link) !== here);
  for (const o of others) {
    try { const base = B.spaceOf(o.link) || 'Foldbase'; let n = base, i = 1; while (listSpaces().includes(n) || (await B.keymodeFor(n)) != null) n = base + ' ' + (++i);
      await B.addFromAccount(n, o.link, { id: o.place, address: s.address, pass: s.pass }); localStorage.setItem('eodb-spaces', JSON.stringify([...new Set([...listSpaces(), n])])); from.push(n);
    } catch (e) { console.warn('a way in from before did not open:', e && e.message || e); }
  }
  localStorage.setItem('eodb-bring', JSON.stringify({ root, roots: (s.ways.open || []).map((o) => googleRoot(o.link)), from }));
  if (root === here) { await ENGINE.setGoogle({ id: way.place, address: s.address, pass: s.pass }, DEFAULT_ROUTES); localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: s.address, pass: s.pass })); await bringPending(); return true; }   // this one is the account's already
  return googleOpen(way, s);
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
const googleLabel = () => '\u2018' + esc(window.EODB_GOOGLE.FOLDER) + '\u2019';   // where the data is, for someone looking in Gmail (Drafts holds none of it)
function vGoogle() {
  if (!window.EODB_GOOGLE || !window.EODB_PIPE_WIDE || ENGINE.mirror || typeof ENGINE.google !== 'function') return ''; const g = ENGINE.google(), r = g && ENGINE.routeList().find((x) => x.uri === 'gmail:' + g.id), bad = r && r.ok === false ? r.error : '';
  const row = (note, buttons) => '<div class="mrow">' + ic('envelope') + '<span><b>Google</b><div class="note">' + note + '</div></span>' + buttons + '</div>';
  if (!g) return row('Sign in with an app password. A copy is kept in your Gmail, under the label ' + googleLabel() + '.', '<button class="b p" onclick="googleSet()">Set up</button>');
  return row(esc(g.address) + '<br>In Gmail: the label ' + googleLabel() + '.' + (bad ? '<br>' + esc(bad) : ''), (bad ? '<button class="b p" onclick="googleAgain()">Sign in again</button>' : '') + (ENGINE.role === 'guest' ? '' : '<button class="b" onclick="googleLock()">Extra password</button>') + '<button class="b g" onclick="googleOut()">Sign out</button>');
}
async function googleSet() {
  const s = await googleAsk(); if (!s) return;
  try { await googleSignedIn(s); } catch (e) { alert('Not kept in Google: ' + ((e && e.message) || e)); } finally { s.car.close(); refreshLog(); D = fold(); render(); }
}
/** what a sign-in does, from Settings or from Mail: this Foldbase is the account's, or the account's opens, or (with none) this one is kept there */
async function googleSignedIn(s) {
  if (ENGINE.role === 'guest') {   // this device did not make it: the maker's way in says which folder is this Foldbase's
    let e = s.ways.open.find((x) => googleRoot(x.link) === ENGINE.rootPub);
    if (!e && s.ways.locked.length) { const pw = await askSecret('Its extra password. It is checked on this device.', false); if (!pw) return; e = (await window.EODB_GOOGLE.unlockWays(s.ways.locked, pw, { sameAs: googleRoot })).find((x) => googleRoot(x.link) === ENGINE.rootPub); }
    if (!e && s.ways.open.length) { await googleOne(s); return; }   // the account has its own: that one opens, and this device's own are brought in
    if (!e) return alert('This Foldbase is not kept in that account. Set up Google on the device that made it.');
    await ENGINE.setGoogle({ id: e.place, address: s.address, pass: s.pass }, DEFAULT_ROUTES); localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: s.address, pass: s.pass }));
  } else { if (UNSAVED && !await keepNow()) return; await googleOne(s); }
}
/** one Foldbase per account: open the one the mailbox holds, bringing this device's in, or keep this one there if it holds none */
async function googleOne(s) {
  const w = await googleWayOf(s); if (!w) return false;
  if (w.way) return googleOpenAccount(w.way, s);
  await googleKeep({ ...s, name: (D && D.name) || '' }); return true;
}
/** after the account's Foldbase has opened: this device's own earlier Foldbases are copied into it (google-one.mjs bringIn). Someone else's shared one is left as it is, and opens from Settings */
async function bringPending() {
  let q = null; try { q = JSON.parse(localStorage.getItem('eodb-bring')); } catch (e) { /* none */ }
  if (!q || !window.ENGINE || UNSAVED || ENGINE.mirror || ENGINE.rootPub !== q.root) return;
  const B = await waitBoot(), O = window.EODB_GOOGLE_ONE, sum = {}, list = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } }, theirs = new Set(list('eodb-theirs')), brought = new Set(list('eodb-brought'));
  let left = 0;
  for (const n of q.from || []) {
    if (n === window.__SPACE || brought.has(n) || theirs.has(n)) continue;
    const mode = await B.keymodeFor(n); if (mode == null || mode === 'lost') continue;
    const pw = mode === 'passphrase' ? await window.EODB_STAY?.take(n) : null; if (mode === 'passphrase' && !pw) { left++; continue; }
    let S = null; try { S = await B.readSpace(n, pw || undefined); } catch (e) { left++; continue; }
    try {
      if (S.rootPub === ENGINE.rootPub) brought.add(n);   // another copy of this same one
      else if (O.whose(S, q.roots || []) !== 'own') theirs.add(n);
      else { O.addCounts(sum, await O.bringIn(ENGINE, S, { uid })); brought.add(n); }
    } catch (e) { left++; console.warn('not brought in:', e && e.message || e); } finally { S.close(); }
  }
  localStorage.setItem('eodb-theirs', JSON.stringify([...theirs])); localStorage.setItem('eodb-brought', JSON.stringify([...brought])); localStorage.removeItem('eodb-bring');
  refreshLog(); D = fold(); const line = O.broughtLine(sum, left); if (line) setTimeout(() => alert(line), 0);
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
