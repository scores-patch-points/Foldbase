// google-ui.js: "Continue with Google": one app password signs in, finds the Foldbase kept in that mailbox and opens it, or keeps this one there (google-login.mjs, gmail-store.mjs).
// One Foldbase per Google account (the owner, 26 Dec 2026: "if we login to the same google account we see the same data"): what this device had before is brought into it (google-one.mjs).
'use strict';
/* SIGNED IN WITH GOOGLE, not by app password: the same mailbox, so the same one Foldbase. A browser logs in to the mailbox with its page's token (XOAUTH2); the desktop app
   does the mailbox itself and the page is never given a token (desktop/gmail-signin.cjs box) */
const googleCred = (s) => (s.oauth ? { address: s.address, oauth: true, ...(s.hold ? { hold: s.hold } : {}) } : { address: s.address, pass: s.pass });
const googleWeb = () => { try { const t = JSON.parse(sessionStorage.getItem('eodb-google-token') || 'null'); return t && t.until > Date.now() ? t : null; } catch (e) { return null; } };
window.EODB_GOOGLE_TOKEN = async (address) => { const t = googleWeb() || await googleRenew(); return t && window.EODB_GOOGLE.sameAddress(t.address) === window.EODB_GOOGLE.sameAddress(address) ? t.token : ''; };
/* A SIGN-IN THAT LASTS. Google's token is good for an hour. Where the person's own key was here to sign in with, what gets the next one is kept with this Foldbase's own secrets
   (engine.mjs google().hold), as an app password is, and the hour is renewed before it ends: nobody is asked again. Without a key it ends with the hour, and says so */
const GHOLD = { going: null, ended: '', early: 5 * 60 * 1000 };   // typed gap: how long before the hour ends
const googleTokenKeep = (got, address) => { sessionStorage.setItem('eodb-google-token', JSON.stringify({ token: got.token, until: got.until, address })); if (typeof GMAIL !== 'undefined') { GMAIL.token = got.token; GMAIL.until = got.until; } };
/** a new hour from what is kept: { token, until, address }, or null when nothing is, or Google has ended it. A line that failed is thrown: that is not signed out */
function googleRenew() {
  const g = !window.foldbaseHost && window.ENGINE && ENGINE.google ? ENGINE.google() : null, h = g && g.oauth && g.hold; if (!h || GHOLD.ended === h.refresh) return null;
  return (GHOLD.going ||= window.EODB_GMAIL.renew(h, { at: gmailAt() }).then((got) => { googleTokenKeep(got, g.address); return { ...got, address: g.address }; },
    (e) => { if (!e || e.code !== 'signed-out') throw e; GHOLD.ended = h.refresh; return null; }).finally(() => { GHOLD.going = null; }));
}
/** looked at each minute (gdrive-ui.js starts it): the hour is renewed before it ends, so Mail and Contacts never find it over */
async function googleHoldTick() {
  const t = googleWeb(); if (t && t.until - Date.now() > GHOLD.early) { if (typeof GMAIL !== 'undefined' && !GMAIL.token && window.ENGINE && ENGINE.google && ENGINE.google()) { GMAIL.token = t.token; GMAIL.until = t.until; } return; }
  try { await googleRenew(); } catch (e) { /* no line: tried again in a minute */ }
}
if (window.foldbaseHost && window.foldbaseHost.gmail && window.foldbaseHost.gmail.box) window.EODB_GOOGLE_HOST = async (ask) => {
  const r = await window.foldbaseHost.gmail.box(ask); if (!r || r.error) throw Object.assign(new Error((r && r.error) || 'The app did not answer.'), r && r.code ? { code: r.code } : {}); return r.value;
};
const googleCanOAuth = () => !!window.EODB_GOOGLE && !window.EODB_PORTABLE && (!window.EODB_SHELL || !!window.EODB_GOOGLE_BACK) && (window.foldbaseHost ? !!window.EODB_GOOGLE_HOST : !!window.EODB_PIPE_WIDE);
/** a browser's or the Android app's sign-in, from the tap itself (the window opens from it): the credential, or null when there is no key here yet (the setup dialog
 *  is shown). The Android app signs in in the phone's own browser, which needs the secret too (gmail-read.mjs signInApp). */
