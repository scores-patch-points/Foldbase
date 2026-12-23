// devmap.mjs: the map on the Devices page: this device, the other devices, and every way between them, each in the state its own attempts put it in.
// Pure: a snapshot in (engine.mjs `linkMap()` and `syncMap()`), a model and HTML strings out. No DOM, no globals, so each rule below can be tested.
//
// THE RULES. A state is only what was observed. A line to another device is drawn only while a connection to it is open. "Could you still reach your stuff?" counts
// only places that KEEP the space, grouped by who runs them (repack.mjs operatorOf), and only those that answered lately. A time is never worded into the structure:
// it goes in `data-since` / `data-until`, which the page fills in each second, so the map is redrawn only when something changes and its animations are not restarted.
import { operatorOf, hostOf } from './repack.mjs';

export const FRESH_MS = 120_000;   // typed gap: hand-set. A success older than this no longer counts as "answered lately"
export const CARRY_MS = 4000;      // typed gap: hand-set. How long after bytes moved a route is still shown carrying

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const SIGN_IN = 'The company sees your sign-in, your network address, and when and how much you send. What is inside is sealed: it cannot read it.';
const PLACE_SEES = 'It sees sealed data, your network address, and when and how much you send. It cannot read what is inside.';
// kind: { name, keeps (does it hold a copy), sees }
const KINDS = {
  relay: { name: 'Relay', keeps: true, sees: PLACE_SEES }, http: { name: 'Relay', keeps: true, sees: PLACE_SEES }, lora: { name: 'Radio gateway', keeps: true, sees: 'Anyone in radio range can see that something was sent, and how much. What is inside is sealed.' },
  mailbox: { name: 'Mailbox', keeps: true, sees: SIGN_IN }, outlook: { name: 'Microsoft 365 mail', keeps: true, sees: SIGN_IN }, jmap: { name: 'Fastmail', keeps: true, sees: SIGN_IN },
  gdrive: { name: 'Google Drive', keeps: true, sees: SIGN_IN }, filen: { name: 'Filen', keeps: true, sees: SIGN_IN }, matrix: { name: 'Matrix server', keeps: true, sees: SIGN_IN },
  reticulum: { name: 'Radio mesh', keeps: true, sees: 'The mesh carries sealed data. Who passes it on can see that something was sent, and how much.' },
  nostr: { name: 'Introducer (Nostr)', keeps: false, sees: 'Only a short sealed note that helps two devices find each other. It sees your network address and when. It keeps nothing of your space.' },
  ap: { name: 'Introducer (ActivityPub)', keeps: false, sees: 'Only a short sealed note that helps two devices find each other. It sees the account that left it, your network address and when.' },
  atproto: { name: 'Introducer (ATProto)', keeps: false, sees: 'Only a short sealed note that helps two devices find each other. It sees the account that left it, your network address and when.' },
  webrtc: { name: 'Straight to a device', keeps: false, sees: 'No place holds anything. The two devices see each other\u2019s network address. A server that helps them find their addresses sees yours, and a pass-through server, if one is set, sees sealed data and timing.' },
  nearby: { name: 'Bluetooth, to a phone beside this one', keeps: false, sees: 'No internet and no company. Someone close by with a radio can tell two devices are talking, and when; not what is said.' },
  file: { name: 'By a file you carry', keeps: false, sees: 'Only whoever you hand the file to. It is sealed.' },
};
const schemeOf = (uri) => String(uri).split(':')[0];
const kindOf = (uri) => KINDS[schemeOf(uri)] || { name: schemeOf(uri), keeps: false, sees: PLACE_SEES };
const whereOf = (uri) => { const s = schemeOf(uri); if (['filen', 'outlook', 'gdrive', 'webrtc', 'nearby', 'file', 'reticulum', 'lxmf'].includes(s)) return ''; const h = hostOf(String(uri).slice(s.length + 1)); return h || ''; };
const PROVIDER = { google: 'Google', microsoft: 'Microsoft', fastmail: 'Fastmail', filen: 'Filen' };

