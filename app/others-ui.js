// others-ui.js: "Other people's devices", in Settings > Copies and files, and the one time the person is told that this device holds locked pieces for others (others.mjs). A classic script: it uses the page's helpers.
'use strict';
const othersOn = () => window.EODB_OTHERS || null, OTHERS = { place: null, busy: false };
const othersRoute = () => ENGINE.routeList().some((r) => r.uri === 'others:devices');
const peopleRoute = () => ENGINE.routeList().some((r) => r.uri === 'others:people');
const othersMb = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + ' GB' : Math.round(n / 1024 ** 2) + ' MB');
const othersSwitch = (title, say, on, call) => '<div class="mrow"><span class="u-grow"><b>' + title + '</b><div class="note">' + esc(say) + '</div></span><button class="swt" role="switch" aria-checked="' + !!on + '" aria-label="' + title + '" onclick="' + call + '(' + !on + ')"><i></i></button></div>';
function othersCard() {
  const O = othersOn(); if (!O || !window.ENGINE || !ENGINE.routeList || ENGINE.mirror) return '';
  const s = O.state(), first = ENGINE.role !== 'guest', route = othersRoute(), on = route && O.keeps(ENGINE.name), p = OTHERS.place, sizes = [0.5, 1, 5, 20];
  let h = '<div class="gt">OTHER PEOPLE\u2019S DEVICES</div><div class="card" id="others">';
  h += othersSwitch('Hold for others', !s.on ? 'Off.' : s.why || (s.holding ? 'Holding ' + othersMb(s.held) + ' of ' + s.gb + ' GB. You cannot read it.' : 'Starting\u2026'), s.on, 'othersHold');
  if (s.on) h += '<div class="mrow"><span class="u-grow">Most to hold</span><select aria-label="Most to hold" onchange="othersSize(+this.value)">' + sizes.map((n) => '<option value="' + n + '"' + (n === s.gb ? ' selected' : '') + '>' + n + ' GB</option>').join('') + '</select></div>';
  if (first || route) h += othersSwitch('Keep my copies with others', !on ? 'Off.' : OTHERS.busy ? 'Starting\u2026' : !p ? 'Looking for devices\u2026' : p.holders ? p.safe + ' of ' + p.pieces + ' pieces are on ' + p.want + ' devices.' : 'No device has answered yet.', on, 'othersKeep');
  const n = O.people(), w = O.withPeople(ENGINE.name), kept = peopleRoute() && O.keeps(w), q = OTHERS.people;
  if (first || peopleRoute()) h += othersSwitch('Keep my copies with my network', !kept ? (n ? 'Off.' : 'Share a Foldbase with someone first.') : OTHERS.busy ? 'Starting\u2026' : !n ? 'Nobody you share with holds yet.' : !q || !q.holders ? 'Looking for their devices\u2026' : q.devices < q.fewest ? 'Needs ' + q.fewest + ' different people. Found: ' + q.devices + '.' : q.safe + ' of ' + q.pieces + ' pieces are split between ' + q.want + ' people. Any ' + q.need + ' give them back.', kept, 'peopleKeep');
  return h + (kept ? '<div class="note">Your network is the people you share with and the people they share with. Each holds one part, useless alone even with your key. Your relay, and Drive if you use it, hold whole locked copies.</div>' : '') + '<div class="note">Locked pieces only. The devices, and anyone who asks one, see its network address. Strangers\u2019 devices come and go: keep your own copies.</div></div>';
}
async function othersHold(on) { await othersOn().set(on); render(); }
async function othersSize(n) { await othersOn().size(n); render(); }
async function othersKeep(on) {
  if (OTHERS.busy) return; if (!on && !confirm('Stop? The devices are asked to delete the pieces this device left. Others go by themselves within 30 days.')) return;
  OTHERS.busy = true; render();
  try {
    const O = othersOn(), first = ENGINE.role !== 'guest';
    if (on) { O.keepWith(ENGINE.name, true); if (first && !othersRoute()) await ENGINE.addRoute('others:devices', DEFAULT_ROUTES); else ENGINE.syncOnce().catch(() => {}); }
    else { O.leave(ENGINE.name); OTHERS.place = null; if (first) await ENGINE.removeRoute('others:devices'); }
  } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); }
  OTHERS.busy = false; refreshLog(); D = fold(); render();
}
/** copies with the devices of people this person shares a space with: the same rules, and no stranger's device */
async function peopleKeep(on) {
  if (OTHERS.busy) return; if (!on && !confirm('Stop? Their devices are asked to delete the pieces this device left. Others go by themselves within 30 days.')) return;
  OTHERS.busy = true; render();
  try {
    const O = othersOn(), first = ENGINE.role !== 'guest', w = O.withPeople(ENGINE.name);
    if (on) { O.keepWith(w, true); if (first && !peopleRoute()) await ENGINE.addRoute('others:people', DEFAULT_ROUTES); else ENGINE.syncOnce().catch(() => {}); }
    else { O.leave(w); OTHERS.people = null; if (first) await ENGINE.removeRoute('others:people'); }
  } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); }
  OTHERS.busy = false; refreshLog(); D = fold(); render();
}
/** somebody is in the middle of something: a field has the cursor, a new record is open, or they pressed or typed a moment ago. A sheet that opens by itself waits; it is tried again soon. Typed gap: the moment is set by hand */
const HANDS = { at: 0, moment: 5000 };
if (typeof addEventListener === 'function') for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { HANDS.at = Date.now(); }, true);
const handsBusy = () => { const e = document.activeElement; return Date.now() - HANDS.at < HANDS.moment || !!(e && e.matches && e.matches('input,textarea,select,[contenteditable]')) || (typeof PIN !== 'undefined' && !!PIN); };
/** Offered once for a space of the person's own, and never begun without a yes (the owner, 1 Jan 2027). To be kept anywhere else, one that has never left this device gets a key and the usual relay */
async function peopleByItself() {
  const O = othersOn(); if (!O || OTHERS.busy || handsBusy() || !window.ENGINE || UNSAVED || ENGINE.mirror || FRAMED || guard('private') || !ENGINE.members) return;
  const w = O.withPeople(ENGINE.name); if (!O.told() || O.persons() < 3 || peopleHere().length || O.saidPeople(ENGINE.name) !== undefined) return;
  const modal = document.getElementById('modal'); if ((ENGINE.role === 'guest' && !peopleRoute()) || modal.classList.contains('on') || document.visibilityState !== 'visible') return;
  let yes = false; openSheet('<div id="peopletell"><h2>Keep a copy with your network?</h2><p>That is the people you share with, and the people they share with. It is locked and split: each holds one part, useless alone even with your key.</p><p>They see your network address and how much you keep. ' + (ENGINE.report().share ? 'Your relay, and Drive if you use it, hold whole locked copies.' : 'The usual relay will hold a whole locked copy.') + '</p><button class="b p wide" id="peopleyes">Keep copies</button><button class="b wide" onclick="closeM()">Not now</button></div>');
  window.KEEP_CLOSE = () => { if (yes) return; O.keepWith(w, false); if (ENGINE.role !== 'guest' && peopleRoute()) ENGINE.removeRoute('others:people').then(() => { refreshLog(); D = fold(); render(); }).catch((e) => console.warn('people:', e.message)); }; document.getElementById('peopleyes').onclick = () => { yes = true; closeM(); peopleKeep(true); };
}
/** told once, before anything of anybody's is held; closing it any way but "Turn off" leaves it on */
async function othersTell() {
  const O = othersOn(), modal = document.getElementById('modal'); if (!O || O.told() || handsBusy() || !window.ENGINE || UNSAVED || ENGINE.mirror || guard('private') || FRAMED || modal.classList.contains('on') || document.visibilityState !== 'visible' || !await O.tells() || handsBusy() || modal.classList.contains('on')) return;
  let yes = true; openSheet('<div id="otherstell"><h2>Your device helps others</h2><p>Foldbase devices hold locked pieces for each other. Yours will hold up to ' + O.state().gb + ' GB while Foldbase is open.</p><p>You cannot read them. People you share with come first. Anyone can see that your device takes part, and find its network address.</p><button class="b p wide" onclick="closeM()">OK</button><button class="b wide u-mt8" id="othersno">Turn off</button></div>');
  window.KEEP_CLOSE = () => O.tell(yes).then(() => { if (U.setsec === 'backup') render(); }); document.getElementById('othersno').onclick = () => { yes = false; closeM(); };
}
if (typeof setInterval === 'function') { setTimeout(othersTell, 20_000); setInterval(() => peopleCircles().then(peopleByItself).catch((e) => console.warn('people:', e && e.message || e)), 30_000); setInterval(async () => {
  othersTell(); const O = othersOn(); if (!O || !window.ENGINE) return; const was = JSON.stringify([OTHERS.place, OTHERS.people]), now = (k) => { const p = O.placeOf(k); return p ? p.state().catch(() => null) : null; };
  OTHERS.place = await now(ENGINE.name); OTHERS.people = await now(O.withPeople(ENGINE.name));
  if (was !== JSON.stringify([OTHERS.place, OTHERS.people]) && U.setsec === 'backup') { const c = document.getElementById('others'); if (c && !c.contains(document.activeElement)) render(); }
}, 15_000); }