async function googleWebSignIn() {
  const id = gmailClientId(); if (!window.EODB_GMAIL.isClientId(id)) { gmailDialog('setup'); return null; }
  const held = window.EODB_GKEY_HELD, clientSecret = held && held.clientId === id ? held.clientSecret || '' : window.EODB_SHELL ? localStorage.getItem('eodb-gmail-secret') || '' : '';   // a browser signs in without it too, for the hour
  if (window.EODB_SHELL && !clientSecret) { gmailDialog('setup'); return null; }
  const scope = [...window.EODB_OWNAPP.FULL_SCOPES, 'https://www.googleapis.com/auth/drive.install'].join(' ');   // drive.install: "Open with Foldbase" in their Drive
  const go = window.EODB_SHELL ? window.EODB_GMAIL.signInApp({ clientId: id, clientSecret, lasting: true, scope, at: gmailAt() }) : window.EODB_GMAIL.signInWeb({ clientId: id, ...(clientSecret ? { clientSecret } : {}), scope, at: gmailAt() });
  const got = await go.done, r = await fetch(gmailAt().api + '/gmail/v1/users/me/profile', { headers: { authorization: 'Bearer ' + got.token } });
  const address = r.ok ? String((await r.json()).emailAddress || '') : ''; if (!address) throw new Error('Google did not say which account. Try again.');
  googleTokenKeep(got, address);
  return { address, oauth: true, ...(got.refresh ? { hold: { clientId: id, clientSecret, refresh: got.refresh } } : {}) };
}
/** what the mailbox of a sign-in at Google holds, then what any sign-in does (googleSignedIn) */
async function googleWithOAuth(cred) {
  const car = window.EODB_GOOGLE.googleShelf(cred);
  try { await googleSignedIn({ ...cred, car, ways: await window.EODB_GOOGLE.waysIn(car, { sameAs: googleRoot }) }); }
  catch (e) { alert('Signed in, but this Foldbase is not kept in Google: ' + ((e && e.message) || e)); }
  finally { car.close(); refreshLog(); D = fold(); render(); }
}
/** "Sign in with Google" in Settings */
async function googleOAuthSet() {
  try {
    if (window.foldbaseHost) return gmailOwnStart();   // the desktop app: its own short way, which ends in googleWithOAuth
    const cred = await googleWebSignIn(); if (cred) await googleWithOAuth(cred);
  } catch (e) { if (!(e && e.code === 'cancelled')) alert((e && e.message) || e); }
}
const googleRoot = (l) => { try { return window.__EODB_BOOT.rootOf(l); } catch (e) { return l; } };
/** a card over everything, the first screen too. body(o, done) fills it in; resolves with what done is given, or null */
function googleCard(html, wire) {
  return new Promise((resolve) => {
    const o = document.createElement('div'); o.className = 'gcard'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
    o.innerHTML = '<div class="card">' + html + '</div>'; document.body.appendChild(o);
    let back = null;   // the phone's Back closes the card, not the page (index.html overPush)
    const key = (e) => { if (e.key === 'Escape') done(null); }, done = (v) => { if (!o.isConnected) return; o.remove(); removeEventListener('keydown', key); if (back && typeof overDrop === 'function') overDrop(back); resolve(v); }; addEventListener('keydown', key);
    if (typeof overPush === 'function') { back = () => { back = null; done(null); }; overPush(back); }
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
/* What this device knows of its Foldbases, kept beside them (accounts.js keeps these for the device): the key of each by name, and the Google account each was kept in or opened from.
   A Foldbase kept in one account is never kept in, nor brought into, another. */
const googleMap = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } };
const googleSame = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
function googleNote(k, key, v) { const m = googleMap(k); if (!key || !v || m[key]) return; m[key] = v; localStorage.setItem(k, JSON.stringify(m)); }   // the first word stays
const googleBind = (root, address) => googleNote('eodb-space-account', root, address);
const googleAccountOf = (E) => window.EODB_GOOGLE_ONE.accountOf(E, googleMap('eodb-space-account'));
/** a Foldbase already on this device with this key, not the one open: its name, or '' */
const googleLocal = (root) => { const m = googleMap('eodb-space-roots'); return listSpaces().find((n) => m[n] === root && n !== window.__SPACE) || ''; };
/** the first screen's button: 'opened', what keepNow needs to make a new one and keep it, or null */
async function googleStart(cred = null) {
  let s = null;
  if (!cred) s = await googleAsk();
  else { const car = window.EODB_GOOGLE.googleShelf(cred); try { s = { ...cred, car, ways: await window.EODB_GOOGLE.waysIn(car, { sameAs: googleRoot }) }; } catch (e) { car.close(); throw e; } }
  if (!s) return null;
  try {
    const w = await googleWayOf(s); if (!w) return null;
    if (w.way) return await googleOpenAccount(w.way, s) ? 'opened' : null;
    return { ...googleCred(s), lock: '', name: '' };   // none yet: this one is made and kept there
  } finally { s.car.close(); }
}
/** the account's way in: { way }, { none: true } when it holds none, or null when the person gave up. Any locked one asks for the Foldbase password: it may be the account's.
 *  Every way in it opens goes in `s.all`, which is what is brought in */
async function googleWayOf(s) {
  const G = window.EODB_GOOGLE; let all = s.ways.open, mine = all;
  if (s.ways.locked.length) {
    const pw = await askSecret('Your Foldbase password, or recovery key. Google alone does not open it.', false); if (!pw) return null;
    const key = window.EODB_KEYLOGIN && window.EODB_RECOVERY.normalizeRecoveryKey(pw) ? await window.EODB_KEYLOGIN.secretFromKey(pw) : null;
    if (key) { if (await klOpen(key) === 'none') alert('Nothing is kept under that key.'); return null; }   // the key finds the Foldbase by itself, wherever it is kept
    const more = await G.unlockWays(s.ways.locked, pw, { sameAs: googleRoot }); if (!more.length) { alert('That password did not open anything here.'); return null; }
    all = [...all, ...more]; mine = more;   // whoever can write in the mailbox can leave an open one there: where the password opened one, that is the account's
  }
  s.all = all; const way = window.EODB_GOOGLE_ONE.accountWay(mine, (w) => googleRoot(w.link));
  return way ? { way } : { none: true };
}
/** open the account's Foldbase. Before the page reloads into it, what is to be brought in is written down: this device's Foldbases, and any other way in the mailbox holds (joined here first, and left as they are).
 *  A copy already on this device is opened, not joined again */
async function googleOpenAccount(way, s) {
  const B = window.__EODB_BOOT, root = googleRoot(way.link);
  if (!s.ways.locked.length) localStorage.setItem('eodb-google-open:' + root, '1');   // opened by Google alone, from before: said once it is open (connectStart)
  if (way.made) localStorage.setItem('eodb-own-root:' + root, '1');   // saved there by their own device: what own-share.mjs needs to know on a device that joined
  const all = s.all || s.ways.open || [], from = [...new Set([currentSpace(), ...listSpaces()])];
  const here = window.ENGINE && !UNSAVED ? ENGINE.rootPub : null, others = all.filter((o) => o !== way && googleRoot(o.link) !== root && googleRoot(o.link) !== here);
  for (const o of others) {
    if (googleLocal(googleRoot(o.link))) continue;   // on this device already: it is in `from`
    try { const base = B.spaceOf(o.link) || 'Foldbase'; let n = base, i = 1; while (listSpaces().includes(n) || (await B.keymodeFor(n)) != null) n = base + ' ' + (++i);
      await B.addFromAccount(n, o.link, { id: o.place, ...googleCred(s) }); localStorage.setItem('eodb-spaces', JSON.stringify([...new Set([...listSpaces(), n])])); from.push(n);
      googleNote('eodb-space-roots', n, googleRoot(o.link));
    } catch (e) { console.warn('a way in from before did not open:', e && e.message || e); }
  }
  localStorage.setItem('eodb-bring', JSON.stringify({ account: s.address, root, roots: all.map((o) => googleRoot(o.link)), from }));
  const google = { id: way.place, ...googleCred(s) };
  if (root === here) { await ENGINE.setGoogle(google, DEFAULT_ROUTES); googleBind(root, s.address); if (!s.oauth) localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: s.address, pass: s.pass })); await bringPending(); return true; }   // this one is the account's already
  try {
    const n = googleLocal(root);
    if (n) { const S = await B.readSpace(n); try { await Promise.race([S.setGoogle(google, DEFAULT_ROUTES), new Promise((r) => setTimeout(r, 15000))]); } finally { S.close(); } googleBind(root, s.address); pickSpace(n); if (FRAMED) switchSpace(n); else location.reload(); return true; }
    googleBind(root, s.address); return await googleOpen(way, s);
  } catch (e) { localStorage.removeItem('eodb-bring'); throw e; }   // not opened: nothing is brought later by surprise
}
const googleOpen = (e, s) => openKeptSpace(e.link, { id: e.place, ...googleCred(s) });
/** Settings, "Open one you already have": the account's Foldbase, opened, and this device's brought into it. Nothing is started here */
async function googleOpenOne() {
  const s = await googleAsk(); if (!s) return false;
  try { const w = await googleWayOf(s); if (!w) return false; if (w.way) return await googleOpenAccount(w.way, s); alert('Nothing is kept in this Gmail yet.'); return false; } finally { s.car.close(); }
}
/** keep the open Foldbase in this account: the way in first, then what is in it. The old way in goes only once the new one reads back */
async function googleKeep({ address, pass, oauth = false, hold = null, lock = '', name = '' }) {
  if (!lock) lock = await googleWord(); if (!lock) throw new Error('It is kept in Google only under your Foldbase password.');   // before anything is sent
  const G = window.EODB_GOOGLE, had = ENGINE.google(), same = had && G.sameAddress(had.address) === G.sameAddress(address), id = same ? had.id : G.newGmailId(), kept = await ENGINE.keptGoogle();
  const label = name || (kept && kept.label) || (D && D.name) || 'My Foldbase', car = G.googleShelf(googleCred({ address, pass, oauth }));   // the mailbox is asked with the hour's token
  try {
    const link = await ENGINE.ownLink({ routes: DEFAULT_ROUTES, refreshable: true });
    const way = await G.saveWay(car, { link, label, role: 'Administrator', made: googleMade(), place: id, by: ENGINE.deviceName || '' }, { lock, replaces: same && kept ? [kept.google] : [] });
    await ENGINE.rememberKept({ google: way.name, lock, label, role: 'Administrator' }); googleBind(ENGINE.rootPub, address);
    await Promise.race([ENGINE.setGoogle({ id, ...googleCred({ address, pass, oauth, hold }) }, DEFAULT_ROUTES), new Promise((r) => setTimeout(r, 15000))]);   // what is in it goes on being sent after this
    if (!oauth) localStorage.setItem('eodb-gmail-app', JSON.stringify({ address, pass })); if (typeof gmailForget === 'function') gmailForget();
    googleKeyPickup();
    return way;
  } finally { car.close(); }
}
/** the word the way in is locked with: the Foldbase password. The one it was locked with before is kept on this device, sealed, so that a change of key can write the way in again without asking */
async function googleWord() { const k = ENGINE.keptGoogle ? await ENGINE.keptGoogle() : null; return (k && k.lock) || foldbasePassword(); }
/** two devices that each found the mailbox empty and kept their own at once: both go to the one accountWay picks, and the other's content is brought into it. Asked after keeping, and once each time the app opens */
async function googleSettle(s) {
  const G = window.EODB_GOOGLE, car = G.googleShelf(googleCred(s));
  try {
    const ways = await G.waysIn(car, { sameAs: googleRoot });
    if (ways.locked.length) { const k = await ENGINE.keptGoogle(), more = k && k.lock ? await G.unlockWays(ways.locked, k.lock, { sameAs: googleRoot }) : []; if (more.length < ways.locked.length) return false; if (more.length) ways.open = more; ways.locked = []; }   // one this device cannot open could be the account's: only its password can say, at the next sign-in
    const way = window.EODB_GOOGLE_ONE.accountWay(ways.open, (w) => googleRoot(w.link));
    if (!way || googleRoot(way.link) === ENGINE.rootPub || !ways.open.some((w) => googleRoot(w.link) === ENGINE.rootPub)) return false;
    return googleOpenAccount(way, { ...s, ways, all: ways.open });
  } finally { car.close(); }
}
/** may this device say of the open Foldbase that it is the person's? It made it, or that was already established here. Never a joined one they merely kept */
const googleMade = () => ENGINE.role !== 'guest' || localStorage.getItem('eodb-own-root:' + ENGINE.rootPub) === '1';
/** after a change of key (turnCheck): the way in, written again */
async function googleRefresh(k, link) {
  const g = ENGINE.google(); if (!g) return; const G = window.EODB_GOOGLE, car = G.googleShelf(g);
  try { const way = await G.saveWay(car, { link, label: k.label, role: k.role, made: googleMade(), place: g.id, by: ENGINE.deviceName || '' }, { lock: k.lock, replaces: [k.google] }); await ENGINE.rememberKept({ ...k, google: way.name }); } finally { car.close(); }
}
/* ---- Settings: Sign in ---- */
const googleLabel = () => '\u2018' + esc(window.EODB_GOOGLE.FOLDER) + '\u2019';   // where the data is, for someone looking in Gmail (Drafts holds none of it)
function vGoogle() {
  if (window.EODB_PORTABLE) return '<div class="mrow">' + ic('envelope') + '<span><b>Google</b><div class="note">Google sign-in does not work in a saved file. Use foldbase.org or the app.</div></span></div>';
  if (!window.EODB_GOOGLE || !(window.EODB_PIPE_WIDE || window.EODB_GOOGLE_HOST) || ENGINE.mirror || typeof ENGINE.google !== 'function') return ''; const g = ENGINE.google(), r = g && ENGINE.routeList().find((x) => x.uri === 'gmail:' + g.id), bad = r && r.ok === false ? r.error : '';
  const row = (note, buttons) => '<div class="mrow">' + ic('envelope') + '<span><b>Google</b><div class="note">' + note + '</div></span>' + buttons + '</div>';
  if (!g) return row('Sign in with an app password. A copy is kept in your Gmail, under the label ' + googleLabel() + '.', (googleCanOAuth() ? '<button class="b p" onclick="googleOAuthSet()">Sign in with Google</button>' : '') + (window.EODB_PIPE_WIDE ? '<button class="b" onclick="googleSet()">App password</button>' : ''));
  return row(esc(g.address) + '<br>In Gmail: the label ' + googleLabel() + '.' + (bad ? '<br>' + esc(bad) : ''), (bad ? '<button class="b p" onclick="googleAgain()">Sign in again</button>' : '') + '<button class="b g" onclick="googleOut()">Sign out</button>') + (g.oauth ? vDriveHtml() : '');
}
async function googleSet() {
  const s = await googleAsk(); if (!s) return;
  try { await googleSignedIn(s); } catch (e) { alert('Not kept in Google: ' + ((e && e.message) || e)); } finally { s.car.close(); refreshLog(); D = fold(); render(); }
}
/** what a sign-in does, from Settings or from Mail: this Foldbase is the account's, or the account's opens, or (with none) this one is kept there */
async function googleSignedIn(s) {
  if (ENGINE.role === 'guest') {   // this device did not make it: the maker's way in says which folder is this Foldbase's
    let e = s.ways.open.find((x) => googleRoot(x.link) === ENGINE.rootPub);
    if (!e && s.ways.locked.length) { const pw = await askSecret('Your Foldbase password.', false); if (!pw) return; e = (await window.EODB_GOOGLE.unlockWays(s.ways.locked, pw, { sameAs: googleRoot })).find((x) => googleRoot(x.link) === ENGINE.rootPub); }
    if (!e && s.ways.open.length) { await googleOne(s); return; }   // the account has its own: that one opens, and this device's own are brought in
    if (!e) return alert('This Foldbase is not kept in that account. Set up Google on the device that made it.');
    await ENGINE.setGoogle({ id: e.place, ...googleCred(s) }, DEFAULT_ROUTES); googleBind(ENGINE.rootPub, s.address); if (!s.oauth) localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: s.address, pass: s.pass }));
  } else { if (UNSAVED && !await keepNow()) return; await googleOne(s); }
}
/** one Foldbase per account: open the one the mailbox holds, bringing this device's in, or keep this one there if it holds none.
 *  One already kept in another account stays that account's: a new one is started for this one */