/** an error as a person would say it */
export function plainWhy(error) {
  const e = String(error || '');
  if (!e) return 'it did not work';
  if (/\b(401|403)\b|owner.?s key|sign.?in|unauthor|forbidden/i.test(e)) return 'it turned this device away (a key or a sign-in is needed)';   // regex-ok: error codes and words from our own carriers
  if (/\b429\b/.test(e)) return 'it asked this device to slow down';   // regex-ok: a status code
  if (/\b507\b|is full|no room|quota/i.test(e)) return 'it is full';   // regex-ok: as above
  if (/\b413\b|too large/i.test(e)) return 'a piece was too large for it';   // regex-ok: as above
  if (/\b5\d\d\b/.test(e)) return `it answered with an error (${/\b5\d\d\b/.exec(e)[0]})`;   // regex-ok: as above
  if (/fetch failed|failed to fetch|networkerror|load failed|econn|enotfound|timed? ?out|abort|no answer|did not answer|stopped answering|unreachable/i.test(e)) return 'no answer from it';   // regex-ok: browsers\u2019 own network errors
  return e.length > 120 ? e.slice(0, 119) + '\u2026' : e;
}

/** one route's state from its record: { state, word, why, okAt, retryAt } */
export function routeState(r, now) {
  const a = r.act || {}, failed = a.failAt != null && (a.okAt == null || a.failAt >= a.okAt), okAt = a.okAt ?? null;
  const out = (state, word, why = '', extra = {}) => ({ state, word, why, okAt, ...extra });
  if (r.off) return out('off', 'Not used', r.off);
  const refused = String(r.error || '').startsWith('refused:');
  if (refused) return out('off', 'Not used', String(r.error).slice(8).trim());
  if (r.retryIn > 0) return out('waiting', 'Waiting to retry', plainWhy(a.error || r.error), { retryAt: now + r.retryIn * 1000 });
  if (a.moving > 0 || (a.movedAt != null && now - a.movedAt < CARRY_MS && !failed)) return out('carrying', 'Carrying now');
  // a call to a route that is down is in flight at most passes: it stays "failing" until an answer comes, so it does not flicker
  if (failed) return out('failing', a.flying > 0 ? 'Failing, trying again' : 'Failing', plainWhy(a.error || r.error));
  if (a.flying > 0 && (okAt == null || now - okAt >= CARRY_MS)) return out('trying', 'Trying now');
  if (okAt != null) return now - okAt < FRESH_MS ? out('ok', 'Answering') : out('quiet', 'Quiet', 'not asked lately');
  if (r.ok === false) return out('failing', 'Failing', plainWhy(r.error));
  return out('idle', 'Not tried yet');
}

/** the one line: could you still reach your stuff if any one thing failed? { tone: ok | warn | bad | off, title, detail } */
export function verdict(routes, snap, now, links = []) {
  if (!snap.shared) return { tone: 'off', title: 'No: your stuff is only on this device', detail: 'Add a device or a place to keep it, so that losing this one does not lose it.' };
  if (snap.removed) return { tone: 'bad', title: 'No: this device was removed from the space', detail: 'It gets nothing new.' };
  const good = new Map();
  for (const r of routes) if (r.keeps && !r.local && r.state !== 'off' && r.keptAt != null && now - r.keptAt < FRESH_MS && !r.broken) good.set(r.provider, r.providerName);
  const names = [...good.values()];
  if (names.length >= 2) return { tone: 'ok', title: `Yes: ${names.length} separate places answered lately`, detail: `${names.join(' and ')}. If one failed, your devices could still pass changes on through another.` };
  const straight = links.length ? ` This device is also connected straight to ${links.join(' and ')}, which lasts only while both stay on.` : '';
  if (names.length === 1) return { tone: 'warn', title: `No: only ${names[0]} answered lately`, detail: `If it failed, ${links.length ? 'only a straight connection would be left.' : 'your devices could not pass changes to each other. This device keeps its own copy.'}${straight}` };
  return { tone: 'bad', title: 'No: no place that keeps your stuff has answered lately', detail: `This device keeps its own copy.${straight || ' Nothing new reaches your other devices until a route answers.'}` };
}

