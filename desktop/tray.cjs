'use strict';
// Foldbase's icon beside the clock (Mac: the menu bar; Windows and most Linux desktops: the tray): how this computer is connected, which of the person's devices is controlling it now, and the
// switches for that. What it says is worked out by `describe` from plain facts, apart from Electron, so it can be read and tested on its own; `createTray` only shows it.
// It draws its own small pictures: a Mac's menu bar wants a black shape it can colour itself, the others Foldbase's own colours.
// Typed gap: GNOME shows no tray icon without its AppIndicator extension, and gives a program no way to know: so there closing the window still quits Foldbase (KEEPS).

const KEEPS = { darwin: true, win32: true };   // where the icon is sure to be there, so the window may close and Foldbase stay

const ago = (at, now) => { const m = Math.max(0, Math.floor((now - at) / 60000)); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`; };
/** facts: { page: null | { online, open, share, places:[{kind,host,ok}], account, devices:[{name,self,status}], browsing }, control:{on,ways}, inNow:[{name,way,since}], trouble } -> what the icon says */
function describe(f, now = Date.now()) {
  const p = f.page, s = p && p.share, places = (p && p.places) || [], up = places.filter((x) => x.ok).length, here = f.inNow || [];
  const how = !p ? ['off', 'Foldbase is starting or locked'] : !p.open ? ['off', 'No Foldbase is open yet'] : !p.online ? ['off', 'No internet. Changes are kept here.'] : !s || !places.length ? ['off', 'Only on this computer']
    : up ? ['on', s.pending ? 'Connected, sending changes' : 'Connected'] : places.some((x) => x.ok === false) ? ['off', 'Not connected. Changes are kept here.'] : ['off', 'Connecting…'];
  const names = here.map((x) => x.name).join(', ');
  return {
    icon: here.length ? 'in' : how[0], state: how[1], count: here.length,
    tip: here.length ? `Foldbase: ${names} ${here.length === 1 ? 'is' : 'are'} controlling this computer` : `Foldbase: ${how[1]}`,
    places: places.map((x) => `${x.host || x.kind}: ${x.ok ? 'working' : x.ok === false ? 'not answering' : 'not tried yet'}`),
    devices: ((p && p.devices) || []).filter((d) => d.status === 'active').map((d) => `${d.name || 'One of my devices'}${d.self ? ' (this one)' : ''}`),
    linked: ((p && p.linked) || []).map((d) => [d.name, d.system, d.now ? 'connected now' : d.last ? `last heard ${ago(d.last, now)}` : 'not heard from yet'].filter(Boolean).join(', ')),
    sessions: here.map((x) => `${x.name}, by ${x.way === 'ssh' ? 'SSH' : x.way === 'screen' ? 'screen' : 'terminal'}, since ${new Date(x.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`),
    browsing: !!(p && p.browsing), canControl: !!(p && p.account), trouble: f.trouble || '',
  };
}

/** the menu, as data. act: { show, quit, turn(way, on), end, login?(on), keep?(on) } */
function template(f, act, opts = {}) {
  const d = describe(f), says = (label) => ({ label, enabled: false }), line = { type: 'separator' }, ways = (f.control && f.control.on && f.control.ways) || [];
  const sub = (label, list, none) => (list.length ? [{ label, submenu: list.map(says) }] : none ? [says(none)] : []);
  const way = (id, label) => ({ label, type: 'checkbox', checked: ways.includes(id), enabled: d.canControl || ways.includes(id), click: () => act.turn(id, !ways.includes(id)) });
  return [
    ...(d.sessions.length ? [says('Controlling this computer now:'), ...d.sessions.map(says), { label: 'End it now', click: () => act.end() }, line] : []),
    says(d.state), ...sub(`Places (${d.places.length})`, d.places), ...sub(`Linked devices (${d.linked.length})`, d.linked, 'No devices are linked yet'), ...sub(`Can control each other (${d.devices.length})`, d.devices), ...(d.browsing ? [says('My devices browse through here')] : []), line,
    { label: 'Let my devices control this computer', submenu: [way('ssh', 'By SSH'), way('term', 'By a terminal in Foldbase'), way('screen', 'By its screen'), line,
      says(d.canControl ? 'Its own user name and password are still asked' : 'First, in Foldbase: Settings, Devices, My devices')] },
    ...(d.trouble ? [says(d.trouble)] : []), line,
    { label: 'Open Foldbase', click: () => act.show() },
    ...(opts.canKeep ? [{ label: 'Keep running when the window is closed', type: 'checkbox', checked: !!opts.keep, click: () => act.keep(!opts.keep) }] : []),
    { label: 'Quit Foldbase', click: () => act.quit() },
  ];
}

/** Foldbase's mark, `size` pixels square, as the bytes Electron takes (BGRA, colour times alpha). kind: on, off (faint), in (with a dot) */
const SHAPES = [[[[42, 80], [75, 80], [75, 112], [42, 112]], [140, 140, 146], 0.55], [[[75, 80], [117, 112], [75, 112]], [90, 78, 130], 0.35], [[[75, 112], [117, 112], [117, 155], [75, 155]], [168, 164, 190], 1], [[[108, 37], [150, 68], [117, 112], [75, 80]], [167, 139, 250], 1]];
const inside = (pts, x, y) => { let r = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [a, b] = pts[i], [c, d] = pts[j]; if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) r = !r; } return r; };
function picture(size, kind, black) {
  const out = Buffer.alloc(size * size * 4), N = 4, k = 126 / size;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let sum = [0, 0, 0, 0];
    for (let q = 0; q < N * N; q++) {
      const x = 33 + (px + (q % N + 0.5) / N) * k, y = 33 + (py + ((q / N | 0) + 0.5) / N) * k; let c = null, a = 0;
      const far = Math.hypot(x - 137, y - 137);
      if (kind === 'in' && far < 20) { c = black ? [0, 0, 0] : [235, 64, 52]; a = 1; } else if (kind !== 'in' || far > 27) for (const [pts, col, alpha] of SHAPES) if (inside(pts, x, y)) { c = black ? [0, 0, 0] : col; a = black ? alpha : 1; }
      if (c) { if (kind === 'off') a *= 0.4; sum = [sum[0] + c[2] * a, sum[1] + c[1] * a, sum[2] + c[0] * a, sum[3] + 255 * a]; }
    }
    sum.forEach((v, i) => { out[(py * size + px) * 4 + i] = Math.round(v / (N * N)); });
  }
  return out;
}

/** cfg: { Tray, Menu, nativeImage, platform, facts(), act, keep(), dark?() } -> { look(), end(), shown } */
function createTray({ Tray, Menu, nativeImage, platform = process.platform, facts, act, keep = () => false }) {
  const mac = platform === 'darwin', kinds = {};
  const image = (kind) => {
    if (kinds[kind]) return kinds[kind];
    const im = nativeImage.createEmpty(), base = mac ? 18 : platform === 'win32' ? 16 : 24;
    for (const scaleFactor of [1, 2]) im.addRepresentation({ scaleFactor, width: base * scaleFactor, height: base * scaleFactor, buffer: nativeImage.createFromBitmap(picture(base * scaleFactor, kind, mac), { width: base * scaleFactor, height: base * scaleFactor }).toPNG() });
    if (mac) im.setTemplateImage(true);
    return (kinds[kind] = im);
  };
  const tray = new Tray(image('off')); let was = '';
  const look = () => {
    if (tray.isDestroyed()) return;
    const f = facts(), d = describe(f), items = template(f, { ...act, turn: (w, on) => { act.turn(w, on); look(); }, end: () => { act.end(); look(); }, keep: (on) => { act.keep(on); look(); } }, { canKeep: !!KEEPS[platform], keep: keep() });
    const now = JSON.stringify([d, items]); if (now === was) return; was = now;   // the menu is only replaced when something changed: an open one would close
    tray.setImage(image(d.icon)); tray.setToolTip(d.tip); if (mac) tray.setTitle(d.count ? ` ${d.count}` : ''); tray.setContextMenu(Menu.buildFromTemplate(items));
  };
  if (platform === 'win32') tray.on('click', () => tray.popUpContextMenu());
  look(); const timer = setInterval(look, 1000);
  return { look, end() { clearInterval(timer); if (!tray.isDestroyed()) tray.destroy(); }, bounds: () => tray.getBounds() };
}
module.exports = { describe, template, picture, createTray, KEEPS };