async function googleOne(s) {
  const w = await googleWayOf(s); if (!w) return false;
  if (w.way) return googleOpenAccount(w.way, s);
  const at = googleAccountOf(ENGINE); if (at && !googleSame(at, s.address)) return googleFresh(s);
  await googleKeep({ ...s, name: (D && D.name) || '' });
  await googleSettle(s); return true;
}
/** a new, empty Foldbase for an account whose mailbox holds none, when the open one is another account's. It is kept there as soon as it opens (googleStarted) */
async function googleFresh(s) {
  const B = window.__EODB_BOOT; let n = 'My Foldbase', i = 1; while (listSpaces().includes(n) || (await B.keymodeFor(n)) != null) n = 'My Foldbase ' + (++i);
  localStorage.setItem('eodb-google-start', JSON.stringify({ space: n, ...googleCred(s) }));
  createSpace(n); if (FRAMED) switchSpace(n); else location.reload(); return true;
}
/** the new one from googleFresh, open and empty: saved on this device and kept in its account */
async function googleStarted() {
  let q = null; try { q = JSON.parse(localStorage.getItem('eodb-google-start')); } catch (e) { /* none */ }
  if (!q || q.space !== window.__SPACE) return; localStorage.removeItem('eodb-google-start');   // once: the app password goes from the device's list with it
  try { if (UNSAVED && !await keepNow()) return; await googleKeep(googleCred(q)); } catch (e) { alert('Your Foldbase is made on this device, but it is not in Google yet: ' + ((e && e.message) || e) + ' You can finish in Settings, Sign in.'); }
  refreshLog(); D = fold(); render();
}
/** after a Foldbase opens: what this device knows of it is noted; a new one from googleFresh is kept; what is written down to bring in, is; and, once a load, whether this is still the account's one */
async function bringPending(o = {}) {
  if ((typeof isFolderFrame==='function'&&isFolderFrame(FRAMED))) return;   // a shared folder is nobody's own Foldbase: nothing is brought into it
  if (window.ENGINE && !UNSAVED && window.__SPACE) { googleNote('eodb-space-roots', window.__SPACE, ENGINE.rootPub); const g = ENGINE.google && ENGINE.google(); if (g) googleBind(ENGINE.rootPub, g.address); }
  setTimeout(googleHoldTick, 0);
  const start = googleMap('eodb-google-start').space; if (start && start === window.__SPACE) { setTimeout(googleStarted, 0); return; }
  const go = () => googleBring(o);
  await (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request ? navigator.locks.request('eodb-bring', go) : go());   // two tabs: one at a time, and the second finds it done
  if (!o.from && !FRAMED && window.ENGINE && !UNSAVED && ENGINE.google && ENGINE.google() && !sessionStorage.getItem('eodb-settled')) {
    sessionStorage.setItem('eodb-settled', '1'); setTimeout(() => googleSettle(ENGINE.google()).catch(() => {}).then(googleOpenWay).catch((e) => console.warn('google:', (e && e.message) || e)), 0);
  }
}
/** this device's own earlier Foldbases are copied into the account's (google-one.mjs bringIn). Someone else's shared one is left as it is, and opens from Settings; one kept in another account is left alone.
 *  One that could not be read now is tried again the next time, three times at most. `o.from`, `o.pw`: one asked for from Settings, and its password */