/** snapshot (engine linkMap) + the sync map's devices -> { routes, groups, devices, verdict } */
export function deviceMap(snap, sync, now = Date.now()) {
  const raw = [...(snap.routes || [])];
  if (!raw.some((r) => r.uri.startsWith('nearby:'))) raw.push({ uri: 'nearby:', off: snap.nearbyHere ? null : 'this copy of the app has no Bluetooth link' });
  const directOff = !snap.shared ? 'nothing is shared yet' : snap.torOnly ? 'Tor only: it would show each device the other\u2019s network address' : !snap.canDirect ? 'this browser cannot make straight connections' : !snap.directOn ? 'turned off on this device' : null;
  const peers = snap.peers || [], dialing = snap.dialing || { trying: [], waiting: [] };
  const direct = { uri: 'webrtc:peers', off: directOff, act: peers.length ? { okAt: now, flying: 0, moving: peers.some((p) => p.act && p.act.moving) ? 1 : 0, movedAt: Math.max(0, ...peers.map((p) => (p.act && p.act.movedAt) || 0)) || null } : { flying: dialing.trying.length, error: null } };
  raw.push(direct);
  const routes = raw.map((r) => {
    const k = kindOf(r.uri), where = whereOf(r.uri), device = r.uri.startsWith('webrtc:') || r.uri.startsWith('nearby:') || r.uri.startsWith('file:');
    let s = routeState(r, now);
    if (r.uri === 'nearby:' && !r.off && !(snap.near || []).length) s = { state: 'idle', word: 'No phone beside', why: 'none has been met over Bluetooth', okAt: null };
    if (r.uri === 'nearby:' && (snap.near || []).length) s = { state: 'ok', word: 'Answering', why: '', okAt: now };
    if (r.uri === 'webrtc:peers' && !r.off && !peers.length && s.state !== 'trying') s = dialing.waiting.length ? { state: 'waiting', word: 'Waiting to retry', why: 'the last call to a device did not connect', okAt: null, ...(dialing.waiting.some((w) => w.calls) ? { retryAt: Math.min(...dialing.waiting.filter((w) => w.calls).map((w) => w.next)) } : {}) } : { state: 'idle', word: 'No device connected', why: '', okAt: null };
    const provider = device ? '' : operatorOf(r.uri);
    const a = r.act || {};
    return { uri: r.uri, name: k.name, where, keeps: k.keeps, sees: k.sees, local: !!r.local, provider, providerName: PROVIDER[provider] || provider, keptAt: a.keptAt ?? null, broken: a.failAt != null && (a.keptAt == null || a.failAt >= a.keptAt), ...s };
  });
  const byId = new Map();
  for (const d of (sync && sync.devices) || []) if (!d.self) byId.set(d.device.replace(/^guest\./, ''), { name: d.name || `Device ${d.device.replace(/^guest\./, '').slice(0, 4)}`, heardAt: d.heardAt || null });
  for (const id of [...peers.map((p) => p.id), ...dialing.trying]) if (!byId.has(id)) byId.set(id, { name: `Device ${id.slice(0, 4)}`, heardAt: null });
  const devices = [...byId].map(([id, d]) => {
    const open = peers.some((p) => p.id === id), trying = dialing.trying.includes(id), wait = dialing.waiting.find((w) => w.id === id);
    const link = open ? 'open' : trying ? 'trying' : wait ? 'waiting' : null;
    return { id, name: d.name, heardAt: d.heardAt, link, ...(link === 'waiting' && wait.calls ? { retryAt: wait.next } : {}), ...(link === 'waiting' && !wait.calls ? { theirTurn: true } : {}) };
  });
  const groups = [];
  for (const r of routes) {
    const key = r.provider || 'devices';
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push(g = { key, name: r.provider ? r.providerName : 'No company in between', routes: [] });
    g.routes.push(r);
  }
  groups.sort((a, b) => (a.key === 'devices') - (b.key === 'devices'));
  return { routes, groups, devices, verdict: verdict(routes, snap, now, devices.filter((d) => d.link === 'open').map((d) => d.name)), log: (snap.log || []).slice(-8) };
}

