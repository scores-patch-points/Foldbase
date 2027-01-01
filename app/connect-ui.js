// connect-ui.js: the screens of "connect, then merge" (connect.mjs holds the steps, CONNECT-MERGE-2026-12-26.md the reasons). A code connects two devices and gives nothing; after that a person shares chosen things,
// or says "This is mine too" and types the Foldbase password. One tab at a time holds the links of a Foldbase (a lock of the browser's own): two would answer the same step twice.
'use strict';
const CX = { C: null, of: null, busy: null, free: null, turn: 0, tick: false, sheet: null, pick: null };
const CN_LOOK = 20_000;   // typed gap: how often the links are looked at while nothing is being done with them
const cxMay = () => !!window.EODB_CONNECT && !!window.ENGINE && !UNSAVED && !ENGINE.mirror && !privatePocket();
/** the browser's lock for this Foldbase's links. `take`: the person is doing something here, so another tab lets go */
function cxLock(root, take) {
  if (!navigator.locks) return Promise.resolve(true);
  const mine = ++CX.turn;
  return new Promise((ok) => {
    navigator.locks.request('foldbase-connect:' + root, take ? { steal: true } : { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise((r) => { CX.free = r; }) : null; })
      .catch(() => { ok(false); if (CX.turn === mine) cxShut(); });   // another tab took it
  });
}
function cxShut() { const C = CX.C; CX.C = null; CX.of = null; if (C) C.close(); if (CX.F) { CX.F.close(); CX.F = null; } if (CX.free) { CX.free(); CX.free = null; } }
/** the links of the open Foldbase, or null where another tab holds them */
async function connections(take = false) {
  if (CX.busy) { await CX.busy.catch(() => {}); return connections(take); }
  if (CX.C && CX.of === ENGINE) return CX.C;
  if (!cxMay()) return null;
  CX.busy = (async () => {
    cxShut(); const E = ENGINE, B = await waitBoot(); if (!await cxLock(E.rootPub, take)) return null;
    const C = EODB_CONNECT.makeConnect({ main: E, openLink: B.openLink, dropLink: B.dropLink, routes: phoneWays(), extra: cxExtra, people: cxPeople, keep: { get: () => E.heldNote('connect'), set: (v) => E.holdNote('connect', v) }, onChange: () => { if (CX.C === C && (U.sel === 'shared' || U.sel === 'net')) render(); } });
    await C.load(); CX.F = await foldersFor(E, B); CX.C = C; CX.of = E; C.list().forEach((r) => cxListen(C, r.id)); return C;
  })();
  try { return await CX.busy; } finally { CX.busy = null; }
}
/* ---- a person: one talk in Messages and one link, whichever came first (pairs.mjs, connect.mjs) ---- */
const cxMe = () => val('cxme') || myName();
const cxPeople = { propose: async (x) => (await pairsNow()).propose({ ...x, me: cxMe() }), join: async (t, x) => (await pairsNow()).join(t, { ...x, me: cxMe() }), learn: async (id, t) => (await pairsNow()).learn(id, t), drop: async (id) => (await pairsNow()).drop(id) };
/** the ways in that came over talks */
/** `asked`: the talk a person pressed something in. Somebody met on the public list and not checked opens no line to this device by themselves */
async function cxFromTalks(P, asked = '') { for (const p of P.list().pairs) if (p.links.length && !p.blocked && (!p.found || p.checked || p.id === asked)) { const C = await connections(); if (!C) return; const r = await C.fromPair(p.id, p.links, await P.ownBits(p.id, 'link')).catch((e) => { console.warn('connection:', (e && e.message) || e); return null; }); if (r) cxListen(C, r.id); } }
/** what is shared with somebody in Messages; the link is made the first time */
async function cxWith(pair) {
  try {
    const P = await pairsNow(), p = P.list().pairs.find((x) => x.id === pair), C = await connections(true); if (!p || !C) return;
    if (!C.ofPair(pair) && p.found) await cxFromTalks(P, pair);
    if (!C.ofPair(pair)) cxSheet(p.name, '<div class="note" role="status">Opening\u2026</div>');
    const r = await C.forPair(pair, { send: (card) => P.send(pair, 'I shared something with you. Update Foldbase to see it.', card), after: Math.max(0, ...p.links.map((m) => m.card.n)) }); cxListen(C, r.id); cxOpen(r.id);   // the words are for a copy too old to know what this is
  } catch (e) { cxFail(e); }
}
async function cxDrop(pair) { const C = await connections(true), r = C && C.ofPair(pair); if (r) await C.disconnect(r.id); }
/** "Just connect": it is a person */
async function cxPerson(id) {
  const name = val('cxme'); if (name) keepMyName(name);
  try { const C = await connections(true), pair = await C.befriend(id); talksNow(); closeM(); MSG.open = { via: 'pair', id: pair }; MSG.at = 0; goSection('messages'); }
  catch (e) { if (e && e.code === 'shared') { closeM(); return goSection('shared'); } cxFail(e); }   // other people read this Foldbase: it keeps no talks, and the connection stands
}
const cxNameBox = () => (myName() ? '' : '<input class="txt u-mt8" style="width:100%" id="cxme" placeholder="Your name" aria-label="Your name" autocomplete="off" onchange="keepMyName(this.value.trim())">');
const cxListen = (C, id, look = false) => C.onAsk(id, (ask) => cxAsked(C, id, ask), { look });
async function cxTick() {
  if (CX.tick || !cxMay()) return; CX.tick = true;
  try { const C = await connections(); if (C) { const was = new Set(C.list().map((r) => r.id)); await Promise.all([C.tend(), CX.F && CX.F.tend()]); for (const r of C.list()) if (!was.has(r.id)) cxListen(C, r.id); } } catch (e) { console.warn('connections:', (e && e.message) || e); } finally { CX.tick = false; }
}
if (!window.EODB_CN_TIMER) window.EODB_CN_TIMER = setInterval(cxTick, CN_LOOK);
/** the person's own Google key goes to their merged device, left on the relay under a code only that device is told */
async function cxExtra() {
  if (typeof googleKeyRide !== 'function' || !gkeyHere()) return null; const base = phoneBase(); if (!base) return null;
  const relay = relayAt(new URL(base).origin), code = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  await googleKeyRide(code, relay); return { code, relay };
}