async function googleBring(o = {}) {
  let q = null; try { q = JSON.parse(localStorage.getItem('eodb-bring')); } catch (e) { /* none */ }
  if (!q || !window.ENGINE || UNSAVED || ENGINE.mirror || ENGINE.rootPub !== q.root) return;
  const g = ENGINE.google && ENGINE.google(); if (!g || !googleSame(g.address, q.account)) { localStorage.removeItem('eodb-bring'); return; }   // signed into another account since: not this one's to bring
  const B = await waitBoot(), O = window.EODB_GOOGLE_ONE, sum = {}, list = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } }, theirs = new Set(list('eodb-theirs')), brought = new Set(list('eodb-brought')), declined = new Set(list('eodb-declined'));
  const known = googleMap('eodb-space-account'), tries = q.tries || {}, keep = [], left = { locked: 0, later: 0 };
  if (ENGINE.syncOnce) await Promise.race([ENGINE.syncOnce().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);   // what another device brought already is seen first
  for (const n of q.from || []) {
    if (n === window.__SPACE || brought.has(n) || theirs.has(n) || (declined.has(n) && !o.from)) continue;
    const mode = await B.keymodeFor(n); if (mode == null || mode === 'lost') continue;
    const pw = mode === 'passphrase' ? (o.pw || await window.EODB_STAY?.take(n)) : null; if (mode === 'passphrase' && !pw) { left.locked++; continue; }
    let S = null;
    try {
      S = await B.readSpace(n, pw || undefined); googleNote('eodb-space-roots', n, S.rootPub); const was = O.accountOf(S); if (was) googleBind(S.rootPub, was);
      if (S.rootPub === ENGINE.rootPub) brought.add(n);   // another copy of this same one
      else { let who = O.whose(S, q.roots || [], { account: q.account, known });
        if (who === 'ask') { if (o.from || confirm('Bring \u201c' + n + '\u201d into your Google Foldbase? Only if you made it.')) { who = 'own'; declined.delete(n); } else declined.add(n); }   // "Bring in", pressed by name, is the yes
        if (who === 'theirs') theirs.add(n);
        else if (who === 'own') { const c = await O.bringIn(ENGINE, S, { uid }); O.addCounts(sum, c); googleBind(S.rootPub, q.account); if (!c.big && !c.away) brought.add(n); }   // anything left behind keeps it listed in Settings
      }
    } catch (e) { console.warn('not brought in:', e && e.message || e); tries[n] = (tries[n] || 0) + 1; if (tries[n] < 3) { keep.push(n); left.later++; } else left.locked++; }
    finally { if (S) S.close(); }
  }
  localStorage.setItem('eodb-theirs', JSON.stringify([...theirs])); localStorage.setItem('eodb-brought', JSON.stringify([...brought])); localStorage.setItem('eodb-declined', JSON.stringify([...declined]));
  if (keep.length) localStorage.setItem('eodb-bring', JSON.stringify({ ...q, from: keep, tries })); else localStorage.removeItem('eodb-bring');
  refreshLog(); D = fold(); const line = O.broughtLine(sum, left); if (line) setTimeout(() => alert(line), 0);
}
/** Settings offers "Bring into this one" when signed in to Google, and not for one kept in another Google account */
function googleCanBring(n) {
  const g = window.ENGINE && ENGINE.google && ENGINE.google(); if (!g) return false;
  const root = googleMap('eodb-space-roots')[n], at = root && googleMap('eodb-space-account')[root]; return !at || googleSame(at, g.address);
}
/** Settings, "Bring in": one of this device's own, into the account's Foldbase now */
async function googleBringOne(n) {
  const g = ENGINE.google && ENGINE.google(); if (!g) return alert('Sign in with Google first.');
  const B = await waitBoot(), locked = (await B.keymodeFor(n)) === 'passphrase', pw = locked ? await askSecret('Its password.', false) : null; if (locked && !pw) return;
  localStorage.setItem('eodb-bring', JSON.stringify({ account: g.address, root: ENGINE.rootPub, roots: [], from: [n] }));
  await bringPending({ from: [n], pw: pw || undefined }); render();
}
async function googleAgain() {
  const g = ENGINE.google(); if (!g) return googleSet(); if (g.oauth) return googleOAuthSet(); const s = await googleAsk({ address: g.address, title: 'Sign in again' }); if (!s) return; s.car.close();
  await Promise.race([ENGINE.setGoogle({ ...g, pass: s.pass }, DEFAULT_ROUTES), new Promise((r) => setTimeout(r, 15000))]); localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: g.address, pass: s.pass })); gmailForget(); render(); googleKeyPickup();
}
/** the way in, locked with this password. The key changes too: a link read while it was open, or under an older password, must not go on working */
async function googleRelock(lock) {
  const g = ENGINE.google && ENGINE.google(); if (!g || ENGINE.role === 'guest' || !await ENGINE.keptGoogle()) return;
  const way = await googleKeep({ ...g, lock }); await ENGINE.rotateKeys(); await turnCheck(); if (way.left) alert(way.left);
}
/** a way in from before opens with Google alone. Said once a sitting, on the device that can lock it, until it is */
async function googleOpenWay() {
  if (!window.ENGINE || UNSAVED || FRAMED || ENGINE.role === 'guest' || ENGINE.mirror || !ENGINE.google || !ENGINE.google() || sessionStorage.getItem('eodb-google-openway')) return;
  const k = await ENGINE.keptGoogle(); if (!k || k.lock) return; sessionStorage.setItem('eodb-google-openway', '1');
  const yes = await googleCard(googleHead('Google alone opens your Foldbase') + '<p class="note">Lock it with a Foldbase password. A new device will need both.</p><button class="b p wide" id="gkyes">Make a password</button><button class="b wide u-mt8" data-x>Later</button>', (q, done) => { q('#gkyes').onclick = () => done(true); });
  if (!yes) return; try { const t = await foldbasePassword(); if (t) { await googleRelock(t); snack('Locked'); render(); } } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); }
}
async function googleOut() {
  if (!confirm('Sign this device out of Google? What is kept there stays there. To end the app password itself, remove it at Google.')) return;
  gmailKeptClear(); localStorage.removeItem('eodb-gmail-app'); sessionStorage.removeItem('eodb-google-token'); if (ENGINE.google && ENGINE.google()) await ENGINE.dropGoogle(); gmailForget(); if (typeof GMAIL !== 'undefined') GMAIL.address = ''; U.mid = null; refreshLog(); D = fold(); render();
}