const since = (t, h) => `<span data-since="${h.esc(t)}"></span>`, until = (t, h) => `<span data-until="${h.esc(t)}"></span>`;
function routeHtml(r, h) {
  const bits = [r.why ? h.esc(r.why) : ''];
  if (r.retryAt) bits.push(`next try ${until(r.retryAt, h)}`);
  if (r.state !== 'off' && r.uri !== 'webrtc:peers' && !r.uri.startsWith('nearby:')) bits.push(r.okAt == null ? 'has not succeeded since the app was opened' : r.state === 'carrying' || r.state === 'ok' ? `last succeeded ${since(r.okAt, h)}` : `<b>last succeeded ${since(r.okAt, h)}</b>`);
  const role = r.uri.startsWith('webrtc:') || r.uri.startsWith('nearby:') || r.uri.startsWith('file:') ? '' : r.keeps ? (r.local ? 'On this computer. ' : 'Keeps a copy. ') : 'Introduces devices only. ';
  return `<details class="dm-route s-${r.state}" data-k="${h.esc(r.uri)}"><summary><i class="dm-wire" aria-hidden="true"></i><span class="dm-what"><b>${h.esc(r.name)}</b>${r.where ? ` <span class="dm-where">${h.esc(r.where)}</span>` : ''}<small>${bits.filter(Boolean).join(' \u00b7 ')}</small></span><em>${h.esc(r.word)}</em></summary><div class="dm-sees">${h.esc(role + r.sees)}</div></details>`;
}
const LINK_WORD = { open: 'Connected straight now', trying: 'Calling it now', waiting: 'Not connected', none: 'No straight connection' };
function deviceHtml(d, h) {
  const bits = [];
  if (d.retryAt) bits.push(`last call did not connect \u00b7 next try ${until(d.retryAt, h)}`);
  if (d.theirTurn) bits.push('last call did not connect \u00b7 waiting for it to call');
  if (d.link !== 'open') bits.push(d.heardAt ? `its newest change here is from ${since(d.heardAt, h)}` : 'nothing it wrote has arrived here');
  return `<div class="dm-dev l-${d.link || 'none'}"><i class="dm-wire" aria-hidden="true"></i>${h.ic('broadcast')}<span class="dm-what"><b>${h.esc(d.name)}</b><small>${bits.join(' \u00b7 ')}</small></span><em>${h.esc(LINK_WORD[d.link || 'none'])}</em></div>`;
}

const SHORT = { webrtc: 'Straight link', nearby: 'Bluetooth', file: 'By file' };
const W = 340, BW = 150, BH = 46, ROW = 58, MID = W / 2;
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '\u2026' : s);
/**
 * the picture: the other devices above, this device in the middle, every route below. A coloured line is a route in its state, or a connection to a device that is open or
 * being called; a route that is not used, and a device with no straight connection, stand with no line at all. The trunk is only the way to the lines.
 */