/* ---- one sheet, drawn again as things go on ---- */
const cxHead = (t) => '<div class="fh u-mb10"><h2>' + esc(t) + '</h2><button class="b g u-push" type="button" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>';
function cxSheet(title, html, onclose = null) { window.KEEP_CLOSE = null; openSheet('<div id="cxsheet">' + cxHead(title) + html + '</div>'); window.KEEP_CLOSE = onclose; }
const cxWide = (label, call, main) => '<button class="b' + (main ? ' p' : '') + ' wide u-mt8" type="button" style="width:100%;min-height:46px;justify-content:center" onclick="' + call + '">' + label + '</button>';
const cxFail = (e) => cxSheet('It did not work', '<div class="note">' + esc((e && e.message) || e) + '</div>' + cxWide('Close', 'closeM()'));
const cxFigures = (n) => '<div class="mono" id="cxnumber" aria-label="' + esc([...n].join(' ')) + '" style="font-size:34px;text-align:center;letter-spacing:4px;margin:12px 0">' + esc(n.slice(0, 3) + ' ' + n.slice(3)) + '</div>';

/** the look of everything about one's own device, so it is never taken for talking to someone */
const mineBand = () => '<div class="mineband">' + ic('device-mobile') + '<b>My device</b><span>Gets everything</span></div>';
/** the device that showed the code: somebody scanned it */
function cxCame(id) {
  if (CX.C) cxListen(CX.C, id, true);
  cxSheet('Connected', mineBand() + '<div class="note" id="cxsaid">Nothing is shared yet. On your other device, press \u201cThis is mine too\u201d.</div>' + cxWide('Done', 'closeM()'));
}
/** the device that scanned it */
function cxChoose(id) {
  cxSheet('Add this device?', mineBand() + '<div class="note" id="cxsaid">Only if the other screen is yours. It asks for that Foldbase\u2019s password.</div>' + cxWide('This is mine too', "cxMerge('" + id + "')", true) + cxWide('Not my device', "cxNotMine('" + id + "')"));
}
/** a choice already made, or this tab closed: do not show the choose sheet again on a reload */
function cxChooseClear() { try { localStorage.removeItem('eodb-choose'); sessionStorage.removeItem('eodb-choose'); } catch (e) { /* this browser only */ } }
/** a device code that reached somebody else: said plainly, and nothing goes on without another press */
function cxNotMine(id) {
  cxChooseClear();
  cxSheet('That was a device code', '<div class="note" id="cxsaid">It is for someone\u2019s own devices. To chat, ask them to use Connect with a user.</div>' + cxNameBox() + cxWide('Disconnect', "cxLeave('" + id + "')", true) + cxWide('Chat only', "cxPerson('" + id + "')"));
}
async function cxLeave(id) { cxChooseClear(); try { const C = await connections(true); await C.disconnect(id); closeM(); render(); } catch (e) { cxFail(e); } }
/** a code came: from the address, a paste or the camera. This device keeps its own Foldbase; the code opens a mailbox beside it */
async function cxTake(text, via, from) {
  if (typeof GATE !== 'undefined' && GATE) { GATE.leave(); await new Promise((r) => setTimeout(r, 0)); }
  const wait = (t) => cxSheet('Connecting\u2026', '<div class="note" id="cxsaid" role="status">' + esc(t) + '</div>');
  wait('Keep Foldbase open on both.');
  const slow = typeof setTimeout === 'function' ? setTimeout(() => { const e = document.getElementById('cxsaid'); if (e && document.getElementById('cxsheet')) e.textContent = 'Still connecting… This can take a little while. Keep Foldbase open on both.'; }, 15000) : 0;
  const clearSlow = () => { try { if (slow && typeof clearTimeout === 'function') clearTimeout(slow); } catch (e) { /* none */ } };
  try {
    if (UNSAVED && !await keepNow()) { clearSlow(); return closeM(); }
    const B = await waitBoot(), i = EODB_BESIDE.readInvite(text);
    if (!i || !cxIsLink(B.spaceOf(i.link))) throw new Error('This code is from an older Foldbase. Update Foldbase on the other device, then make a new code.');
    try { if (typeof choosePhoneWays === 'function') await choosePhoneWays(); if (CX.C && CX.of === ENGINE) cxShut(); } catch (e) { /* the usual routes */ }
    const C = await connections(true); if (!C) throw new Error('Connect from your own Foldbase, not from here.');
    const r = await C.take(text, { shown: async (reply, o) => {
      if (via) { try { await EODB_LINK.offerReply(via, reply, pairRelays(from || location.origin)); return; } catch (e) { /* it could not be sent back, so it is shown, to be scanned */ } }
      if (o && o.in) return;
      BESIDE_REPLY = reply; openSheet(EODB_NETUI.besideShowHtml({ esc, ic }));
      const img = document.getElementById('besideqr2'); if (img) img.src = await qrFor(reply);
    } });
    clearSlow(); cxListen(C, r.id); cxChoose(r.id);
    try { localStorage.removeItem('eodb-arrived'); sessionStorage.removeItem('eodb-arrived'); localStorage.setItem('eodb-choose', JSON.stringify({ id: r.id, at: Date.now() })); } catch (e) { /* this browser only */ }
  } catch (e) { clearSlow(); cxFail(e); }
}
const cxIsLink = (name) => /^link-[0-9a-f]{16}$/.test(String(name || ''));   // regex-ok: our own name for a link's store

