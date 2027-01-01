// private-ui.js: the private area on this screen (private-area.mjs): making it, opening it, locking it, and putting it on another of the person's devices. Messages reads and writes through talkIn() and talkLog()
// below and nowhere else. While the area is locked, or not yet looked for, they give nothing, so that no message is ever written into the Foldbase for want of a password.
'use strict';
const PRIV = { on: null, area: null, of: null, lock: null, busy: false, show: null };   // on: null not looked yet; false there is none; true there is one
const PRIV_IDLE = 10 * 60_000;   // typed gap: hand-set
/** where messages live now: the area; the Foldbase where there is no area; or null, and then nothing is read or written */
const talkIn = () => (!ENGINE ? null : UNSAVED ? ENGINE : PRIV.of !== ENGINE ? null : PRIV.on === false ? ENGINE : PRIV.area);
const talkLog = () => { const t = talkIn(); if (!t) return []; if (t === ENGINE) return LOG; const V = t.view(), at = V.length + ':' + (V.length ? V[V.length - 1].id : ''), K = PRIV.log; if (K && K.t === t && K.at === at && Date.now() - K.when < 2000) return K.out; const out = []; for (const e of V) try { out.push(safeEntry(e)); } catch { /* cannot be made safe: left out */ } PRIV.log = { t, at, out, when: Date.now() }; return out; };
const talkPut = async (op, body) => { const t = talkIn(); if (!t) throw new Error('Messages are locked.'); if (t === ENGINE) return appendQ(op, body); const e = await t.append(op, body); await t.settle(); return e; };
const privLib = () => import('./private-area.mjs');
async function privAt() {
  const P = await privLib(), B = await import('./vendor/pharos/browser-store.mjs'), space = ENGINE.logName, n = P.nameOf(space), log = await B.autoBackend('eodb-log-' + n), blobs = await B.autoBackend('eodb-blobs-' + n);
  return { P, kept: log.kind !== 'memory' && blobs.kind !== 'memory', o: { space, backend: log.backend, blobBackend: blobs.backend, cells: await (await fetch('./vendor/pharos/cells.json')).json(), rtc: { ice: (set) => (window.EODB_ICE ? window.EODB_ICE(set) : []) }, introduce: () => (window.EODB_MEET || []).filter((u) => u.startsWith('relay:')).map((u) => u.slice(6)) } };
}
/** is there one? Looked for once for each Foldbase that is opened */
async function privLook() {
  if (!ENGINE || !ENGINE.role || FRAMED || UNSAVED || ENGINE.mirror || PRIV.of === ENGINE || PRIV.busy) return; PRIV.busy = true;
  try { const e = ENGINE, { P, o } = await privAt(), on = await P.made(o.backend); if (e !== ENGINE) return; if (PRIV.area) privLock(); PRIV.of = e; PRIV.on = on; } catch (x) { console.warn('private area:', (x && x.message) || x); } finally { PRIV.busy = false; } msgDraw();
}
/** wait until it is known where messages live: after a Foldbase is opened, or saved for the first time */
async function privReady() { for (let i = 0; i < 40 && !UNSAVED && PRIV.of !== ENGINE; i++) { await privLook(); if (PRIV.of !== ENGINE) await new Promise((r) => setTimeout(r, 250)); } return talkIn(); }
setInterval(privLook, 1500);
async function privIn(area) {
  const { locksAfter } = await privLib(); PRIV.area = area; PRIV.on = true; PRIV.of = ENGINE; PRIV.lock = locksAfter(area, PRIV_IDLE, { onLock: privShut }); MSG.resumed = false; closeM(); msgDraw(); pairTick();
}
/** locked: everything that was read out of it goes from this page too */
function privShut() {
  PRIV.area = null; PRIV.lock = null; PRIV.show = null; if (MSG.pairs) MSG.pairs.close(); if (MSG.mx && MSG.mx.close) MSG.mx.close(); if (MSG.unlock) { MSG.unlock(); MSG.unlock = null; }
  Object.assign(MSG, { pairs: null, pairsOf: null, find: null, findOf: null, talks: { pairs: [], invites: [] }, open: null, draft: '', mx: null, resumed: false, carrier: null, rows: [], shown: [], q: '' }); MESH.space = null; MESH.chat = null; MESH.people = []; PRIV.log = null; Object.assign(MAILT, { at: '', all: [] }); TEXTS.clear(); SUMS.clear(); for (const k of Object.keys(SHOWN)) delete SHOWN[k]; if (MESH.late) MESH.late.clear(); msgDraw();
}
const privLock = () => { if (PRIV.lock) PRIV.lock.lock(); };
for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { if (PRIV.lock) PRIV.lock.touch(); }, { capture: true, passive: true });
const privSaid = (t) => { const e = document.getElementById('pvsaid'); if (e) e.textContent = t; };
const privHas = () => !!(ENGINE && window.EODB_PASSKEY && EODB_PASSKEY.record(ENGINE.logName + '~private'));
const privPw = (id, word, auto) => '<input class="txt" id="' + id + '" type="password" placeholder="' + word + '" aria-label="' + word + '" autocomplete="' + auto + '">';
const privForm = (run, body, go) => '<form class="msg-form stack" autocomplete="off" onsubmit="event.preventDefault();' + run + '">' + body + '<div class="note" id="pvsaid" role="status"></div><button class="b p wide" id="pvgo" type="submit">' + go + '</button></form>';
const privWhy = (e) => (e && e.code === 'WRONG_PASSPHRASE' ? 'That password is not right.' : e && e.name === 'NotAllowedError' ? 'The passkey was not used. Nothing changed.' : String((e && e.message) || e));
const privDo = async (f) => { const all = ['pvgo', 'pvkey'].map((id) => document.getElementById(id)).filter(Boolean); for (const b of all) b.disabled = true; privSaid(''); try { await f(); } catch (e) { privSaid(privWhy(e)); for (const b of all) b.disabled = false; } };