/* ---- their own Google app key on their other devices (google-key.mjs): a code from a device that has it, or their own mailbox. The desktop app holds its key in the main process ---- */
const GKEY = { handoff: null, app: null, asked: false, looked: '' };
const gkeyDesk = () => (window.foldbaseHost && window.foldbaseHost.gmail && window.foldbaseHost.gmail.key ? window.foldbaseHost.gmail : null);
const gkeyHere = () => !!window.EODB_GKEY && (!window.foldbaseHost || !!gkeyDesk()) && !guard('private');
/** where a code's drop waits: a copy somebody hosts themself uses its own relay, every other the hosted one */
const gkeyRelay = () => window.EODB_KEY_RELAY || (!window.EODB_SHELL && !onThisComputer() && /^https?:$/.test(location.protocol) && !HOSTED.includes(location.origin) ? relayAt(location.origin) : window.EODB_GKEY.KEY_RELAY);   // regex-ok: an address's scheme
function gkeyHandoff() {
  return (GKEY.handoff ||= window.EODB_GKEY.keyHandoff({
    relay: gkeyRelay(),
    held: async () => {
      const held = (window.EODB_GKEY_HELD ||= await window.EODB_GKEY_BOX.load()), id = localStorage.getItem('eodb-gmail-client') || '';
      const came = (c) => (localStorage.getItem('eodb-gkey-came') === c.clientId ? { ...c, came: true } : c);
      if (held && (!id || held.clientId === id)) return came(held);
      return came({ clientId: id, clientSecret: localStorage.getItem('eodb-gmail-secret') || '' });   // where the Android app kept it before
    },
    keep: gkeyKeep,
    drop: async () => { window.EODB_GKEY_HELD = null; for (const k of ['eodb-gmail-client', 'eodb-gmail-secret']) localStorage.removeItem(k); const uri = gdriveUri(); if (uri) window.EODB_GDRIVE.forgetToken(gdriveIdOf(uri)); await window.EODB_GKEY_BOX.clear(); },
  }));
}
/** the key at rest in this browser. Held in memory before anything is waited for: a sign-in starts from the same tap */
async function gkeyKeep(k, came = false) {
  if (came) localStorage.setItem('eodb-gkey-came', k.clientId); else localStorage.removeItem('eodb-gkey-came');
  window.EODB_GKEY_HELD = { clientId: k.clientId, clientSecret: k.clientSecret };
  localStorage.setItem('eodb-gmail-client', k.clientId); localStorage.removeItem('eodb-gmail-secret');
  await window.EODB_GKEY_BOX.save(k);
}
async function gkeyDo(act, more = {}) {
  const desk = gkeyDesk();
  if (!desk) return window.EODB_GKEY.runKey(gkeyHandoff(), { ...more, do: act }, (signIn) => window.EODB_GOOGLE.googleShelf(signIn));
  const r = await desk.key({ ...more, do: act }); if (!r) throw new Error('The app did not answer.'); if (r.error) throw new Error(r.error); return r;
}
/** the app password this device is signed in with, where the mailbox can be reached from here; else nothing */
const gkeyMail = () => {
  if (!(gkeyDesk() || window.EODB_PIPE_WIDE)) return {};
  const a = gmailApp(); if (a) return { address: a.address, pass: a.pass };
  const g = window.ENGINE && ENGINE.google ? ENGINE.google() : null; return g && g.oauth ? { address: g.address, oauth: true } : {};
};
/** signed in to the mailbox: take the key the mailbox has, or file this device's where it has none. Once for each sign-in in a sitting */
async function googleKeyPickup() {
  const m = gkeyMail(); if (!gkeyHere() || !m.address || GKEY.looked === m.address + m.pass) return; GKEY.looked = m.address + m.pass;
  try {
    const r = await gkeyDo('mail', m);
    if (r.found && !r.same) return googleKeyConfirm(r, r.was || r.newSecret ? 'Your Gmail has a different key.' : 'It is in your Gmail.');
    if (!r.found) await gkeyDo('publish', m);
  } catch (e) { GKEY.looked = ''; console.warn('Google key:', (e && e.message) || e); }
}
/** the person just set a key up here: file it, in the place of an older one */
async function googleKeyPublish() {
  GKEY.asked = false; const m = gkeyMail(); if (!gkeyHere() || !m.address) return;
  try { await gkeyDo('publish', { ...m, fresh: true }); } catch (e) { console.warn('Google key:', (e && e.message) || e); }
}
function googleKeyGot(app) {
  GKEY.asked = false;
  return googleCard(googleHead(app + ' is on this device') + '<button class="b p wide" id="gkin">Sign in with Google</button>', (q, done) => {
    q('#gkin').onclick = () => { done(true); if (gdriveHere()) gdriveConnect(); else gmailSignIn(); };
  });
}
/** a key that came: said in words, and kept only on a yes */
async function googleKeyConfirm(r, why) {
  const yes = await googleCard(googleHead('Use ' + r.app + '?') + '<p class="note">' + esc(why) + '</p>' + (r.was ? '<div class="alert">It replaces ' + esc(r.was) + '.</div>' : r.newSecret ? '<div class="alert">Same app, new secret.</div>' : '') +
    '<p class="note">Only if you made this link yourself on your own device. ' + esc(r.app) + ' can be given your mail.</p><button class="b wide" id="gkyes">' + (r.was || r.newSecret ? 'Replace' : 'Use it') + '</button><button class="b p wide u-mt8" data-x>No</button>', (q, done) => { q('#gkyes').onclick = () => done(true); });
  if (!yes) return gkeyDo('refuse').catch(() => {});
  try { const got = await gkeyDo('accept'); render(); return googleKeyGot(got.app); } catch (e) { alert('Not kept: ' + ((e && e.message) || e)); }
}
/** the device that has it shows a code */
async function googleKeyGive() {
  let r; try { r = await gkeyDo('give'); } catch (e) { return alert((e && e.message) || e); }
  return googleCard(googleHead('Your other device') + '<p class="note">There: Settings, Sign in with, Google app, Get key. Scan or paste this. Good once, for ten minutes.</p><img id="gkqr" alt="Key code" style="width:100%;max-width:280px;display:block;margin:0 auto;background:#fff">' +
    '<input id="gkcode" class="txt mono u-mt8" readonly value="' + esc(r.code) + '" onclick="this.select()"><button class="b wide u-mt8" id="gkcopy">Copy</button><p class="note">' + esc(r.app) + '</p>', async (q) => {
    q('#gkcopy').onclick = () => navigator.clipboard.writeText(r.code).then(() => snack('Copied'), () => snack('Select the code and copy it'));
    try { q('#gkqr').src = await qrFor(r.code); } catch (e) { q('#gkqr')?.remove(); }
  });
}
/** the device that has none takes one: the person opened this screen, and types or scans what their other device shows. Nothing else ever puts a code here */
async function googleKeyTake() {
  let cam = null;
  const got = await googleCard(googleHead('Get your Google key') + '<p class="note">On the device that has it: Settings, Sign in with, Google app, Other device. Only use a code your own device is showing now, never one sent to you.</p>' +
    (window.EODB_SCAN && window.EODB_SCAN.canScan() ? '<video id="gkvideo" playsinline muted hidden style="width:100%"></video><button class="b wide" id="gkscan">Scan</button>' : '') +
    '<input id="gkcode" class="txt mono u-mt8" placeholder="FBK1." aria-label="Key code" autocomplete="off" autocapitalize="off"><div id="gksay" class="note u-mt8" role="status"></div><button class="b p wide u-mt8" id="gkgo">Continue</button>', (q, done) => {
    let busy = false;
    const go = async (text) => {
      if (busy) return; busy = true; q('#gksay').textContent = 'Getting it\u2026';
      try { done(await gkeyDo('take', { code: text })); } catch (e) { busy = false; if (q('#gksay')) q('#gksay').textContent = String((e && e.message) || e); }
    };
    q('#gkgo').onclick = () => go(q('#gkcode').value);
    const scan = q('#gkscan'); if (scan) scan.onclick = async () => {
      const video = q('#gkvideo'); video.hidden = false; scan.hidden = true;
      try { cam = await window.EODB_SCAN.startScan(video, async (text) => { if (!text.trim().startsWith(window.EODB_GKEY.PREFIX)) return false; go(text); return true; }); } catch (e) { video.hidden = true; q('#gksay').textContent = 'No camera. Paste the code.'; }
    };
  });
  if (cam) cam.stop();
  if (got) return googleKeyConfirm(got, 'From your other device.');
}
async function googleKeyRemove() {
  if (!confirm('Remove the Google key from this device and from your Gmail? Your other devices keep theirs.')) return;
  try { const r = await gkeyDo('remove', gkeyMail()); if (r.left) alert('Removed here, but not from your Gmail: ' + r.left); } catch (e) { alert('Not removed: ' + ((e && e.message) || e)); }
  GKEY.asked = false; render();
}
function vGoogleKey() {
  if (!gkeyHere()) return '';
  if (!GKEY.asked) { GKEY.asked = true; gkeyDo('have').then((r) => { const was = GKEY.app; GKEY.app = r.app || ''; if (was !== GKEY.app) render(); }, () => {}); googleKeyPickup(); }
  return '<div class="mrow">' + ic('key') + '<span><b>Google app</b><div class="note">' + esc(GKEY.app || 'Your own, for Sign in with Google.') + '</div></span>' +
    (GKEY.app ? '<button class="b" onclick="googleKeyGive()">Other device</button><button class="b g" onclick="googleKeyRemove()">Remove</button>' : '<button class="b" onclick="googleKeyTake()">Get key</button>') + '</div>';
}
/** the code on the screen is for linking a device: the key waits beside it. A failure leaves the link as it is */
async function googleKeyRide(code, relay) { if (!gkeyHere()) return; try { await gkeyDo('ride', { code, relay }); } catch (e) { console.warn('Google key:', (e && e.message) || e); } }
/** this device was just linked by a code, and a key came with it */
async function googleLinkKey() {
  const text = sessionStorage.getItem('eodb-link-key'); if (!text || !gkeyHere()) return; sessionStorage.removeItem('eodb-link-key');
  try { const r = await gkeyDo('offered', { text }); if (r.app) await googleKeyConfirm(r, 'It came with the link from your other device.'); } catch (e) { console.warn('Google key:', (e && e.message) || e); }
}