/* ---- "This is mine too" ---- */
/** what the person typed, or null when they stopped */
function cxTyped({ wrong, left }) {
  return new Promise((done) => {
    cxSheet('Its Foldbase password', '<form id="cxpwform" autocomplete="off"><div class="note u-mb8">' + (wrong ? '<b>That is not it.</b> ' + (left > 0 ? left + (left === 1 ? ' try' : ' tries') + ' left. ' : '') : '') + 'It stays on this device.</div><input id="cxpw" class="txt" type="password" aria-label="Foldbase password" autocomplete="off" style="width:100%"><button class="b p u-mt10" type="submit" style="width:100%;min-height:46px;justify-content:center">Continue</button></form>', () => done(null));
    document.getElementById('cxpwform').onsubmit = (e) => { e.preventDefault(); const v = document.getElementById('cxpw').value; if (!v) return; window.KEEP_CLOSE = null; cxSheet('Checking\u2026', '<div class="note">Keep Foldbase open on both.</div>'); done(v); };
    focusId('cxpw');
  });
}
async function cxMerge(id) {
  cxChooseClear();
  const key = '<div class="u-mt10"><button class="b g" type="button" onclick="cxByKey(\'' + id + '\')">Use the recovery key instead</button></div>'; let pw = '';
  try {
    const C = await connections(true); cxSheet('This is mine too', '<div class="note" role="status">Waiting for the other device. Keep Foldbase open there.</div>' + key);
    const r = await C.merge(id, {
      number: (n) => cxSheet('Type this on the other device', cxFigures(n) + '<div class="note" id="cxsaid" role="status">Then its Foldbase password is asked here.</div>' + key),
      password: async (o) => { const t = await cxTyped(o); if (t) pw = t; return t; },
    });
    await cxMove(id, r, pw);
  } catch (e) {
    connections(true).then((C) => C.failed(id, e && e.code === 'GONE' ? 'Stopped on the other device.' : (e && e.message) || e)).catch(() => {});
    if (e && e.code === 'GONE') return; cxFail(e);
  }
}
/** the recovery key: no other device is asked, so it works when they are all gone */
async function cxByKey(id) {
  closeM(); const text = await askKey(); if (!text) return;
  try {
    const secret = await EODB_KEYLOGIN.secretFromKey(text); if (!secret) throw new Error('That does not look like a recovery key.');
    cxSheet('Opening\u2026', '<div class="note" role="status">Looking for what the key keeps.</div>');
    const { car, lock } = await klBox(secret), got = await EODB_KEYLOGIN.openSpaces(car, lock); if (!got.entries.length) throw new Error(got.locked ? KL_LOCKED : 'Nothing is kept under that key.' + (window.foldbaseKeep ? ' The vault\u2019s recovery key opens only the vault.' : ''));
    const i = got.entries.length === 1 ? 0 : await askPick('Which Foldbase?', got.entries.map((e, n) => [String(n), e.label || 'A Foldbase']), 'database'); if (i === null || i === undefined) return closeM();
    const link = got.entries[+i].link; await cxMove(id, { link, root: window.__EODB_BOOT.rootOf(link) }, '');
  } catch (e) { cxFail(e); }
}
/** this device goes on in the person's Foldbase: it joins, says so to the device that let it in, takes its own things and its connections along, and opens there */
async function cxMove(id, r, pw) {
  const say = (t) => cxSheet('Opening\u2026', '<div class="note" id="cxsaid" role="status">' + esc(t) + '</div>'), B = await waitBoot(), own = ENGINE, C = await connections(true), root = B.rootOf(r.link);
  if (root === own.rootPub) return cxFail(new Error('This device is in it already.'));
  say('Getting everything. Keep this open.');
  let locked = own.report().keymode === 'passphrase' ? pw : '';
  if (own.report().keymode === 'passphrase' && !locked) { locked = await askSecret('This device had a password. Make one for it again.', true); if (!locked) return closeM(); }
  const own_ = await pairsNow(), was_ = C.list().find((x) => x.id === id); if (was_ && was_.pair) await own_.drop(was_.pair).catch(() => {});   // not a person after all
  const links = await C.carry(id), base = B.spaceOf(r.link) || 'My Foldbase'; let n = base, i = 1; while (listSpaces().includes(n) || (await B.keymodeFor(n)) != null) n = base + ' ' + (++i);
  const J = await B.joinWhole(n, r.link, locked); let sum = {}, prev = currentSpace();
  try {
    await J.holdNote('connect', { links, day: [] }); if (r.key) await C.merged(id, r, J).catch((e) => console.warn('telling the other device:', (e && e.message) || e));
    say('Bringing in what was here.'); sum = await EODB_GOOGLE_ONE.bringIn(J, own, { uid }); await J.settle(); await Promise.race([J.syncOnce().catch(() => {}), new Promise((ok) => setTimeout(ok, 15000))]);
  } finally { J.close(); }
  localStorage.setItem('eodb-own-root:' + root, '1');   // the password was typed here: what own-share.mjs asks on a device that joined
  if (r.extra && r.extra.code) { const t = await EODB_LINK.takeExtra(r.extra.code, r.extra.relay); if (t) sessionStorage.setItem('eodb-link-key', t); }
  if (locked) { await Promise.resolve(unlocked(n, locked, false)).catch(() => {}); if (locked === pw) alert('From now on this device opens with your Foldbase password.'); } cxShut();
  rememberSpace(n, prev);
  const kept = await cxSettleOld(B, own, prev, sum); own.close(); if (kept === null) pickSpace(n);
  if (window.EODB_AT) EODB_AT.show(n); LOCKING = true; location.reload();
}
/* ---- one Foldbase on a device (the owner, 29 Dec 2026): when the person's own arrives, what was made here goes into it ---- */
const listIn = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } };
const listAdd = (k, n) => localStorage.setItem(k, JSON.stringify([...new Set([...listIn(k), n])]));
/** what becomes of the one that was here, `old`, once its things are in the new one (`sum`; null when nothing was to be brought). An unused one goes; one wholly brought is
 *  no longer listed, and stays on the device; one with something left behind, or someone else's, stays listed. Gives the name to remember beside the new one, or null */
