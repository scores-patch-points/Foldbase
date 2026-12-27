// connect-ui.js: the screens of "connect, then merge" (connect.mjs holds the steps, CONNECT-MERGE-2026-12-26.md the reasons). A code connects two devices and gives nothing; after that a person shares chosen things,
// or says "This is mine too" and types the Foldbase password. One tab at a time holds the links of a Foldbase (a lock of the browser's own): two would answer the same step twice.
'use strict';
const CX = { C: null, of: null, busy: null, free: null, turn: 0, tick: false, sheet: null, share: null };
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
function cxShut() { const C = CX.C; CX.C = null; CX.of = null; if (C) C.close(); if (CX.free) { CX.free(); CX.free = null; } }
/** the links of the open Foldbase, or null where another tab holds them */
async function connections(take = false) {
  if (CX.busy) { await CX.busy.catch(() => {}); return connections(take); }
  if (CX.C && CX.of === ENGINE) return CX.C;
  if (!cxMay()) return null;
  CX.busy = (async () => {
    cxShut(); const E = ENGINE, B = await waitBoot(); if (!await cxLock(E.rootPub, take)) return null;
    const C = EODB_CONNECT.makeConnect({ main: E, openLink: B.openLink, dropLink: B.dropLink, routes: phoneWays(), extra: cxExtra, people: cxPeople, keep: { get: () => E.heldNote('connect'), set: (v) => E.holdNote('connect', v) }, onChange: () => { if (CX.C === C && (U.sel === 'shared' || U.sel === 'net')) render(); } });
    await C.load(); CX.C = C; CX.of = E; C.list().forEach((r) => cxListen(C, r.id)); return C;
  })();
  try { return await CX.busy; } finally { CX.busy = null; }
}
/* ---- a person: one talk in Messages and one link, whichever came first (pairs.mjs, connect.mjs) ---- */
const cxMe = () => val('cxme') || myName();
const cxPeople = { propose: async (x) => (await pairsNow()).propose({ ...x, me: cxMe() }), join: async (t, x) => (await pairsNow()).join(t, { ...x, me: cxMe() }), learn: async (id, t) => (await pairsNow()).learn(id, t), drop: async (id) => (await pairsNow()).drop(id) };
/** the ways in that came over talks */
async function cxFromTalks(P) { for (const p of P.list().pairs) if (p.links.length && !p.blocked) { const C = await connections(); if (!C) return; const r = await C.fromPair(p.id, p.links, await P.ownBits(p.id, 'link')).catch((e) => { console.warn('connection:', (e && e.message) || e); return null; }); if (r) cxListen(C, r.id); } }
/** what is shared with somebody in Messages; the link is made the first time */
async function cxWith(pair) {
  try {
    const P = await pairsNow(), p = P.list().pairs.find((x) => x.id === pair), C = await connections(true); if (!p || !C) return;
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
  try { const C = await connections(); if (C) { const was = new Set(C.list().map((r) => r.id)); await C.tend(); for (const r of C.list()) if (!was.has(r.id)) cxListen(C, r.id); } } catch (e) { console.warn('connections:', (e && e.message) || e); } finally { CX.tick = false; }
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
/** a device code that reached somebody else: said plainly, and nothing goes on without another press */
function cxNotMine(id) {
  cxSheet('That was a device code', '<div class="note" id="cxsaid">It is for someone\u2019s own devices. To chat, ask them to press Invite.</div>' + cxNameBox() + cxWide('Disconnect', "cxLeave('" + id + "')", true) + cxWide('Chat only', "cxPerson('" + id + "')"));
}
async function cxLeave(id) { try { const C = await connections(true); await C.disconnect(id); closeM(); render(); } catch (e) { cxFail(e); } }
/** a code came: from the address, a paste or the camera. This device keeps its own Foldbase; the code opens a mailbox beside it */
async function cxTake(text, via, from) {
  if (typeof GATE !== 'undefined' && GATE) { GATE.leave(); await new Promise((r) => setTimeout(r, 0)); }
  const wait = (t) => cxSheet('Connecting\u2026', '<div class="note" id="cxsaid" role="status">' + esc(t) + '</div>');
  wait('Keep Foldbase open on both.');
  try {
    if (UNSAVED && !await keepNow()) return closeM();
    const B = await waitBoot(), i = EODB_BESIDE.readInvite(text);
    if (!i || !cxIsLink(B.spaceOf(i.link))) throw new Error('This code is from an older Foldbase. Update Foldbase on the other device, then make a new code.');
    const C = await connections(true); if (!C) throw new Error('Connect from your own Foldbase, not from here.');
    const r = await C.take(text, { shown: async (reply, o) => {
      if (via) { try { await EODB_LINK.offerReply(via, reply, relayAt(from || location.origin)); return; } catch (e) { /* it could not be sent back, so it is shown, to be scanned */ } }
      if (o && o.in) return;
      BESIDE_REPLY = reply; openSheet(EODB_NETUI.besideShowHtml({ esc, ic }));
      const img = document.getElementById('besideqr2'); if (img) img.src = await qrFor(reply);
    } });
    cxListen(C, r.id); cxChoose(r.id);
  } catch (e) { cxFail(e); }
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
  const key = '<div class="u-mt10"><button class="b g" type="button" onclick="cxByKey(\'' + id + '\')">Use the recovery key instead</button></div>'; let pw = '';
  try {
    const C = await connections(true); cxSheet('This is mine too', '<div class="note" role="status">Waiting for the other device. Keep Foldbase open there.</div>' + key);
    const r = await C.merge(id, {
      number: (n) => cxSheet('The same number?', cxFigures(n) + '<div class="note" id="cxsaid" role="status">Look at the other device. If it shows this number, press \u201cYes, it is mine\u201d there.</div>' + key),
      password: async (o) => { const t = await cxTyped(o); if (t) pw = t; return t; },
    });
    await cxMove(id, r, pw);
  } catch (e) { if (e && e.code === 'GONE') return; cxFail(e); }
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
  if (locked) { unlocked(n, locked, false); if (locked === pw) alert('From now on this device opens with your Foldbase password.'); } cxShut(); own.close();
  const empty = !EODB_GOOGLE_ONE.broughtLine(sum, { locked: 0, later: 0 }) && !own.devices().length && own.role !== 'guest' && !EODB_GOOGLE_ONE.leavesBehind(own) && !own.view().some((e) => e.op === 'dm-pair+' || e.op === 'ct+');
  rememberSpace(n, empty ? null : prev);
  if (empty) { localStorage.setItem('eodb-spaces', JSON.stringify(listSpaces().filter((x) => x !== prev))); await B.dropLink(prev); }   // nothing was ever made in it
  if (window.EODB_AT) EODB_AT.show(n); LOCKING = true; location.reload();
}
/** the other end said "This is mine too": the figures, and a yes that only the person holding both can give */
function cxAsked(C, id, ask) {
  const close = () => document.getElementById('cxask')?.remove(); close();
  const o = document.createElement('div'); o.className = 'gcard'; o.id = 'cxask'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
  const draw = (h) => { o.innerHTML = '<div class="card">' + h + '</div>'; };
  draw(mineBand() + '<h2 class="u-m0">Is that your own device?</h2>' + cxFigures(ask.number) + '<div class="note">Say yes only if you are holding it and it shows this number. It gets everything here.</div><div class="note" id="cxasksaid" role="status"></div><button class="b p wide u-mt10" id="cxno" type="button">No</button><button class="b wide u-mt8" id="cxyes" type="button">Yes, it is mine</button>');
  document.body.appendChild(o);
  o.querySelector('#cxno').onclick = () => { close(); ask.no().catch(() => {}); };
  o.querySelector('#cxyes').onclick = async () => {
    try {
      if (ask.needsPassword && !await foldbasePassword()) return;
      await ask.yes(); draw('<h2 class="u-m0">Now type your Foldbase password there</h2><div class="note u-mt8" id="cxasksaid" role="status">Keep this open.</div><button class="b wide u-mt10" type="button" onclick="document.getElementById(\'cxask\').remove()">Close</button>');
      const t = setInterval(() => { if (!o.isConnected) return clearInterval(t); if (CX.C !== C || C.list().some((r) => r.id === id)) return; clearInterval(t); draw('<h2 class="u-m0">It is yours now</h2><div class="note u-mt8">Both devices show everything.</div><button class="b p wide u-mt10" type="button" onclick="document.getElementById(\'cxask\').remove()">Done</button>'); closeM(); refreshLog(); D = fold(); render(); }, 700);
    } catch (e) { const s = o.querySelector('#cxasksaid'); if (s) s.textContent = String((e && e.message) || e); }
  };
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
async function cxRenew() { try { const C = await connections(true); if (C && C.list().length) await C.renew(); const P = await pairsNow(), old = P.list().pairs.length || P.list().invites.length ? await P.renew() : []; if (old.length) alert('Until they update Foldbase, that device can still read your chats with: ' + old.join(', ') + '.'); } catch (e) { alert('Your connections still have their old keys: ' + ((e && e.message) || e)); } }

/* ---- the list, and what is shared with each ---- */
const cxPal = (r) => (r.pair ? talksNow().pairs.find((p) => p.id === r.pair) : null);
const cxName = (r) => (cxPal(r) || {}).name || r.label || 'Connection of ' + new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function cxCard() {
  if (!window.EODB_CONNECT || ENGINE.mirror || privatePocket()) return ''; const L = CX.C && CX.of === ENGINE ? CX.C.list() : [];
  return '<div class="gt">CONNECTIONS</div><div class="card rowcard" id="connections">' + L.map((r) => '<div class="mrow">' + ic('broadcast') + '<span><b>' + esc(cxName(r)) + '</b><div class="note">' + (r.shared.length ? 'You share ' + plural(r.shared.length, 'thing') : 'Nothing shared by you') + '</div></span><button class="b" type="button" onclick="cxOpen(\'' + r.id + '\')">Open</button></div>').join('') +
    '<div class="mrow"><span class="u-grow"><div class="note">Each sees only what you share.</div></span><button class="b p" type="button" onclick="inviteSheet()">Invite a person</button></div></div>'
    + '<div class="gt">MY DEVICES</div><div class="card mine"><div class="note u-mb8">Your own devices get everything.</div><button class="b" type="button" onclick="besideOpen()">' + ic('device-mobile') + ' Add my device</button> <button class="b g" type="button" onclick="joinOpen()">Enter my device\u2019s code</button></div>';
}
const cxRow = (id) => (CX.C ? CX.C.list().find((r) => r.id === id) : null);
async function cxOpen(id) {
  const C = await connections(true), r = C && cxRow(id); if (!r) return;
  cxSheet(cxName(r), '<div class="gt">FROM THEM</div><div id="cxgiven"><div class="note">Looking\u2026</div></div><div class="gt">FROM YOU</div><div class="note">' + (r.shared.length ? esc(plural(r.shared.length, 'thing')) : 'Nothing yet.') + '</div>' + cxWide('Choose what to share', "cxShare('" + id + "')", true) +
    '<details class="u-mt10"><summary class="note" style="cursor:pointer">More</summary>' + cxWide('Name it', "cxRename('" + id + "')") + cxWide('This is mine too', "cxMerge('" + id + "')") + cxWide('Disconnect', "cxEnd('" + id + "')") + '</details>');
  const show = async () => { const box = document.getElementById('cxgiven'); if (!box) return; let G = []; try { G = await C.given(id); } catch (e) { box.innerHTML = '<div class="note">' + esc((e && e.message) || e) + '</div>'; return; }
    box.innerHTML = G.length ? G.map((x) => '<div class="mrow">' + ic(x.file ? 'file' : x.tb ? 'table' : 'file-text') + '<span><b>' + esc(x.title) + '</b></span></div>').join('') + '<button class="b u-mt8" type="button" onclick="cxKeep(\'' + id + '\')">Keep a copy</button>' : '<div class="note">Nothing yet.</div>'; };
  await show(); C.engine(id).then((E) => E.syncOnce()).then(show, () => {});
}
async function cxKeep(id) { try { const C = await connections(true), line = EODB_GOOGLE_ONE.broughtLine(await C.keepCopy(id, { uid }), { locked: 0, later: 0 }); refreshLog(); D = fold(); render(); snack(line ? 'Copied into your Foldbase' : 'You have all of it already'); } catch (e) { alert('Not copied: ' + ((e && e.message) || e)); } }
async function cxRename(id) { const r = cxRow(id); if (!r) return; const n = await askFor('A name for this connection. Only you see it.', (cxPal(r) || {}).name || r.label || ''); if (n === null) return; if (cxPal(r) && n.trim()) await (await pairsNow()).rename(r.pair, n.trim()); else await CX.C.rename(id, n.trim()); cxOpen(id); }
async function cxEnd(id) { if (!confirm('Disconnect? They get nothing new. What they have stays with them.')) return; try { const C = await connections(true), r = cxRow(id); if (r && cxPal(r)) await (await pairsNow()).block(r.pair, true); await C.disconnect(id); closeM(); render(); } catch (e) { cxFail(e); } }
async function cxShare(id) {
  const C = await connections(true), r = C && cxRow(id); if (!r) return; const key = (x) => (x.doc ? 'd' + x.doc : x.tb ? 't' + x.tb : 'f' + x.file), on = new Set(r.shared.map(key)), L = C.givable().reverse(); CX.share = { id, L };
  cxSheet('Share', L.length ? '<input class="txt u-mb8" style="width:100%" placeholder="Find" aria-label="Find" oninput="const q=this.value.toLowerCase();for(const b of document.querySelectorAll(\'#cxpick .mrow\'))b.hidden=!b.textContent.toLowerCase().includes(q)"><div id="cxpick" style="max-height:52vh;overflow:auto">' + L.map((x, i) => '<label class="mrow" style="cursor:pointer">' + ic(x.file ? 'file' : x.tb ? 'table' : 'file-text') + '<span>' + esc(x.title) + '</span><input type="checkbox"' + (on.has(key(x)) ? ' checked' : '') + ' onchange="cxGive(' + i + ',this)"></label>').join('') + '</div><div class="note u-mt8" id="cxsaid" role="status">They can copy what you share. Stopping does not take a copy back.</div>' + cxWide('Done', 'closeM()', true) : '<div class="note">There is nothing here to share yet.</div>' + cxWide('Done', 'closeM()', true));
}
async function cxGive(i, box) {
  const x = CX.share.L[i], item = x.doc ? { doc: x.doc } : x.tb ? { tb: x.tb } : { file: x.file }, on = box.checked, said = (t) => { const e = document.getElementById('cxsaid'); if (e) e.textContent = t; };
  try { const C = await connections(true); await (on ? C.share(CX.share.id, item) : C.unshare(CX.share.id, item)); said('Sending\u2026'); await C.tend(); said(on ? 'Shared.' : 'No longer shared. A copy they made stays with them.'); render(); } catch (e) { box.checked = !on; said(String((e && e.message) || e)); }
}
/** after a Foldbase opens: a code that brought the person here, then the links */
function connectStart() {
  const a = window.EODB_ARRIVED; window.EODB_ARRIVED = null; if (a) return void cxTake(a.text, a.via, a.from);
  setTimeout(cxTick, 1500);
  const was = 'eodb-google-open:' + ENGINE.rootPub; if (localStorage.getItem(was)) { localStorage.removeItem(was); alert('This Foldbase still opens with Google alone. Open Foldbase on the device that made it, and make a password when it asks.'); }
}
