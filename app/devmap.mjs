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

const listed = (names, n = 3) => (names.length <= n ? names.join(' and ') : `${names.slice(0, n).join(', ')} and ${names.length - n} more`);

/** the one line: could you still reach your stuff if any one thing failed? { tone: ok | warn | bad | off, title, detail } */
export function verdict(routes, snap, now, links = []) {
  if (!snap.shared) return { tone: 'off', title: 'No: your stuff is only on this device', detail: 'Add a device or a place to keep it, so that losing this one does not lose it.' };
  if (snap.removed) return { tone: 'bad', title: 'No: this device was removed from the space', detail: 'It gets nothing new.' };
  const good = new Map();
  for (const r of routes) if (r.keeps && !r.local && r.state !== 'off' && r.keptAt != null && now - r.keptAt < FRESH_MS && !r.broken) good.set(r.provider, r.providerName);
  const names = [...good.values()];
  if (names.length >= 2) return { tone: 'ok', title: `Yes: ${names.length} separate places answered lately`, detail: `${listed(names)}. If one failed, your devices could still pass changes on through another.` };
  const straight = links.length ? ` This device is also connected straight to ${listed(links)}, which lasts only while both stay on.` : '';
  if (names.length === 1) return { tone: 'warn', title: `No: only ${names[0]} answered lately`, detail: `If it failed, ${links.length ? 'only a straight connection would be left.' : 'your devices could not pass changes to each other. This device keeps its own copy.'}${straight}` };
  return { tone: 'bad', title: 'No: no place that keeps your stuff has answered lately', detail: `This device keeps its own copy.${straight || ' Nothing new reaches your other devices until a route answers.'}` };
}

const SHORT = { webrtc: 'Straight link', nearby: 'Bluetooth', file: 'By file' };
const LINK_WORD = { open: 'Connected straight', trying: 'Calling now', waiting: 'Not connected', none: 'No straight link' };
const GROUPS = [['devices', 'Your devices', 'broadcast'], ['places', 'Relays and mailboxes', 'hard-drives'], ['intro', 'Introducers', 'users-three'], ['ways', 'Direct and nearby', 'link-simple']];
const isProblem = (n) => n.state === 'failing' || n.state === 'waiting';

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
  const nodes = [
    ...devices.map((d) => ({ k: `d:${d.id}`, kind: 'devices', name: d.name, where: '', state: d.link === 'open' ? 'ok' : d.link || 'idle', word: LINK_WORD[d.link || 'none'], why: d.link === 'waiting' ? (d.theirTurn ? 'last call did not connect; waiting for it to call' : 'last call did not connect') : '', okAt: null, retryAt: d.retryAt, heardAt: d.heardAt, link: d.link,
      sees: 'Your own device: it can read your space. While connected straight, it also sees this device\u2019s network address.' })),
    ...routes.map((r) => {
      const s = schemeOf(r.uri), way = !r.provider, kind = way ? 'ways' : r.keeps ? 'places' : 'intro';
      const role = way ? '' : r.keeps ? (r.local ? 'On this computer. ' : 'Keeps a copy. ') : 'Introduces devices only. ';
      return { k: r.uri, kind, name: r.where || SHORT[s] || r.name, where: r.where ? r.name : '', state: r.state, word: r.word, why: r.why, okAt: r.okAt, retryAt: r.retryAt, timed: !way, provider: r.provider, providerName: r.providerName, sees: role + r.sees };
    }),
  ];
  const groups = GROUPS.map(([key, title, icon]) => {
    const own = nodes.filter((n) => n.kind === key).sort((a, b) => a.providerName?.localeCompare(b.providerName || '') || a.name.localeCompare(b.name) || a.k.localeCompare(b.k));   // by name, never by state: a row stays where it is when its state changes
    const count = {}; for (const n of own) count[n.state] = (count[n.state] || 0) + 1;
    return { key, title, icon, nodes: own, count, line: ['carrying', 'ok', 'trying', 'failing', 'waiting', 'quiet'].find((x) => count[x]) || 'none' };
  }).filter((g) => g.nodes.length);
  return { routes, devices, nodes, groups, problems: nodes.filter(isProblem).sort((a, b) => (a.state !== 'failing') - (b.state !== 'failing') || a.name.localeCompare(b.name)), verdict: verdict(routes, snap, now, devices.filter((d) => d.link === 'open').map((d) => d.name)), log: (snap.log || []).slice(-8) };
}