async function cxSettleOld(B, old, prev, sum) {
  const left = EODB_GOOGLE_ONE.leavesBehind(old), made = sum && EODB_GOOGLE_ONE.broughtLine(sum, { locked: 0, later: 0 });
  if (sum && !made && !left && !old.devices().length && !old.view().some((e) => e.op === 'dm-pair+' || e.op === 'ct+')) {   // nothing was ever made in it
    localStorage.setItem('eodb-spaces', JSON.stringify(listSpaces().filter((x) => x !== prev))); await B.dropLink(prev); return null; }
  if (sum && !left && !sum.big && !sum.away) listAdd('eodb-brought', prev);
  if (!sum && EODB_GOOGLE_ONE.whose(old, []) !== 'own') listAdd('eodb-theirs', prev);
  return prev;
}
/** Settings, "Bring in": one of this device's own, copied into the open one. Nothing is taken out of it */
async function bringOne(n) {
  const B = await waitBoot(), locked = (await B.keymodeFor(n)) === 'passphrase', pw = locked ? await askSecret('Its password.', false) : null; if (locked && !pw) return;
  let S = null;
  try {
    S = await B.readSpace(n, pw || undefined); const sum = await EODB_GOOGLE_ONE.bringIn(ENGINE, S, { uid }), left = EODB_GOOGLE_ONE.leavesBehind(S);
    if (!left && !sum.big && !sum.away) listAdd('eodb-brought', n);
    await ENGINE.settle(); refreshLog(); D = fold(); render(); snack(EODB_GOOGLE_ONE.broughtLine(sum, { locked: 0, later: 0 }) || 'Nothing new in it.');
  } catch (e) { alert('Not brought in: ' + ((e && e.message) || e)); } finally { if (S) S.close(); }
}
/** the other end said "This is mine too": the figures it shows are typed here, never shown here, so a yes cannot be pressed without holding both. One try */
function cxAsked(C, id, ask) {
  const close = () => document.getElementById('cxask')?.remove(); close();
  const o = document.createElement('div'); o.className = 'gcard'; o.id = 'cxask'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
  const draw = (h) => { o.innerHTML = '<div class="card">' + h + '</div>'; };
  draw(mineBand() + '<h2 class="u-m0">Merge that device with this one?</h2><div class="note u-mt8">Only if you are holding it. It gets everything here. Type the six figures it shows.</div><form id="cxyes" autocomplete="off"><input class="txt u-mt8" id="cxfig" inputmode="numeric" maxlength="7" aria-label="The six figures on the other device" style="width:100%;font-size:28px;text-align:center;letter-spacing:4px"><div class="note" id="cxasksaid" role="status"></div><button class="b p wide u-mt10" type="submit">Merge</button></form><button class="b wide u-mt8" id="cxno" type="button">No</button>');
  document.body.appendChild(o);
  o.querySelector('#cxno').onclick = () => { close(); ask.no().catch(() => {}); };
  o.querySelector('#cxyes').onsubmit = async (ev) => {
    ev.preventDefault(); const typed = o.querySelector('#cxfig').value.replace(/\D/g, ''); if (typed.length !== 6) return;   // regex-ok: digits
    try {
      if (typed !== ask.number) { await ask.no(); draw('<h2 class="u-m0">Not merged</h2><div class="note u-mt8" id="cxasksaid" role="status">That is not what the other device shows. To try again, press \u201cThis is mine too\u201d there.</div><button class="b wide u-mt10" type="button" onclick="document.getElementById(\'cxask\').remove()">Close</button>'); return; }
      if (ask.needsPassword && !await foldbasePassword()) return;
      await ask.yes(); cxWait(C, id, ask, o, draw);
    } catch (e) { const s = o.querySelector('#cxasksaid'); if (s) s.textContent = String((e && e.message) || e); }
  };
}
/** after the yes, this device stays until it can say how it ended: worked, not complete, did not work, or not confirmed */
function cxWait(C, id, ask, o, draw) {
  let over = false, gone = 0;
  const close = '<button class="b wide u-mt10" type="button" onclick="document.getElementById(\'cxask\').remove()">Close</button>';
  const say = (title, text) => { if (!o.isConnected) document.body.appendChild(o); draw('<h2 class="u-m0" id="cxend">' + esc(title) + '</h2><div class="note u-mt8" id="cxasksaid" role="status">' + esc(text) + '</div>' + close); };
  const end = (title, text) => { if (over) return; over = true; clearInterval(t); clearTimeout(late); say(title, text); };
  const late = setTimeout(() => end('Not confirmed', 'Nothing came back. Look at the other device.'), 600000);   // typed gap: the same ten minutes the other device is waited for
  const t = setInterval(() => { if (CX.C !== C || C.list().some((r) => r.id === id)) return; if (++gone > 6) end('Not confirmed', 'Look at the other device.'); }, 700);
  say('Now type your Foldbase password there', 'Keep this open.');
  if (ask.onStage) ask.onStage((s) => { if (!over) say(s === 'copying' ? 'Checking the other device' : 'Checking the password', 'Keep both open.'); });
  if (ask.outcome) ask.outcome.then((v) => {
    if (!v.ok) return end(v.missing ? 'Not complete' : 'It did not work', v.missing ? v.missing + ' of ' + v.records + ' records are not there yet. Keep both open.' : v.why);
    end('It worked', 'The other device has all ' + v.records + ' records of ' + spaceLabel() + '.' + (v.unsent ? ' ' + plural(v.unsent, 'file') + ' not sent yet: keep this open.' : ' Files open there when tapped.'));
    closeM(); refreshLog(); D = fold(); render();
  });
}
/** the text of the Foldbase password: checked where there is one, made where there is none yet; null when the person stopped. Never kept as text by this */
async function foldbasePassword() {
  const C = await connections(true); if (!C) return null;
  if (C.hasPassword()) for (let say = 'Your Foldbase password.'; ;) { const t = await askSecret(say, false); if (!t) return null; if (await C.checkPassword(t)) return t; say = 'That is not it. Your Foldbase password.'; }
  if (ENGINE.report().keymode === 'passphrase') {   // this device already asks for one: the same one, where it is long enough
    const t = await askSecret('Your password for Foldbase on this device.', false); if (!t) return null; if (!await window.EODB_CHECKPW(t)) { alert('That is not the password.'); return null; }
    if (t.length >= KEEP_MIN) { await C.setPassword(t); return t; }
  }
  const t = await askSecret('Make a Foldbase password. Your new devices will ask for it. If you lose it, nobody can get it back.', true); if (!t) return null;
  await C.setPassword(t); return t;
}
async function cxNewPassword() {
  if (ENGINE.role === 'guest' && ENGINE.google && ENGINE.google()) return alert('Change it on the device that made this Foldbase: Google asks for it too.');
  const C = await connections(true); if (!C) return; if (C.hasPassword() && !await foldbasePassword()) return;
  const t = await askSecret('The new Foldbase password.', true); if (!t) return;
  try { await C.setPassword(t); if (typeof googleRelock === 'function') await googleRelock(t); snack('Password changed'); } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); } render();
}
/** one of the person's devices was taken out: the links go on under keys it does not hold */
async function cxRenew() { try { const C = await connections(true); if (C && C.list().length) await C.renew(); const still = CX.F ? await CX.F.renew() : []; if (still.length) alert('That device can still open these folders until their maker takes you out and adds you again: ' + still.join(', ') + '.'); const P = await pairsNow(), old = P.list().pairs.length || P.list().invites.length ? await P.renew() : []; if (old.length) alert('Until they update Foldbase, that device can still read your chats with: ' + old.join(', ') + '.'); } catch (e) { alert('Your connections still have their old keys: ' + ((e && e.message) || e)); } }

