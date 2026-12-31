// others-ui.js: "Other people's devices", in Settings > Copies and files, and the one time the person is told that this device holds locked pieces for others (others.mjs). A classic script: it uses the page's helpers.
'use strict';
const othersOn = () => window.EODB_OTHERS || null, OTHERS = { place: null, busy: false };
const othersRoute = () => ENGINE.routeList().some((r) => r.uri === 'others:devices');
const othersMb = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + ' GB' : Math.round(n / 1024 ** 2) + ' MB');
const othersSwitch = (title, say, on, call) => '<div class="mrow"><span class="u-grow"><b>' + title + '</b><div class="note">' + esc(say) + '</div></span><button class="swt" role="switch" aria-checked="' + !!on + '" aria-label="' + title + '" onclick="' + call + '(' + !on + ')"><i></i></button></div>';
function othersCard() {
  const O = othersOn(); if (!O || !window.ENGINE || !ENGINE.routeList || ENGINE.mirror) return '';
  const s = O.state(), first = ENGINE.role !== 'guest', route = othersRoute(), on = route && O.keeps(ENGINE.name), p = OTHERS.place, sizes = [0.5, 1, 5, 20];
  let h = '<div class="gt">OTHER PEOPLE\u2019S DEVICES</div><div class="card" id="others">';
  h += othersSwitch('Hold for others', !s.on ? 'Off.' : s.why || (s.holding ? 'Holding ' + othersMb(s.held) + ' of ' + s.gb + ' GB. You cannot read it.' : 'Starting\u2026'), s.on, 'othersHold');
  if (s.on) h += '<div class="mrow"><span class="u-grow">Most to hold</span><select aria-label="Most to hold" onchange="othersSize(+this.value)">' + sizes.map((n) => '<option value="' + n + '"' + (n === s.gb ? ' selected' : '') + '>' + n + ' GB</option>').join('') + '</select></div>';
  if (first || route) h += othersSwitch('Keep my copies with others', !on ? 'Off.' : OTHERS.busy ? 'Starting\u2026' : !p ? 'Looking for devices\u2026' : p.holders ? p.safe + ' of ' + p.pieces + ' pieces are on ' + p.want + ' devices.' : 'No device has answered yet.', on, 'othersKeep');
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
    else { const p = othersOn().placeOf(ENGINE.name); if (p) await p.wipe().catch(() => {}); if (first) await ENGINE.removeRoute('others:devices'); O.keepWith(ENGINE.name, false); othersOn().forget(ENGINE.name); OTHERS.place = null; }
  } catch (e) { alert('Not changed: ' + ((e && e.message) || e)); }
  OTHERS.busy = false; refreshLog(); D = fold(); render();
}
/** told once, before anything of anybody's is held; closing it any way but "Turn off" leaves it on */
async function othersTell() {
  const O = othersOn(), modal = document.getElementById('modal'); if (!O || O.told() || !window.ENGINE || UNSAVED || ENGINE.mirror || guard('private') || FRAMED || modal.classList.contains('on') || document.visibilityState !== 'visible' || !await O.tells() || modal.classList.contains('on')) return;
  let yes = true; openSheet('<div id="otherstell"><h2>Your device helps others</h2><p>Foldbase devices hold locked pieces for each other. Yours will hold up to ' + O.state().gb + ' GB while Foldbase is open.</p><p>You cannot read them. Anyone can see that your device takes part, and find its network address.</p><button class="b p wide" onclick="closeM()">OK</button><button class="b wide u-mt8" id="othersno">Turn off</button></div>');
  window.KEEP_CLOSE = () => O.tell(yes).then(() => { if (U.setsec === 'backup') render(); }); document.getElementById('othersno').onclick = () => { yes = false; closeM(); };
}
if (typeof setInterval === 'function') { setTimeout(othersTell, 20_000); setInterval(async () => {
  othersTell(); const O = othersOn(), p = O && window.ENGINE && O.placeOf(ENGINE.name); if (!p) return; const was = JSON.stringify(OTHERS.place); OTHERS.place = await p.state().catch(() => null);
  if (was !== JSON.stringify(OTHERS.place) && U.setsec === 'backup') { const c = document.getElementById('others'); if (c && !c.contains(document.activeElement)) render(); }
}, 15_000); }