const since = (t, h) => `<span data-since="${h.esc(t)}"></span>`, until = (t, h) => `<span data-until="${h.esc(t)}"></span>`;
const shape = (state, h, k = '') => `<i class="dm-s s-${state}" aria-hidden="true"${k ? ` data-k="${h.esc(k)}" onclick="event.preventDefault();devMapPick(this.dataset.k)"` : ''}></i>`;
function when(n, h) {
  const bits = [n.why ? h.esc(n.why) : ''];
  if (n.retryAt) bits.push(`next try ${until(n.retryAt, h)}`);
  if (n.kind === 'devices' && n.link !== 'open') bits.push(n.heardAt ? `newest change here ${since(n.heardAt, h)}` : 'nothing it wrote has arrived here');
  if (n.timed && n.state !== 'off') bits.push(n.okAt == null ? 'no success since the app was opened' : n.state === 'carrying' || n.state === 'ok' ? `last succeeded ${since(n.okAt, h)}` : `<b>last succeeded ${since(n.okAt, h)}</b>`);
  return bits.filter(Boolean).join(' \u00b7 ');
}
function rowHtml(n, h) {
  const sub = [n.where ? h.esc(n.where) : '', when(n, h)].filter(Boolean).join(' \u00b7 ');
  return `<details class="dm-row s-${n.state}" data-k="${h.esc(n.k)}"><summary>${shape(n.state, h)}<span class="dm-what"><b>${h.esc(n.name)}</b><small>${sub}</small></span><em>${h.esc(n.word)}</em></summary><div class="dm-sees">${h.esc(n.sees)}</div></details>`;
}
/** what a group holds, in words: "9 answering \u00b7 2 failing" */
export function countWords(g) {
  const words = g.key === 'devices' ? { ok: 'connected', idle: 'not connected', trying: 'being called', waiting: 'waiting' } : { carrying: 'carrying', ok: 'answering', trying: 'trying', quiet: 'quiet', idle: 'not tried', off: 'not used', failing: 'failing', waiting: 'waiting' };
  const n = { ...g.count }; if (n.carrying && n.ok !== undefined) { n.ok += n.carrying; delete n.carrying; }
  return ['failing', 'waiting', 'trying', 'carrying', 'ok', 'quiet', 'idle', 'off'].filter((x) => n[x]).map((x) => `${n[x]} ${words[x] || x}`).join(' \u00b7 ');
}
function groupHtml(g, h) {
  const bad = g.nodes.filter(isProblem).length, live = g.nodes.filter((n) => n.state === 'ok' || n.state === 'carrying').length;
  const pill = bad ? `<em class="dm-pill ${g.count.failing ? 'bad' : 'wait'}">${plural(bad, 'problem')}</em>` : live ? '<em class="dm-pill ok">Working</em>' : '<em class="dm-pill">Not in use</em>';
  // a few are named on the card itself; many are a mark each, so sixty take the room of a few lines
  const face = g.nodes.length <= 6 ? `<span class="dm-names">${g.nodes.map((n) => `<span class="dm-name">${shape(n.state, h)}<span>${h.esc(n.name)}</span></span>`).join('')}</span>`
    : `<span class="dm-marks">${g.nodes.map((n) => `<span title="${h.esc(`${n.name}: ${n.word}`)}">${shape(n.state, h, n.k)}</span>`).join('')}</span>`;
  const shared = (p) => g.nodes.filter((n) => n.provider === p).length;
  let last = null, rows = '';
  for (const n of g.nodes) {
    if (n.provider && n.provider !== last && shared(n.provider) > 1) rows += `<h4>${h.esc(n.providerName)} <small>${h.esc(`${shared(n.provider)} routes, one provider: they can fail together`)}</small></h4>`;
    last = n.provider; rows += rowHtml(n, h);
  }
  return `<details class="dm-g l-${g.line}" data-k="g:${g.key}"><summary><span class="dm-head">${h.ic(g.icon)}<b>${h.esc(g.title)}</b><span class="dm-n">${g.nodes.length}</span></span>${pill}<small>${h.esc(countWords(g))}</small>${face}</summary><div class="dm-list" data-s="${g.key}">${rows}</div></details>`;
}