const cxMoving = () => (typeof loading === 'function' ? loading('', true) : '');   // the mark and its proof, while things come across
/* ---- add a device: it shows six figures, and they are typed here (keys/ins-figure/pair-typed.mjs) ---- */
const ADD_SCANNED = typeof location === 'object' ? new URLSearchParams(location.hash.slice(1)).get('add') : null;
if (ADD_SCANNED) history.replaceState(history.state, '', location.pathname + location.search);
/** kept in the tab's own name: it outlives a reload, and the app keeps this window's session storage in memory only (accounts.js) */
const addMark = (on) => { if (on) window.name = 'foldbase-adding'; else if (window.name === 'foldbase-adding') window.name = ''; };
/** while this device is being added there is nothing to see but the code: the empty Foldbase behind it is not the one it will have */
const addCover = (on) => { const was = document.getElementById('addcover'); if (!on) { if (was) was.remove(); addMark(false); return; } if (was) return; const o = document.createElement('div'); o.id = 'addcover'; o.style.cssText = 'position:fixed;inset:0;z-index:89;background:var(--bg,#fff)'; document.body.append(o); };
const ADD_CUT = !ADD_SCANNED && typeof window === 'object' && window.name === 'foldbase-adding';   // the page was reloaded while its figures were shown: that meeting is over
if (ADD_SCANNED) { addMark(true); if (document.body) addCover(true); }
function addCutShort() { addMark(false); cxSheet('Not added yet', '<div class="note" id="cxend">This page was reloaded. Make a new code on your other device and scan it.</div>' + cxWide('Close', 'closeM()')); }
const typedPair = () => import('./keys/ins-figure/pair-typed.mjs');
/** on the device that has the data */
async function addTypedOpen() {
  try {
    if (UNSAVED && !await keepNow()) return;
    const base = phoneBase(); if (!base) return besideOpen();
    const P = await typedPair(), secret = P.newSecret(), relays = pairRelays(new URL(base).origin);
    const C = await connections(true); if (!C) return; if (!C.hasPassword() && !await foldbasePassword()) return;   // what the new device signs in with
    let stopped = false, give; const typed = new Promise((r) => { give = r; });
    try { await choosePhoneWays(); } catch (e) { /* the usual routes */ }
    await ENGINE.settle(); const want = await P.marksOf(ENGINE.viewAll());
    cxSheet('Add a device I control', mineBand() + '<img id="addqr" alt="Code to scan" style="display:block;width:100%;max-width:280px;margin:8px auto">'
      + '<div class="note" id="addsaid" role="status">Scan this with the new device. Then type the six figures it shows.</div>'
      + '<form id="addform" autocomplete="off"><input class="txt u-mt8" id="addfig" inputmode="numeric" maxlength="7" aria-label="The six figures on the new device" style="width:100%;font-size:28px;text-align:center;letter-spacing:4px">'
      + '<button class="b p wide u-mt8" type="submit" style="width:100%;min-height:46px;justify-content:center">Confirm</button></form>'
      + cxWide('Other ways', 'besideOpen()'), () => { stopped = true; });
    document.getElementById('addform').onsubmit = (e) => { e.preventDefault(); const v = document.getElementById('addfig').value.replace(/\D/g, ''); if (v.length === 6) give(v); };
    window.EODB_ADD_URL = base + '#add=' + secret; document.getElementById('addqr').src = await qrFor(window.EODB_ADD_URL);
    const say = (t) => { const e = document.getElementById('addsaid'); if (e) e.textContent = t; };
    // made ready as soon as the new device is there, while the figures are typed: the sealed copy it will read is put at the relays. The way in itself is given out only by way(), after both checks
    const put = async () => { await ENGINE.settle(); const pass = ENGINE.syncOnce(); await Promise.race([pass, ENGINE.sendNow().then((ok) => ok || pass)]); };   // done when one relay has it all; the others go on behind
    let early = null; const ready = async () => { if (!(ENGINE.ownDevices().others.length > 0)) await ENGINE.ownLink({ routes: phoneWays(), refreshable: true, soon: true }); await put(); };
    const way = async () => {
      if (early) await early;
      const others = ENGINE.ownDevices().others.length > 0; if (ENGINE.role === 'guest' && others) throw new Error('Do this on the device that made the Foldbase.');
      const link = others ? await ENGINE.deviceLink({ routes: phoneWays(), name: 'Device', soon: true }) : await ENGINE.ownLink({ routes: phoneWays(), refreshable: true, soon: true });
      await put(); return link;
    };
    const v = await P.welcome(secret, relays, { typed: () => typed, way, want, login: C.login, stopped: () => stopped,
      stage: (s) => { if (s === 'there') early = ready().catch(() => {});   // where it failed, way() does it again and says why
        if (s === 'login') { const f = document.getElementById('addform'), q = document.getElementById('addqr'); if (f) f.remove(); if (q && cxMoving()) q.outerHTML = cxMoving(); }   // both have done their part
        say(s === 'there' ? 'The new device is there. Type the six figures it shows.' : s === 'checking' ? 'Checking the code\u2026' : s === 'login' ? 'The code is right. Checking the sign-in\u2026' : 'Copying. Keep both open.'); } });
    if (v.ok) forageRoutes();   // the two may connect straight from now on, not at the next minute's look
    cxSheet(v.ok ? 'It worked' : v.missing ? 'Not complete' : 'It did not work', '<div class="note" id="cxend">' + esc(v.ok ? 'The new device has all ' + v.records + ' records of ' + spaceLabel() + '. Files open there when tapped.' : v.missing ? v.missing + ' of ' + v.records + ' records are not there yet.' : v.why) + '</div>' + cxWide('Close', 'closeM()'));
  } catch (e) { if (e && e.code === 'GONE') return; cxSheet('It did not work', '<div class="note" id="cxend">' + esc((e && e.message) || e) + '</div>' + cxWide('Close', 'closeM()')); }
}
/** on the new device, which came by the code */
async function addScanned(secret) {
  let J = null, stopped = false; addCover(true); const keep = (title, html) => cxSheet(title, html, () => setTimeout(() => { if (document.getElementById('addcover')) keep(title, html); }, 0));   // nothing to stop here: the sheet stays
  try {
    const B = await waitBoot(), P = await typedPair(), prev = currentSpace(); let name = null;
    const here = !UNSAVED && (await B.keymodeFor(prev)) != null ? ENGINE : null;   // null: nothing was ever made on this device
    const mine = !!here && !here.mirror && EODB_GOOGLE_ONE.whose(here, []) === 'own';
    let locked = '';   // what came in is locked here with the same password
    await P.arrive(secret, pairRelays(location.origin), {
      login: async ({ wrong, left, unknown }) => {
        const pk = EODB_KEYLOGIN.supported();
        const t = await askSecret(unknown ? 'Your other device does not know that passkey yet. Use your Foldbase password.' : wrong ? 'That is not your Foldbase password. ' + left + (left === 1 ? ' try' : ' tries') + ' left.' : 'Merge this device with your other one? Everything will be on both. Sign in with your Foldbase password' + (pk ? ' or passkey.' : '.'), false, { passkey: pk && !unknown ? async () => EODB_KEYLOGIN.mergeOf(await EODB_KEYLOGIN.passkeyGet()) : null });
        if (t) { locked = t.id ? '' : t; keep('Signing in', cxMoving() + '<div class="note" role="status">Keep this open.</div>'); } return t;
      },
      show: (n) => cxSheet('Type this on your other device', cxFigures(n) + '<div class="note" role="status">Keep this open.</div>', () => { stopped = true; addCover(false); }),
      stopped: () => stopped,
      join: async (link, whole) => {
        keep('Copying\u2026', cxMoving() + '<div class="note" role="status">Keep this open.</div>');
        const base = B.spaceOf(link) || 'My Foldbase'; let n = base, i = 1; while (listSpaces().includes(n) || (await B.keymodeFor(n)) != null) n = base + ' ' + (++i);
        if (J) J.close(); J = await B.joinWhole(n, link, locked, whole); name = n;
        if (!whole) await J.syncOnce(); return J.viewAll();
      },
    });
    let sum = null;
    if (mine) {
      keep('Copying\u2026', cxMoving() + '<div class="note" role="status">Bringing in what was here.</div>');
      sum = await EODB_GOOGLE_ONE.bringIn(J, here, { uid }); await J.settle(); await Promise.race([J.syncOnce().catch(() => {}), new Promise((ok) => setTimeout(ok, 15000))]);
    }
    J.close(); J = null;
    if (locked) await Promise.resolve(unlocked(name, locked, false)).catch(() => {});   // kept before the page starts again, or it would ask for the password a second time
    rememberSpace(name, here ? prev : null);
    if (here && (await cxSettleOld(B, here, prev, sum)) === null) pickSpace(name);
    if (window.EODB_AT) EODB_AT.show(name); LOCKING = true; addMark(false); location.reload();
  } catch (e) { if (J) J.close(); addCover(false); if (e && e.code === 'GONE') return closeM(); cxFail(e); }
}