export function pictureSvg(m, h) {
  const devRows = Math.ceil(m.devices.length / 2), meY = devRows * ROW + 8, top = meY + BH + 14, routeRows = Math.ceil(m.routes.length / 2), H = top + routeRows * ROW;
  const at = (i) => ({ x: i % 2 ? W - BW - 2 : 2, col: i % 2 });
  const lineTo = (x, col, cy) => `M${MID} ${cy}H${col ? x : x + BW}`;
  let trunk = '', lines = '', boxes = '';
  const box = (x, y, cls, k, a, b) => `<g class="dm-node ${cls}"${k ? ` data-k="${h.esc(k)}" onclick="devMapPick(this.dataset.k)"` : ''}><rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="9"/><text x="${x + 9}" y="${y + 19}">${h.esc(cut(a, 22))}</text><text class="dm-sub" x="${x + 9}" y="${y + 36}">${h.esc(cut(b, 27))}</text></g>`;
  let lowest = null, highest = null;
  m.routes.forEach((r, i) => {
    const { x, col } = at(i), y = top + Math.floor(i / 2) * ROW, cy = y + BH / 2, s = schemeOf(r.uri);
    if (r.state !== 'off' && r.state !== 'idle') { lines += `<path class="dm-line s-${r.state}" d="${lineTo(x, col, cy)}"/>`; lowest = cy; }
    boxes += box(x, y, `s-${r.state}`, r.uri, r.where || SHORT[s] || r.name, r.word);
  });
  m.devices.forEach((d, i) => {
    const { x, col } = at(i), y = (devRows - 1 - Math.floor(i / 2)) * ROW, cy = y + BH / 2;
    if (d.link) { lines += `<path class="dm-line l-${d.link}" d="${lineTo(x, col, cy)}"/>`; highest = highest === null ? cy : Math.min(highest, cy); }
    boxes += box(x, y, `dev l-${d.link || 'none'}`, '', d.name, LINK_WORD[d.link || 'none']);
  });
  if (lowest !== null) trunk += `M${MID} ${meY + BH}V${lowest}`;
  if (highest !== null) trunk += `M${MID} ${meY}V${highest}`;
  boxes += `<g class="dm-node me"><rect x="${MID - 70}" y="${meY}" width="140" height="${BH}" rx="23"/><text x="${MID}" y="${meY + 28}" text-anchor="middle">This device</text></g>`;
  const said = [...m.routes.map((r) => `${r.where || r.name}: ${r.word}`), ...m.devices.map((d) => `${d.name}: ${LINK_WORD[d.link || 'none']}`)].join('. ');
  return `<svg class="dm-pic" viewBox="0 -2 ${W} ${H + 4}" role="img" aria-label="${h.esc(`How this device is connected. ${said}`)}">${trunk ? `<path class="dm-trunk" d="${trunk}"/>` : ''}${lines}${boxes}</svg>`;
}

/** the whole map. `h` is the page's { esc, ic }. */
export function mapHtml(m, h) {
  const v = m.verdict;
  let out = `<div class="nstat ${v.tone === 'off' ? 'solo' : v.tone}">${h.ic(v.tone === 'ok' ? 'check-circle' : v.tone === 'off' ? 'lock-simple' : 'warning')}<div><b>${h.esc(v.title)}</b><small>${h.esc(v.detail)}</small></div></div>`;
  out += `<div class="card dm">${pictureSvg(m, h)}<div class="dm-tree">`;
  for (const g of m.groups) out += `<section class="dm-group">${g.key !== 'devices' && g.routes.length < 2 ? '' : `<h4>${h.esc(g.name)}${g.key !== 'devices' ? ` <small>${h.esc(`${plural(g.routes.length, 'route')}, one provider: they can fail together`)}</small>` : ''}</h4>`}${g.routes.map((r) => routeHtml(r, h)).join('')}</section>`;
  out += '</div>';
  if (m.devices.length) out += `<div class="dm-devs"><h4>Your other devices</h4>${m.devices.map((d) => deviceHtml(d, h)).join('')}</div>`;
  out += '</div>';
  out += `<details class="setmore" data-k="about"><summary>How this is judged</summary><div class="note u-my4">${h.esc('From calls this app made since it was opened. A place counts when it keeps a copy and answered in the last 2 minutes; places run by one provider count once, and providers are told apart by their names, so two names on one company\u2019s machines would count twice. Your own internet connection is not counted: if it fails, this device still has its copy. Tap a route to see what it can see.')}</div>`;
  if (m.log.length) out += `<div class="note u-my4">Recent straight-connection attempts:</div><div class="dm-log">${m.log.map((e) => `<div>${since(e.at, h)} \u00b7 ${h.esc(e.text)}</div>`).join('')}</div>`;
  return out + '</details>';
}

/** what a `data-since` or `data-until` reads at `now` */
export function timeWords(t, now, ahead = false) {
  const s = Math.max(0, Math.round((ahead ? t - now : now - t) / 1000));
  const n = s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`;
  return ahead ? (s < 1 ? 'now' : `in ${n}`) : s < 2 ? 'just now' : `${n} ago`;
}