/* ---- in Messages ---- */
/** what Messages shows in place of the talks, or '' */
function privGate() {
  if (UNSAVED || FRAMED || !ENGINE || ENGINE.mirror) return ''; if (PRIV.of !== ENGINE) return '<div class="phead"><h1>Messages</h1></div><p class="note" role="status">Opening\u2026</p>';
  if (PRIV.area || (PRIV.on === false && privOld())) return '';
  const top = '<div class="phead"><h1>Messages</h1></div><div class="iask">' + ic('lock-simple');
  return PRIV.on ? top + '<h1>Messages are locked</h1>' + (privHas() ? '<button class="b p" onclick="privKey()">Use passkey</button>' : '') + '<button class="b' + (privHas() ? '' : ' p') + '" onclick="privOpen()">Use password</button></div>'
    : top + '<h1>Give messages their own lock</h1><p class="note">Programs connected to your Foldbase cannot open it.</p><button class="b p" onclick="privMake()">Start</button><button class="b" onclick="privJoin()">Already on my other device</button></div>';
}
/** are there messages in the Foldbase from before? They go on working there until they are moved */
const privOld = () => LOG.some((e) => e.op === 'dm-pair+' || e.op === 'dm-in+' || e.op === 'mesh+' || e.op === 'radio+' || e.op === 'mail+');
const privBar = () => (UNSAVED || FRAMED || !ENGINE || ENGINE.mirror ? '' : PRIV.on === false ? '<button class="b" onclick="privMake()">' + ic('lock-simple') + ' Give messages their own lock</button>' : PRIV.area ? '<button class="b g" onclick="privMore()">' + ic('lock-simple') + ' Private</button>' : '');

/* ---- making and opening ---- */
async function privMake() {
  const locked = (await (await waitBoot()).keymodeFor(ENGINE.logName)) === 'passphrase';
  msgSheet('Their own lock', privForm('privMade()', (locked ? privPw('pv1', 'Foldbase password', 'current-password') : '') + privPw('pv2', 'New password', 'new-password') + privPw('pv3', 'Again', 'new-password') + '<p class="note">Different from your Foldbase password. If you lose it, nobody can open your messages.</p>', 'Make') + (EODB_PASSKEY.supported() ? '<button class="b wide u-mt8" id="pvkey" onclick="privMadeKey()">Use a passkey instead</button>' : ''));
}
const privFirst = async () => { const el = document.getElementById('pv1'); if (!el) return ''; if (!await EODB_CHECKPW(el.value)) throw new Error('That is not your Foldbase password.'); return el.value; };
const privMade = () => privDo(async () => { const second = document.getElementById('pv2').value, again = document.getElementById('pv3').value, first = await privFirst(); if (second !== again) throw new Error('The two are not the same.'); await privStart(first, second); });
/** under a passkey: its key is random, and is shown once as the recovery key */
const privMadeKey = () => privDo(async () => {
  const first = await privFirst(), second = [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, '0')).join('').match(/.{1,8}/g).join('-'), space = ENGINE.logName + '~private';   // regex-ok: groups of eight
  const id = await EODB_PASSKEY.add({ space, password: second, label: 'Messages', only: true }); await EODB_PASSKEY.prove({ space, password: second, id }); PRIV.show = second;   // before the area opens: nothing may come over the sheet that shows it
  try { await privStart(first, second); } catch (e) { PRIV.show = null; EODB_PASSKEY.remove(space, id); throw e; }
  privKeySheet();
});
const privKeySheet = () => msgSheet('Recovery key', '<p class="note">Keep it somewhere safe. It opens your messages if the passkey is lost. It is shown once.</p><p><code class="u-wrap">' + esc(PRIV.show) + '</code></p><button class="b wide" onclick="navigator.clipboard.writeText(PRIV.show)">Copy</button><button class="b p wide u-mt8" onclick="PRIV.show=null;closeM();privMove()">I kept it</button>');
async function privStart(first, second) { const { P, kept, o } = await privAt(); if (!kept) throw new Error('This browser cannot save, so it cannot keep private messages.'); await privIn(await P.make({ ...o, first, second })); if (!PRIV.show) privMove(); }
const privOpen = () => { msgSheet('Messages', privForm('privOpened()', privPw('pv2', privHas() ? 'Password or recovery key' : 'Messages password', 'current-password'), 'Open')); focusId('pv2'); };
const privOpened = () => privDo(async () => { const { P, o } = await privAt(); await privIn(await P.unlock({ ...o, second: document.getElementById('pv2').value })); });
const privKey = () => msgTry(async () => { let second; try { second = await EODB_PASSKEY.open({ space: ENGINE.logName + '~private' }); } catch (e) { throw new Error(privWhy(e)); } const { P, o } = await privAt(); await privIn(await P.unlock({ ...o, second })); });