/* ---- the list, and what is shared with each ---- */
const cxPal = (r) => (r.pair ? talksNow().pairs.find((p) => p.id === r.pair) : null);
const cxName = (r) => (cxPal(r) || {}).name || r.label || 'Connection of ' + new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function cxCard() {
  if (!window.EODB_CONNECT || ENGINE.mirror || privatePocket()) return ''; const L = CX.C && CX.of === ENGINE ? CX.C.list() : [];
  return '<div class="gt">CONNECTIONS</div><div class="card rowcard" id="connections">' + L.map((r) => '<div class="mrow">' + ic('broadcast') + '<span><b>' + esc(cxName(r)) + '</b><div class="note">' + (r.shared.length ? 'You share ' + plural(r.shared.length, 'thing') : 'Nothing shared by you') + '</div></span><button class="b" type="button" onclick="cxOpen(\'' + r.id + '\')">Open</button></div>').join('') +
    '<div class="mrow"><span class="u-grow"><div class="note">Each gets only what you send.</div></span><button class="b p" type="button" onclick="inviteSheet()">Connect with a user</button></div></div>'
    + '<div class="gt">MY DEVICES</div><div class="card mine"><div class="note u-mb8">Your own devices get everything.</div><button class="b" type="button" onclick="addTypedOpen()">' + ic('device-mobile') + ' Add a device I control</button></div>';
}
const cxRow = (id) => (CX.C ? CX.C.list().find((r) => r.id === id) : null);
const cxMine = (C, r) => { const all = C.givable(); return r.shared.length ? r.shared.map((x, i) => { const g = all.find((y) => ['doc', 'tb', 'file'].every((k) => (x[k] || '') === (y[k] || ''))); return '<div class="mrow">' + cxIcon(g && g.kind) + '<span><b>' + esc(g ? g.title : 'Deleted') + '</b></span><button class="b g" type="button" onclick="cxStop(\'' + r.id + '\',' + i + ')">Stop</button></div>'; }).join('') : '<div class="note">Nothing yet.</div>'; };
async function cxOpen(id) {
  const C = await connections(true), r = C && cxRow(id); if (!r) return;
  cxSheet(cxName(r), '<div class="gt">FROM THEM</div><div id="cxgiven"><div class="note">Looking\u2026</div></div><div class="gt">FROM YOU</div>' + cxMine(C, r) + (r.pair ? cxWide('Send', "sendPick('" + r.pair + "')", true) : '') +
    '<details class="u-mt10"><summary class="note" style="cursor:pointer">More</summary>' + cxWide('Name it', "cxRename('" + id + "')") + cxWide('This is mine too', "cxMerge('" + id + "')") + cxWide('Disconnect', "cxEnd('" + id + "')") + '</details>');
  const show = async () => { const box = document.getElementById('cxgiven'); if (!box) return; let G = []; try { G = await C.given(id); } catch (e) { box.innerHTML = '<div class="note">' + esc((e && e.message) || e) + '</div>'; return; }
    box.innerHTML = G.length ? G.map((x) => '<div class="mrow">' + ic(x.file ? 'file' : x.tb ? 'table' : 'file-text') + '<span><b>' + esc(x.title) + '</b></span></div>').join('') + '<button class="b u-mt8" type="button" onclick="cxKeep(\'' + id + '\')">Keep a copy</button>' : '<div class="note">Nothing yet.</div>'; };
  await show(); C.engine(id).then((E) => E.syncOnce()).then(show, () => {});
}
async function cxKeep(id) { try { const C = await connections(true), line = EODB_GOOGLE_ONE.broughtLine(await C.keepCopy(id, { uid }), { locked: 0, later: 0 }); refreshLog(); D = fold(); render(); snack(line ? 'Copied into your Foldbase' : 'You have all of it already'); } catch (e) { alert('Not copied: ' + ((e && e.message) || e)); } }
async function cxRename(id) { const r = cxRow(id); if (!r) return; const n = await askFor('A name for this connection. Only you see it.', (cxPal(r) || {}).name || r.label || ''); if (n === null) return; if (cxPal(r) && n.trim()) await (await pairsNow()).rename(r.pair, n.trim()); else await CX.C.rename(id, n.trim()); cxOpen(id); }
async function cxEnd(id) { if (!confirm('Disconnect? They get nothing new. What they have stays with them.')) return; try { const C = await connections(true), r = cxRow(id); if (r && cxPal(r)) await (await pairsNow()).block(r.pair, true); await C.disconnect(id); closeM(); render(); } catch (e) { cxFail(e); } }
async function cxStop(id, i) { try { const C = await connections(true), r = cxRow(id); await C.unshare(id, r.shared[i]); await C.tend(); render(); cxOpen(id); } catch (e) { cxFail(e); } }

