// others-ui.js: "Other people's devices", in Settings > Copies and files, and the one time the person is told that this device holds locked pieces for others (others.mjs). A classic script: it uses the page's helpers.
'use strict';
const othersOn = () => window.EODB_OTHERS || null, OTHERS = { place: null, busy: false };
const othersRoute = () => ENGINE.routeList().some((r) => r.uri === 'others:devices');
const peopleRoute = () => ENGINE.routeList().some((r) => r.uri === 'others:people');
const othersMb = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + ' GB' : Math.round(n / 1024 ** 2) + ' MB');
const othersSwitch = (title, say, on, call) => '<div class="mrow"><span class="u-grow"><b>' + title + '</b><div class="note">' + esc(say) + '</div></span><button class="swt" role="switch" aria-checked="' + !!on + '" aria-label="' + title + '" onclick="' + call + '(' + !on + ')"><i></i></button></div>';
/** the people who can be picked, each with a box to tick. Names are the ones they gave themselves, so where they are from is said too, and two of one name are told apart by their device's code. `call`: what a tick does, when it does something at once */
const pickable = () => othersOn().pickable().sort((a, b) => (b.picked - a.picked) || a.name.localeCompare(b.name) || (a.pub < b.pub ? -1 : 1));
function pickList(l, call) {
  const same = (p) => l.filter((x) => x.name === p.name && x.title === p.title).length > 1 || !p.name;
  return l.map((p) => '<label class="mrow"><span class="u-grow">' + esc(p.name || (p.title ? 'No name yet' : 'Not seen today')) + (same(p) ? ' <code>' + esc(p.pub.slice(0, 8)) + '</code>' : '') + '<div class="note">' + esc([p.title, p.holds ? '' : 'Not holding yet.'].filter(Boolean).join(' \u00b7 ')) + '</div></span><input type="checkbox" data-space="' + esc(p.space) + '" data-pub="' + esc(p.pub) + '"' + (p.picked ? ' checked' : '') + (call ? ' onchange="' + call + '(this)"' : '') + '></label>').join('');
}
async function peoplePick(box) { const p = othersOn().pick(box.dataset.space, box.dataset.pub, box.checked); render(); ENGINE.syncOnce().catch(() => {}); await p; render(); }
function othersCard() {
  const O = othersOn(); if (!O || !window.ENGINE || !ENGINE.routeList || ENGINE.mirror) return '';
  const s = O.state(), first = ENGINE.role !== 'guest', route = othersRoute(), on = route && O.keeps(ENGINE.name), p = OTHERS.place, sizes = [0.5, 1, 5, 20];
  let h = '<div class="gt">OTHER PEOPLE\u2019S DEVICES</div><div class="card" id="others">';
  h += othersSwitch('Hold for others', !s.on ? 'Off.' : s.why || (s.holding ? 'Holding ' + othersMb(s.held) + ' of ' + s.gb + ' GB. You cannot read it.' : 'Starting\u2026'), s.on, 'othersHold');
  if (s.on) h += '<div class="mrow"><span class="u-grow">Most to hold</span><select aria-label="Most to hold" onchange="othersSize(+this.value)">' + sizes.map((n) => '<option value="' + n + '"' + (n === s.gb ? ' selected' : '') + '>' + n + ' GB</option>').join('') + '</select></div>';
  if (first || route) h += othersSwitch('Keep my copies with others', !on ? 'Off.' : OTHERS.busy ? 'Starting\u2026' : !p ? 'Looking for devices\u2026' : p.holders ? p.safe + ' of ' + p.pieces + ' pieces are on ' + p.want + ' devices.' : 'No device has answered yet.', on, 'othersKeep');
  const n = O.people(), who = pickable(), w = O.withPeople(ENGINE.name), kept = peopleRoute() && O.keeps(w), q = OTHERS.people;
  if (first || peopleRoute()) h += othersSwitch('Keep my copies with people I know', !kept ? (who.length ? 'Off.' : 'Share a folder or Foldbase with someone first.') : OTHERS.busy ? 'Starting\u2026' : !who.some((p) => p.picked) ? 'Pick who below.' : !n ? 'Nobody you picked holds yet.' : !q || !q.holders ? 'Looking for their devices\u2026' : q.safe + ' of ' + q.pieces + ' pieces are on ' + q.want + (q.want === 1 ? ' device.' : ' devices.'), kept, 'peopleKeep');
  if (kept) h += pickList(who, 'peoplePick');
  return h + '<div class="note">Locked pieces only. The devices, and anyone who asks one, see its network address. Strangers\u2019 devices come and go: keep your own copies.</div></div>';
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
  if (OTHERS.busy) return; if (on && !othersOn().pickable().some((p) => p.picked) && othersOn().pickable().length) return peopleAsk(); if (!on && !confirm('Stop? Their devices are asked to delete the pieces this device left. Others go by themselves within 30 days.')) return;
  OTHERS.busy = true; render();
  try {
    const O = othersOn(), first = ENGINE.role !== 'guest', w = O.withPeople(ENGINE.name);
    if (on) { O.keepWith(w, true); if (first && !peopleRoute()) await ENGINE.addRoute('others:people', DEFAULT_ROUTES); else ENGINE.syncOnce().catch(() => {}); }
    else { O.leave(w); OTHERS.people = null; if (first) await ENGINE.removeRoute('others:people'); }
  } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); }
  OTHERS.busy = false; refreshLog(); D = fold(); render();
}
/** Who shall hold this Foldbase's copies: nobody until the person has picked them by name (the owner, 1 Jan 2027) */
function peopleAsk() {
  const O = othersOn(), w = O.withPeople(ENGINE.name), l = pickable(), space = ENGINE.name; let yes = false;
  openSheet('<div id="peopletell"><h2>Keep copies with people you know?</h2><p>Pick who. Their devices hold locked copies of this Foldbase, and cannot read them.</p><div id="peoplelist">' + pickList(l) + '</div><p>They see your network address and how much you keep.' + (ENGINE.report().share ? '' : ' The usual relay holds a locked copy too.') + '</p><button class="b p wide" id="peopleyes" disabled>Keep copies</button><button class="b wide" onclick="closeM()">Not now</button></div>');
  const box = document.getElementById('peopletell'), go = document.getElementById('peopleyes'), all = () => [...box.querySelectorAll('input')], can = () => { go.disabled = !all().some((x) => x.checked); }; box.onchange = can; can();
  window.KEEP_CLOSE = () => { if (!yes && ENGINE.name === space) { const on = peopleRoute() && ENGINE.role !== 'guest'; O.keepWith(w, false); if (on) ENGINE.removeRoute('others:people').then(() => { refreshLog(); D = fold(); render(); }).catch((e) => console.warn('people:', e.message)); } };
  go.onclick = async () => { const picks = all().map((x) => [x.dataset.space, x.dataset.pub, x.checked]); yes = true; closeM(); for (const p of picks) O.pick(...p); await peopleKeep(true); };
}
/** while the sheet is open: somebody heard since is added, and what is ticked stays ticked */
function peopleFresh() {
  const at = document.getElementById('peoplelist'); if (!at || !document.getElementById('modal').classList.contains('on')) return; const on = new Map([...at.querySelectorAll('input')].map((x) => [x.dataset.space + '|' + x.dataset.pub, x.checked])), l = pickable().map((p) => ({ ...p, picked: on.get(p.space + '|' + p.pub) ?? p.picked })), html = pickList(l);
  if (html !== at.was) { at.was = html; at.innerHTML = html; document.getElementById('peopletell').onchange(); }
}
/** A space of the person's own is offered to be kept with the people they know, once; also where that was on before people were picked by name */
async function peopleByItself() {
  peopleFresh();
  const O = othersOn(); if (!O || OTHERS.busy || !window.ENGINE || UNSAVED || ENGINE.mirror || FRAMED || guard('private') || !ENGINE.members) return;
  const said = O.saidPeople(ENGINE.name); if (!O.told() || peopleHere().length || !O.pickable().some((p) => p.holds) || !(said === undefined || (said === 1 && !O.hasPicked()))) return;
  const modal = document.getElementById('modal'); if ((ENGINE.role === 'guest' && !peopleRoute()) || modal.classList.contains('on') || document.visibilityState !== 'visible') return;
  peopleAsk();
}
/** told once, before anything of anybody's is held; closing it any way but "Turn off" leaves it on */
async function othersTell() {
  const O = othersOn(), modal = document.getElementById('modal'); if (!O || O.told() || !window.ENGINE || UNSAVED || ENGINE.mirror || guard('private') || FRAMED || modal.classList.contains('on') || document.visibilityState !== 'visible' || !await O.tells() || modal.classList.contains('on')) return;
  let yes = true; openSheet('<div id="otherstell"><h2>Your device helps others</h2><p>Foldbase devices hold locked pieces for each other. Yours will hold up to ' + O.state().gb + ' GB while Foldbase is open.</p><p>You cannot read them. People you share with come first. Anyone can see that your device takes part, and find its network address.</p><button class="b p wide" onclick="closeM()">OK</button><button class="b wide u-mt8" id="othersno">Turn off</button></div>');
  window.KEEP_CLOSE = () => O.tell(yes).then(() => { if (U.setsec === 'backup') render(); }); document.getElementById('othersno').onclick = () => { yes = false; closeM(); };
}
if (typeof setInterval === 'function') { setTimeout(othersTell, 20_000); setInterval(() => peopleCircles().then(peopleByItself).catch((e) => console.warn('people:', e && e.message || e)), 30_000); setInterval(async () => {
  othersTell(); const O = othersOn(); if (!O || !window.ENGINE) return; const was = JSON.stringify([OTHERS.place, OTHERS.people]), now = (k) => { const p = O.placeOf(k); return p ? p.state().catch(() => null) : null; };
  OTHERS.place = await now(ENGINE.name); OTHERS.people = await now(O.withPeople(ENGINE.name));
  if (was !== JSON.stringify([OTHERS.place, OTHERS.people]) && U.setsec === 'backup') { const c = document.getElementById('others'); if (c && !c.contains(document.activeElement)) render(); }
}, 15_000); }