/* ---- what was in the Foldbase ---- */
async function privMove() {
  const M = await import('./private-move.mjs'); if (!PRIV.area) return; const mail = PIM().mail.length, n = M.counted(ENGINE) + mail; if (!n) return;
  msgSheet('Bring your messages', '<p class="note">' + n + (n === 1 ? ' message is' : ' messages are') + ' in your Foldbase.' + (mail ? ' Email is then deleted there, and new email comes here too.' : '') + '</p><div class="note" id="pvsaid" role="status"></div><button class="b p wide" id="pvgo" onclick="privMoved()">Copy them here</button>');
}
const privMoved = () => privDo(async () => {
  const M = await import('./private-move.mjs'); privSaid('Copying\u2026'); const r = await M.copy(ENGINE, PRIV.area), all = PIM().mail.length; let here = 0; if (all) { await PRIV.area.keepSecret(MAIL_IN, { on: 1 }); here = await mailBring(); } r.here += here; r.all += all; PRIV.moved = r.ids; talksNow(); msgDraw();
  msgSheet(r.here === r.all ? 'All here' : 'Some did not come', '<p class="note">' + r.here + ' of ' + r.all + ' copied and checked.</p>' + (r.ids.length ? '<p class="note">Take them out of your Foldbase? Programs are then no longer given them. Their words stay in its locked record, which cannot be rewritten.</p><div class="note" id="pvsaid" role="status"></div><button class="b p wide" id="pvgo" onclick="privOut()">Take them out</button><button class="b wide u-mt8" onclick="closeM()">Leave them</button>' : '<button class="b p wide" onclick="closeM()">Done</button>'));
});
const privOut = () => privDo(async () => { const M = await import('./private-move.mjs'); await M.takeOut(ENGINE, PRIV.moved || []); PRIV.moved = null; refreshLog(); closeM(); snack('Taken out'); render(); });

/** one message of the area: what can be done with it */
function privMsg(eid, back) { PRIV.back = back; msgSheet('Message', '<button class="srow danger" onclick="privDel(\'' + eid + '\')">' + ic('trash') + '<span>Delete</span></button>' + (back ? '<button class="srow" onclick="closeM();PRIV.back()">' + ic('arrow-counter-clockwise') + '<span>Take back</span></button><p class="note">They may already have a copy.</p>' : '')); }
const privDel = (eid) => msgTry(async () => { closeM(); const r = await talkPut('retract', { of: eid, why: 'delete' }); talksNow(); snack('Deleted', 'Undo', () => msgTry(async () => { await talkPut('retract', { of: r.id, why: 'undo' }); talksNow(); })); });

