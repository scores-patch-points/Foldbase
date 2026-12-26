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
const googleWhen = (s) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
/** which one: { open: entry }, { start: true, name, lock }, or null. `mine`: this Foldbase is being kept, so nothing else is offered to open */
function googlePick(ways, { mine = false, name = '' } = {}) {
  const list = mine ? [] : ways.open, locked = mine ? 0 : ways.locked.length, any = list.length + locked > 0;
  return googleCard(googleHead(mine ? 'Keep this Foldbase in Google' : any ? 'Open or start' : 'Start your Foldbase') +
    list.map((e, i) => '<button class="b wide gkway" data-i="' + i + '">' + ic('database') + '<span><b>' + esc(e.label || 'A Foldbase') + '</b><small class="note">' + esc([e.by, googleWhen(e.saved)].filter(Boolean).join(', ')) + '</small></span></button>').join('') +
    (locked ? '<button class="b wide gkway" id="gklocked">' + ic('lock') + '<span><b>Open with a password</b><small class="note">' + locked + (locked === 1 ? ' is' : ' are') + ' locked</small></span></button>' : '') +
    (any ? '<div class="gt u-mt14">START MY OWN</div>' : '') +
    '<input id="gkname" class="txt" placeholder="Name" aria-label="Name" maxlength="60" value="' + esc(name) + '">' +
    '<label class="mrow" style="cursor:pointer"><input type="checkbox" id="gkonly"><span>Only I can open it</span></label>' +
    '<input id="gkpw" class="txt" type="password" autocomplete="new-password" placeholder="Extra password (' + KEEP_MIN + ' or more characters)" aria-label="Extra password" hidden>' +
    '<p class="note" id="gkwho"></p><div id="gksay" class="note" role="status"></div><button class="b ' + (any ? '' : 'p ') + 'wide" id="gkstart">' + (mine ? 'Keep it' : 'Start') + '</button>', (q, done, o) => {
    const say = (t) => { q('#gksay').textContent = t; }, who = () => { const on = q('#gkonly').checked; q('#gkpw').hidden = !on; q('#gkwho').textContent = on ? 'A new device needs this password. If you lose it, nobody can get it back.' : 'Anyone who can open this mailbox can open it. So can Google.'; if (on) q('#gkpw').focus(); };
    who(); q('#gkonly').onchange = who;
    o.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => done({ open: list[+b.dataset.i] }); });
    if (locked) q('#gklocked').onclick = async () => { const pw = await askSecret('Its extra password. It is checked on this device.', false); if (!pw) return; say('Opening\u2026'); const got = await window.EODB_GOOGLE.unlockWays(ways.locked, pw, { sameAs: googleRoot });
      if (!got.length) return say('That password did not open anything here.'); const e = got.length === 1 ? got[0] : got[+(await askPick('Which one?', got.map((x, i) => [String(i), x.label || 'A Foldbase']), 'database') || -1)]; if (e) done({ open: e }); };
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
    googleKeyPickup();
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
  await Promise.race([ENGINE.setGoogle({ ...g, pass: s.pass }, DEFAULT_ROUTES), new Promise((r) => setTimeout(r, 15000))]); localStorage.setItem('eodb-gmail-app', JSON.stringify({ address: g.address, pass: s.pass })); gmailForget(); render(); googleKeyPickup();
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
      if (held && (!id || held.clientId === id)) return held;
      return { clientId: id, clientSecret: localStorage.getItem('eodb-gmail-secret') || '' };   // where the Android app kept it before
    },
    keep: gkeyKeep,
    drop: async () => { window.EODB_GKEY_HELD = null; for (const k of ['eodb-gmail-client', 'eodb-gmail-secret']) localStorage.removeItem(k); const uri = gdriveUri(); if (uri) window.EODB_GDRIVE.forgetToken(gdriveIdOf(uri)); await window.EODB_GKEY_BOX.clear(); },
  }));
}
/** the key at rest in this browser. Held in memory before anything is waited for: a sign-in starts from the same tap */
async function gkeyKeep(k) {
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
const gkeyMail = () => { const a = (gkeyDesk() || window.EODB_PIPE_WIDE) ? gmailApp() : null; return a ? { address: a.address, pass: a.pass } : {}; };
/** signed in with an app password: take the key the mailbox has, or file this device's where it has none. Once for each sign-in in a sitting */
async function googleKeyPickup() {
  const m = gkeyMail(); if (!gkeyHere() || !m.address || GKEY.looked === m.address + m.pass) return; GKEY.looked = m.address + m.pass;
  try {
    const r = await gkeyDo('mail', m);
    if (r.kept) { GKEY.asked = false; return googleKeyGot(r.app); }
    if (r.found && !r.same) return googleKeyConfirm(r, 'Your Gmail has a different key.');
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
    '<p class="note">Say yes only if it is yours: that app can be given your mail.</p><button class="b wide" id="gkyes">' + (r.was || r.newSecret ? 'Replace' : 'Use it') + '</button><button class="b p wide u-mt8" data-x>No</button>', (q, done) => { q('#gkyes').onclick = () => done(true); });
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