/** the answer, then whatever is wrong */
export function topHtml(m, h) {
  const v = m.verdict, p = m.problems;
  let out = `<div class="nstat ${v.tone === 'off' ? 'solo' : v.tone}">${h.ic(v.tone === 'ok' ? 'check-circle' : v.tone === 'off' ? 'lock-simple' : 'warning')}<div><b>${h.esc(v.title)}</b><small>${h.esc(v.detail)}</small></div></div>`;
  if (!p.length) return out + '<div class="dm-calm">Nothing is failing.</div>';
  out += `<div class="dm-attn"><div class="dm-attnhead">Needs attention <span class="dm-n">${p.length}</span></div>${p.slice(0, 3).map((n) => `<button type="button" class="dm-prob s-${n.state}" data-k="${h.esc(n.k)}" onclick="devMapPick(this.dataset.k)">${shape(n.state, h)}<span class="dm-what"><b>${h.esc(n.name)}</b><small>${h.esc(n.word)}${n.why ? ` \u00b7 ${h.esc(n.why)}` : ''}</small></span></button>`).join('')}`;
  if (p.length > 3) out += `<button type="button" class="dm-more" data-k="more" onclick="devMapFilter('bad')">${h.esc(`Show all ${p.length}`)}</button>`;
  return out + '</div>';
}
/** the search box: drawn once and left alone, so typing is never interrupted */
export function toolsHtml(m, view = {}, h) {
  return m.nodes.length > 8 ? `<input type="search" class="txt dm-q" placeholder="${h.esc(`Search ${m.nodes.length} devices and routes`)}" aria-label="Search devices and routes" value="${h.esc(view.q || '')}" oninput="devMapSearch(this.value)">` : '';
}
const FILTERS = [['all', 'All'], ['bad', 'Problems'], ['live', 'Working']];
const SHOWN = 40;   // typed gap: hand-set. More matches than this are not listed: the search narrows them
export function bodyHtml(m, h, view = {}) {
  const q = String(view.q || '').trim().toLowerCase(), f = view.f || 'all';
  let out = '';
  if (m.nodes.length > 8 || f !== 'all') out += `<div class="chips dm-chips">${FILTERS.map(([k, label]) => `<button type="button" class="chip" aria-pressed="${f === k}" data-k="f:${k}" onclick="devMapFilter('${k}')">${label}${k === 'bad' && m.problems.length ? ` ${m.problems.length}` : ''}</button>`).join('')}</div>`;
  if (q || f !== 'all') {
    const hit = m.groups.flatMap((g) => g.nodes).filter((n) => (f !== 'bad' || isProblem(n)) && (f !== 'live' || n.state === 'ok' || n.state === 'carrying') && (!q || `${n.name} ${n.where} ${n.word} ${n.providerName || ''} ${n.k}`.toLowerCase().includes(q)));
    out += `<div class="card dm"><div class="dm-found">${h.esc(hit.length ? plural(hit.length, 'match', 'matches') : 'Nothing matches')}${hit.length > SHOWN ? h.esc(`, the first ${SHOWN} shown`) : ''}</div><div class="dm-list" data-s="found">${hit.slice(0, SHOWN).map((n) => rowHtml(n, h)).join('')}</div></div>`;
  } else {
    out += `<div class="dm dm-map"><div class="dm-hub">${h.ic('broadcast')}<b>This device</b></div><div class="dm-groups" style="--n:${m.groups.length}">${m.groups.map((g) => groupHtml(g, h)).join('')}</div></div>`;
  }
  out += `<details class="setmore" data-k="about"><summary>How this is judged</summary><div class="note u-my4">${h.esc('From calls this app made since it was opened. A place counts when it keeps a copy and answered in the last 2 minutes; places run by one provider count once, and providers are told apart by their names, so two names on one company\u2019s machines would count twice. Your own internet connection is not counted: if it fails, this device still has its copy. A line is coloured only for something observed. Open a row to see what that route can see.')}</div>`;
  if (m.log.length) out += `<div class="note u-my4">Recent straight-connection attempts:</div><div class="dm-log">${m.log.map((e) => `<div>${since(e.at, h)} \u00b7 ${h.esc(e.text)}</div>`).join('')}</div>`;
  return out + '</details>';
}
/** the whole map, as one string. `h` is the page's { esc, ic }. */
export const mapHtml = (m, h, view = {}) => topHtml(m, h) + toolsHtml(m, view, h) + bodyHtml(m, h, view);

/** what a `data-since` or `data-until` reads at `now` */
export function timeWords(t, now, ahead = false) {
  const s = Math.max(0, Math.round((ahead ? t - now : now - t) / 1000));
  const n = s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`;
  return ahead ? (s < 1 ? 'now' : `in ${n}`) : s < 2 ? 'just now' : `${n} ago`;
}