/* ---- the sheet, and another device ---- */
function privMore() {
  const l = PRIV.area ? PRIV.area.devices() : [];
  msgSheet('Private', '<p class="note">Kept on your own devices only. Two of them have to be on together to match.</p>' + l.map((d, i) => '<div class="mrow">' + ic('device-mobile') + '<span><b>' + esc(d.name || 'Device') + '</b><div class="note">' + (d.here ? 'Connected' : 'Not connected') + '</div></span><button class="b g" onclick="privOff(' + i + ')">Remove</button></div>').join('')
    + '<button class="b wide" onclick="privShow()">Add my other device</button><button class="b wide u-mt8" onclick="privMove()">Bring messages from my Foldbase</button><button class="b p wide u-mt8" onclick="closeM();privLock()">Lock now</button>');
}
const privOff = (i) => { const d = PRIV.area.devices()[i]; if (d && confirm('Remove ' + (d.name || 'this device') + '? It keeps what it already has.')) return msgTry(async () => { await PRIV.area.removeDevice(d.pub); closeM(); snack('Removed'); }); };
const privScan = (id) => '<video id="' + id + '" playsinline muted hidden style="width:100%"></video>';
/** read a code with the camera: what of ours it holds goes to `take` */
async function privEye(id, head, take) { const v = document.getElementById(id); if (!v) return; v.hidden = false; try { const eye = await EODB_SCAN.startScan(v, async (t) => { if (!t.trim().startsWith(head)) { privSaid('Not that code.'); return false; } v.hidden = true; await take(t.trim()); return true; }); const was = window.KEEP_CLOSE; window.KEEP_CLOSE = () => { eye.stop(); if (was) was(); }; } catch { v.hidden = true; privSaid('No camera here. Paste the code.'); } }
const privCode = (id, run, head) => '<textarea class="txt u-mt8 u-wide" id="' + id + '" rows="2" placeholder="Paste its code" aria-label="Paste its code" oninput="if(this.value.trim().startsWith(\'' + head + '\'))' + run + '(this.value.trim())"></textarea>';
const privShow = () => msgTry(async () => {
  const h = await PRIV.area.addDevice('My device'); PRIV.h = h; h.done.then(() => { if (PRIV.h !== h) return; PRIV.h = null; window.KEEP_CLOSE = null; closeM(); snack('Added'); }, (e) => { if (PRIV.h === h) privSaid(String((e && e.message) || e)); });
  msgSheet('On your other device', '<p class="note">Messages, then \u201cAlready on my other device\u201d. Scan this.</p><img id="pvqr" alt="Code for your other device" style="width:100%;max-width:340px"><button class="link" onclick="navigator.clipboard.writeText(PRIV.h.code)">Copy code</button><p class="note">Then scan the code it shows.</p><button class="b p wide" onclick="privEye(\'pvcam\',\'FBH1.\',privReply)">Scan</button>' + privScan('pvcam') + privCode('pvin', 'privReply', 'FBH1.') + '<div class="note" id="pvsaid" role="status"></div>');
  window.KEEP_CLOSE = () => { if (PRIV.h === h) { PRIV.h = null; h.cancel(); } }; document.getElementById('pvqr').src = await qrFor(h.code);
});
const privReply = async (t) => { privSaid('Connecting\u2026'); try { await PRIV.h.reply(t); } catch (e) { privSaid(String((e && e.message) || e)); } };
async function privJoin() {
  const locked = (await (await waitBoot()).keymodeFor(ENGINE.logName)) === 'passphrase';
  msgSheet('From my other device', privForm('privJoined()', (locked ? privPw('pv1', 'Foldbase password', 'current-password') : '') + privPw('pv2', 'Messages password for this device', 'new-password') + privPw('pv3', 'Again', 'new-password') + '<button class="b wide" type="button" onclick="privEye(\'pvcam\',\'FBQ1.\',(t)=>{document.getElementById(\'pvin\').value=t;privSaid(\'Code read.\')})">Scan its code</button>' + privScan('pvcam') + '<textarea class="txt u-wide" id="pvin" rows="2" placeholder="Or paste it" aria-label="Or paste it"></textarea>', 'Connect'));
}
const privJoined = () => privDo(async () => {
  const second = document.getElementById('pv2').value, code = document.getElementById('pvin').value.trim(), first = await privFirst(); if (second !== document.getElementById('pv3').value) throw new Error('The two are not the same.'); if (!code) throw new Error('Scan or paste the code from your other device.');
  const { P, kept, o } = await privAt(); if (!kept) throw new Error('This browser cannot save, so it cannot keep private messages.');
  await privIn(await P.join({ ...o, first, second, code, shown: async (reply) => { PRIV.show = null; msgSheet('Show this to it', '<img id="pvqr" alt="Code for your other device" style="width:100%;max-width:340px"><button class="link" id="pvcopy">Copy code</button><p class="note" role="status">Keep both open.</p>'); document.getElementById('pvcopy').onclick = () => navigator.clipboard.writeText(reply); document.getElementById('pvqr').src = await qrFor(reply); } }));
});