/* ---- send one thing: from a chat, pick what; from a thing, pick who ---- */
const cxIcon = (kind) => ic(kind === 'file' ? 'file' : kind === 'table' ? 'table' : kind === 'sheet' ? 'grid-nine' : kind === 'note' ? 'note-pencil' : 'file-text');
const itemOf = (x) => (x.doc ? { doc: x.doc } : x.tb ? { tb: x.tb } : { file: x.file });
/** from a chat */
async function sendPick(pair) {
  try {
    await ENGINE.settle(); const C = await connections(true), p = pairOf(pair); if (!C || !p) return; const L = C.givable().reverse(); CX.pick = { pair, L };
    cxSheet('Send to ' + p.name, '<label class="b p wide u-mt8" style="display:flex;width:100%;min-height:46px;justify-content:center;cursor:pointer">' + ic('upload-simple') + ' Photo or file<input type="file" id="cxfile" hidden onchange="sendFile(this.files[0])"></label>'
      + (L.length ? '<input class="txt u-mt8" style="width:100%" placeholder="Find" aria-label="Find" oninput="const q=this.value.toLowerCase();for(const b of document.querySelectorAll(\'#cxpick .srow\'))b.hidden=!b.textContent.toLowerCase().includes(q)"><div class="ibox u-mt8" id="cxpick" style="max-height:48vh;overflow:auto">' + L.map((x, i) => '<button class="srow" type="button" onclick="sendRow(' + i + ')">' + cxIcon(x.kind) + '<span>' + esc(x.title) + '</span></button>').join('') + '</div>' : '')
      + '<div class="note u-mt8">' + EODB_CONNECT.MAX_SEND / 1048576 + ' MB at most.</div>');
  } catch (e) { cxFail(e); }
}
const sendRow = (i) => sendThing(CX.pick.pair, itemOf(CX.pick.L[i]));
/** a file from the device: kept in one's own Foldbase, then sent */
async function sendFile(f) {
  const pair = CX.pick.pair; if (!f) return;
  try {
    if (f.size > EODB_CONNECT.MAX_SEND) throw new Error('Over ' + EODB_CONNECT.MAX_SEND / 1048576 + ' MB can\u2019t be sent.');
    cxSheet('Sending\u2026', '<div class="note" role="status">Keep this open.</div>');
    const bytes = new Uint8Array(await f.arrayBuffer()), h = await sha(bytes); let had = D.files.find((x) => x.hash === h);
    if (!had) { BLOBS.set(h, { bytes, type: f.type }); const fe = await appendQ('file+', { ws: U.ws, hash: h, name: f.name, size: f.size, type: f.type || '', at: 'Today' }); await ingest({ ws: U.ws, hash: h, name: f.name, type: f.type || '', eid: fe.id }).catch(() => {}); refreshLog(); D = fold(); had = { eid: fe.id }; }
    await sendThing(pair, { file: had.eid });
  } catch (e) { cxFail(e); }
}
/** from a thing: a document or note (`doc`), a table, or a file by its hash */
async function sendFrom(kind, key) {
  try {
    await pairsNow(); talksNow(); const people = MSG.talks.pairs.filter((p) => !p.blocked), f = kind === 'file' && D.files.find((x) => x.hash === key);
    CX.pick = { item: kind === 'table' ? { tb: key } : f ? { file: f.eid } : { doc: key } };
    cxSheet('Send to', (people.length ? '<div class="ibox">' + people.map((p) => '<button class="irow" type="button" onclick="sendThing(\'' + p.id + '\',CX.pick.item)">' + avatar(p.name) + '<b>' + esc(p.name) + '</b></button>').join('') + '</div>' : '') + cxWide('Connect with a user', 'closeM();inviteSheet()', !people.length));
  } catch (e) { cxFail(e); }
}
const canSend = () => cxMay() && !FRAMED;
async function sendThing(pair, item) {
  cxSheet('Sending\u2026', '<div class="note" role="status">Keep this open.</div>');
  try {
    if (!await keepNow()) return closeM();
    const P = await pairsNow(), p = P.list().pairs.find((x) => x.id === pair), C = await connections(true); if (!p || !C) throw new Error('Send from your own Foldbase.');
    const r = await C.forPair(pair, { send: (card) => P.send(pair, 'I shared something with you. Update Foldbase to see it.', card), after: Math.max(0, ...p.links.map((m) => m.card.n)) }); cxListen(C, r.id);
    const got = await C.give(r.id, item);
    await P.send(pair, got.title, { k: 'thing', src: got.src, f: got.kind, t: got.title });   // the words are for a copy too old to show the card
    askNotices(); closeM(); MSG.open = { via: 'pair', id: pair }; if (U.sel === 'messages') msgDraw(); else goSection('messages');
  } catch (e) { cxFail(e); }
}
/** the card was pressed: that one thing comes into one's own Foldbase, and opens */
async function thingOpen(pair, mid) {
  try {
    const m = (pairOf(pair) || { messages: [] }).messages.find((x) => x.id === mid), P = await pairsNow(); let C = await connections(true); if (!m || !C) return; const word = document.querySelector('#thing-' + mid + ' span'); if (word) word.textContent = 'Opening\u2026';
    if (!C.ofPair(pair)) await cxFromTalks(P, pair);
    const r = C.ofPair(pair), got = r && await C.receive(r.id, m.card.src, { uid }); if (!got) return snack('Not here yet. Try again.'); if (got.gone) return snack('You deleted it.');
    refreshLog(); D = fold(); NAVOPEN = false;
    if (got.file) { const f = D.files.find((x) => x.hash === got.file); if (f && f.ws) U.ws = f.ws; openFile(got.file); }
    else if (got.tb) openItemObj({ k: 'table', key: got.tb });
    else { const d = DOC(got.doc); U.ws = d.ws; if (got.kind === 'note') { U.sel = 'notes'; render(); noteOpen(d.id); } else { U.sel = 'doc:' + d.id; render(); } }
    window.scrollTo(0, 0);
  } catch (e) { cxFail(e); }
}

/** after a Foldbase opens: a code that brought the person here, then the links */
function connectStart() {
  const a = window.EODB_ARRIVED; window.EODB_ARRIVED = null; if (a) { try { localStorage.setItem('eodb-arrived', JSON.stringify({ ...a, at: a.at || Date.now() })); } catch (e) { /* this browser only */ } return void cxTake(a.text, a.via, a.from); }
  let ch = null; try { const raw = localStorage.getItem('eodb-choose'); localStorage.removeItem('eodb-choose'); const x = raw && JSON.parse(raw); if (x && x.id && Date.now() - (x.at || 0) < 900000) ch = x.id; } catch (e) { /* none */ }
  if (ch) return void connections().then((C) => { if (C && C.list().some((x) => x.id === ch)) { cxListen(C, ch); cxChoose(ch); } });
  setTimeout(cxTick, 1500);
  const was = 'eodb-google-open:' + ENGINE.rootPub; if (localStorage.getItem(was)) { localStorage.removeItem(was); alert('This Foldbase still opens with Google alone. Open Foldbase on the device that made it, and make a password when it asks.'); }
}