/* FOLDBASE.HTML IN THEIR DRIVE (drive-html.mjs): the app and their data in one file, opened with a code that is not in it. Kept current after a change, not on every one */
const DHTML = { busy: false, said: '' };
const dhtmlName = () => 'eodb-drive-html:' + (ENGINE.rootPub || '');
const dhtmlState = () => { try { return JSON.parse(localStorage.getItem(dhtmlName())); } catch { return null; } };
const dhtmlBox = () => (window.EODB_DHTML_BOX ||= window.EODB_GKEY.deviceBox({ name: 'foldbase-drive-html:' + (ENGINE.rootPub || ''), valid: (k) => !!k && typeof k.code === 'string', pick: (k) => ({ code: k.code }) }));
const dhtmlDesk = () => (window.foldbaseHost && window.foldbaseHost.gmail && window.foldbaseHost.gmail.html) || null;
/** the browser's sign-in token, while it lasts */
function dhtmlToken() { try { const t = JSON.parse(sessionStorage.getItem('eodb-google-token')); return t && t.until > Date.now() ? t.token : ''; } catch { return ''; } }
function vDriveHtml() {
  const s = dhtmlState(), row = (note, buttons) => '<div class="mrow">' + ic('file') + '<span><b>Foldbase.html in Drive</b><div class="note" id="dhtmlsaid">' + note + '</div></span>' + buttons + '</div>';
  if (!s) return row(esc(DHTML.said || 'One file in your Drive that opens with a code.'), '<button class="b" onclick="driveHtmlStart()">Keep it there</button>');
  const size = s.size ? (s.size / 1048576).toFixed(1) + ' MB, ' + new Date(s.at).toLocaleString() : '';
  return row(esc(DHTML.said || size) + (s.left && s.left.length ? '<br>Too big, not in it: ' + esc(s.left.slice(0, 8).join(', ')) : ''), '<button class="b" onclick="driveHtmlCode()">Show code</button><button class="b" onclick="driveHtmlSend()">Update now</button><button class="b g" onclick="driveHtmlStop()">Stop</button>');
}
/** the version of the app these files are, as the host says it (versions.mjs); '' when it does not say */
const dhtmlApp = () => fetch('./version.json', { cache: 'no-store' }).then((r) => r.json()).then((v) => String(v.sha || '')).catch(() => '');
/** put the file together and send it: throws, saying why */
async function driveHtmlWrite(code) {
  const M = await import('./portable/open.mjs'), D = await import('./drive-html.mjs'), before = dhtmlState();
  const make = (noFiles) => M.makePhr(ENGINE, { key: code, routes: DEFAULT_ROUTES, noFiles });
  let made = await make(false); if (made.bytes.length > D.MAX_DATA) made = await make(true);
  if (made.bytes.length > D.MAX_DATA) throw new Error('Too big for one file (' + (made.bytes.length / 1048576).toFixed(0) + ' MB of ' + D.MAX_DATA / 1048576 + '). Not updated.');
  const app = await dhtmlApp(), bytes = D.withData(await M.appBytes(), made.bytes), at = ENGINE.view().length;
  let id;
  if (dhtmlDesk()) { const r = await dhtmlDesk()({ bytes, id: before && before.id }); if (!r || r.error) throw new Error((r && r.error) || 'The app did not answer.'); id = r.value.id; }
  else { if (!dhtmlToken()) throw new Error('Sign in to Google again to update it.'); id = await D.driveFile({ token: dhtmlToken, ...(gmailAt().drive ? { api: gmailAt().drive } : {}) }).write(bytes, before && before.id); }
  localStorage.setItem(dhtmlName(), JSON.stringify({ id, saved: at, app, at: Date.now(), size: bytes.length, left: [...made.leftOut, ...made.missing].map((f) => f.name) }));
}
async function driveHtmlRun(code) {
  if (DHTML.busy) return; DHTML.busy = true; DHTML.said = 'Sending\u2026'; render();
  try { await driveHtmlWrite(code); DHTML.said = ''; } catch (e) { DHTML.said = String((e && e.message) || e); } finally { DHTML.busy = false; refreshLog(); D = fold(); render(); }
}
async function driveHtmlStart() {
  if (UNSAVED && !await keepNow()) return;
  const kept = await dhtmlBox().load(), code = (kept && kept.code) || window.EODB_RECOVERY.newRecoveryKey();
  await dhtmlBox().save({ code });
  await driveHtmlRun(code);
  if (dhtmlState()) await driveHtmlCode();
}
async function driveHtmlSend() { const k = await dhtmlBox().load(); if (!k) return driveHtmlStart(); await driveHtmlRun(k.code); }
async function driveHtmlCode() {
  const k = await dhtmlBox().load(); if (!k) return;
  openSheet(sheetHead('Code for Foldbase.html') + '<p class="note">Write it down. The file opens only with it.</p>' + handBox('dhtmlcode', k.code, true) + '<div class="u-mt6">' + handCopy('dhtmlcode') + '</div>');
}
function driveHtmlStop() { localStorage.removeItem(dhtmlName()); DHTML.said = 'Not updated any more. The file is still in your Drive.'; render(); }
/** looked at once a minute: a change is sent once the last upload is old enough */
if (typeof setInterval === 'function') setInterval(async () => {
  try {
    if (typeof ENGINE === 'undefined' || !ENGINE || DHTML.busy || window.EODB_PORTABLE) return;
    const s = dhtmlState(); if (!s || (!dhtmlDesk() && !dhtmlToken())) return;
    const D = await import('./drive-html.mjs');
    if (D.due(s, { entries: ENGINE.view().length, app: await dhtmlApp(), at: Date.now() }, DHTML.tried || 0)) { DHTML.tried = Date.now(); await driveHtmlSend(); }
  } catch (e) { console.warn('Foldbase.html:', (e && e.message) || e); }
}, 60000);
