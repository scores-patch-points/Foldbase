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
  mailbox: { name: 'Mailbox', keeps: true, sees: SIGN_IN }, outlook: { name: 'Microsoft 365 mail', keeps: true, sees: SIGN_IN }, jmap: { name: 'Fastmail', keeps: true, sees: SIGN_IN }, gmail: { name: 'Google', keeps: true, sees: SIGN_IN },
  gdrive: { name: 'Google Drive', keeps: true, sees: SIGN_IN }, filen: { name: 'Filen', keeps: true, sees: SIGN_IN }, matrix: { name: 'Matrix server', keeps: true, sees: SIGN_IN },
  reticulum: { name: 'Radio mesh', keeps: true, sees: 'The mesh carries sealed data. Who passes it on can see that something was sent, and how much.' },
  nostrbox: { name: 'Public relay (Nostr)', keeps: true, sees: 'Small locked changes, how many there are and when they came, and your network address. It may drop them, and it cannot be made to delete them.' },
  nostr: { name: 'Introducer (Nostr)', keeps: false, sees: 'Only a short sealed note that helps two devices find each other. It sees your network address and when. It keeps nothing of your Foldbase.' },
  ap: { name: 'Introducer (ActivityPub)', keeps: false, sees: 'Only a short sealed note that helps two devices find each other. It sees the account that left it, your network address and when.' },
  atproto: { name: 'Introducer (ATProto)', keeps: false, sees: 'Only a short sealed note that helps two devices find each other. It sees the account that left it, your network address and when.' },
  webrtc: { name: 'Straight to a device', keeps: false, sees: 'No place holds anything. The two devices see each other\u2019s network address. A server that helps them find their addresses sees yours, and a pass-through server, if one is set, sees sealed data and timing.' },
  nearby: { name: 'Bluetooth, to a phone beside this one', keeps: false, sees: 'No internet and no company. Someone close by with a radio can tell two devices are talking, and when; not what is said.' },
  file: { name: 'By a file you carry', keeps: false, sees: 'Only whoever you hand the file to. It is sealed.' },
};
const schemeOf = (uri) => String(uri).split(':')[0];
// a relay holds what passes through it so that the other device can fetch it; it is not where a space is kept
const RELAY_HOLDS = 'Holds sealed pieces to pass on. Not permanent: a relay may empty when it restarts, and devices put their pieces back. ';
const kindOf = (uri) => KINDS[schemeOf(uri)] || { name: schemeOf(uri), keeps: false, sees: PLACE_SEES };
const whereOf = (uri) => { const s = schemeOf(uri); if (['filen', 'outlook', 'gmail', 'gdrive', 'webrtc', 'nearby', 'file', 'reticulum', 'lxmf'].includes(s)) return ''; const h = hostOf(String(uri).slice(s.length + 1)); return h || ''; };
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

/** a place by its full host, as a person would know it ("matrix.foldbase.org"); providers are still counted by operator */
const placeName = (r) => r.host || r.providerName;
/** the places that keep the space and have answered lately, the quickest first */
const answering = (routes, now) => routes.filter((r) => r.keeps && !r.local && r.state !== 'off' && r.keptAt != null && now - r.keptAt < FRESH_MS && !r.broken).sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity));
/** the places that keep a copy and are not answering now: what is being tried */
const trying = (routes, good) => [...new Set(routes.filter((r) => r.keeps && !r.local && r.state !== 'off' && !good.includes(r)).map(placeName))];

/**
 * the answer at the top: what works, then what is being done about the rest. { tone: ok | bad | off, title, detail, paths }. `paths` counts separate providers that keep the space and answered lately.
 * Alarm is kept for when nothing gets through at all.
 */
export function verdict(routes, snap, now, links = [], inStep = false) {
  const v = judged(routes, snap, now, links, inStep), n = snap.shared && !snap.removed ? answering(routes, now).length : 0;
  // the one line: routes are counted, each place that keeps the space and answered lately (two run by one provider are two routes and one provider: `paths`)
  return { ...v, line: n ? `Connected \u00b7 ${plural(n, 'route')}` : v.tone === 'ok' ? 'Connected straight' : v.title };
}
function judged(routes, snap, now, links, inStep) {
  if (!snap.shared) return { tone: 'off', paths: 0, title: 'Only on this device so far', detail: 'Add a device or a place to keep it, so that losing this one does not lose it.' };
  if (snap.removed) return { tone: 'bad', paths: 0, title: 'This device was removed from this Foldbase', detail: 'It gets nothing new.' };
  const good = answering(routes, now), paths = new Set(good.map((r) => r.provider)).size, others = trying(routes, good);
  const look = others.length ? `Looking for another: trying ${listed(others)}.` : 'There is no other place to try yet. You can add one under Settings, Devices.';
  const straight = links.length ? ` Also connected straight to ${listed(links)}.` : '', step = inStep ? ' In step with your devices.' : '';
  if (paths >= 2) return { tone: 'ok', paths, title: `Connected: ${paths} separate providers answering`, detail: `${plural(good.length, 'route')}, run by ${plural(paths, 'separate provider')}: ${good.map(placeName).join(', ')}. If one provider goes quiet, the others carry on.${straight}${step}` };
  if (paths === 1) return { tone: 'ok', paths, title: `Connected through ${placeName(good[0])}`, detail: `One path so far. ${look}${straight}${step}` };
  if (links.length) return { tone: 'ok', paths, title: `Connected straight to ${listed(links)}`, detail: `No place is answering just now. ${others.length ? `Still trying ${listed(others)}.` : look}` };
  if (!routes.some((r) => r.broken || r.state === 'failing' || r.state === 'waiting') && others.length) return { tone: 'off', paths, title: 'Connecting\u2026', detail: `Trying ${listed(others)}.` };
  return { tone: 'bad', paths, title: 'Nothing is getting through just now', detail: `This device keeps its own copy. ${others.length ? `Still trying ${listed(others)}.` : look}` };
}

/**
 * the McCauley rule (commons-escape.mjs) as it stands for this space now: { rule, lines }. For changes it rests on what each place was seen to hold (engine linkMap `holds`): every change is sent to every place,
 * so the next one is a place that already has them, or is still being filled. For files it rests on the redundancy organ's count (redundancy.mjs).
 */
export function escapeWords(routes, snap, now) {
  if (!snap.shared || snap.removed) return null;
  const good = answering(routes, now), first = good[0], next = first && good.find((r) => r.provider !== first.provider), others = trying(routes, good), lines = [];
  if (next) lines.push(`If ${placeName(first)} goes quiet, next is ${placeName(next)}${next.holds === true ? ', which was holding your changes when last looked' : next.holds === false ? ', which is still being given your newest changes' : ''}.`);
  else if (first) lines.push(`If ${placeName(first)} goes quiet there is no next place yet${others.length ? `; ${listed(others)} ${others.length === 1 ? 'is' : 'are'} being tried` : ''}.`);
  else lines.push('No place is answering, so there is no next one yet. This device holds its own copy.');
  if (snap.filesAtRisk) lines.push(`${plural(snap.filesAtRisk, 'file is', 'files are')} still with only one provider.`);
  return { rule: 'McCauley rule: nothing is left in one place without knowing where it goes next.', lines };
}

// the protocol a route speaks, read from its own address (which is what picks the code that talks to it: engine.mjs rawAdapters), never from what the host is called
const web = (rest) => (/^https:/i.test(rest) ? 'HTTPS' : /^http:/i.test(rest) ? 'HTTP' : '');   // regex-ok: the address's own scheme
const FIXED = { matrix: 'Matrix (over HTTPS)', outlook: 'Microsoft Graph (over HTTPS)', jmap: 'JMAP (over HTTPS)', gmail: 'Gmail (IMAP, sealed)', gdrive: 'Google Drive API (over HTTPS)', filen: 'Filen API (over HTTPS)', reticulum: 'Reticulum', lxmf: 'LXMF', ap: 'ActivityPub (over HTTPS)', atproto: 'AT Protocol (over HTTPS)', nearby: 'Bluetooth', file: 'File, carried by hand' };
export function protocolOf(uri) {
  const s = schemeOf(uri), rest = String(uri).slice(s.length + 1);
  if (s === 'relay') return `${web(rest) || 'HTTP'} relay`;
  if (s === 'http') return 'HTTP relay';
  if (s === 'mailbox') return `${web(rest) || 'HTTPS'} mailbox`;
  if (s === 'lora') return `LoRa gateway (over ${web(rest) || 'HTTP'})`;
  if (s === 'nostr' || s === 'nostrbox') return /^ws:/i.test(rest) ? 'Nostr over WebSocket (not encrypted)' : 'Nostr over WebSocket';   // regex-ok: as above
  if (s === 'webrtc') return 'WebRTC';
  return FIXED[s] || s;
}
/** what an open straight link goes over, from the connection's own report (direct.mjs `pathOf`); plain "WebRTC" until it has said */
const PATH = { turn: 'WebRTC via TURN', local: 'WebRTC (straight, same network)', direct: 'WebRTC (straight)' };
const pathWord = (path) => PATH[path] || 'WebRTC';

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
    return { uri: r.uri, proto: r.uri === 'webrtc:peers' && peers.length ? [...new Set(peers.map((x) => pathWord(x.path)))].join(', ') : protocolOf(r.uri), name: k.name, where, keeps: k.keeps, sees: k.sees, local: !!r.local, provider, providerName: PROVIDER[provider] || provider, keptAt: a.keptAt ?? null, host: where, holds: r.holds ?? null, ms: r.ms ?? null, broken: a.failAt != null && (a.keptAt == null || a.failAt >= a.keptAt), ...s };
  });
  // the node's TURN server: a way for two devices that cannot reach each other. Its use is not observed, so it is never shown working: only set up, not used, or run out
  const turn = snap.turn;
  if (turn) {
    const off = turn.private ? 'left out: "Use no outside services" is on' : turn.own ? 'this Foldbase has set its own video relay, which is used instead' : directOff;
    const day = turn.expires ? new Date(turn.expires).toISOString().slice(0, 10) : '';
    const s = turn.expired ? { state: 'failing', word: 'Expired', why: `its password ran out on ${day}; whoever runs this node has to renew it` } : off ? { state: 'off', word: 'Not used', why: off } : { state: 'idle', word: 'Set up', why: day ? `password good until ${day}; whether it is carrying anything is not seen` : 'whether it is carrying anything is not seen' };
    routes.push({ uri: `turn:${turn.host}`, proto: 'TURN (for WebRTC)', name: 'Pass-through (TURN)', where: turn.host, keeps: false, local: false, provider: operatorOf(`turn:${turn.host}`), providerName: operatorOf(`turn:${turn.host}`), keptAt: null, okAt: null, ...s,
      sees: 'Only connections straight between devices that cannot reach each other pass through it. It sees sealed data, each device\u2019s network address, and timing.' });
  }
  // the server that tells a device its own outside address, for a straight connection. Asked by the browser itself: whether it answered is not seen
  if (snap.stun) routes.push({ uri: `stun:${snap.stun.host}`, proto: 'STUN', name: 'Address finder', where: snap.stun.host, keeps: false, local: false, provider: operatorOf(`stun:${snap.stun.host}`), providerName: operatorOf(`stun:${snap.stun.host}`), keptAt: null, okAt: null,
    ...(directOff ? { state: 'off', word: 'Not used', why: directOff } : { state: 'idle', word: 'Set up', why: 'asked by the browser when it connects straight; whether it answered is not seen' }),
    sees: 'It sees this device\u2019s network address and when it asked. None of your Foldbase goes to it.' });
  const byId = new Map();
  for (const d of (sync && sync.devices) || []) if (!d.self) byId.set(d.device.replace(/^guest\./, ''), { name: d.name || `Device ${d.device.replace(/^guest\./, '').slice(0, 4)}`, heardAt: d.heardAt || null });
  const linked = snap.linked || [], called = (id, name) => name || `Linked device ${id.slice(0, 4)}`;
  for (const l of linked) { const was = byId.get(l.id); byId.set(l.id, { name: l.name || (was && was.name) || called(l.id), heardAt: was ? was.heardAt : null }); }
  for (const id of [...peers.map((p) => p.id), ...dialing.trying]) if (!byId.has(id)) byId.set(id, { name: `Device ${id.slice(0, 4)}`, heardAt: null });
  const devices = [...byId].map(([id, d]) => {
    const open = peers.some((p) => p.id === id), trying = dialing.trying.includes(id), wait = dialing.waiting.find((w) => w.id === id);
    const link = open ? 'open' : trying ? 'trying' : wait ? 'waiting' : null;
    return { id, name: d.name, heardAt: d.heardAt, link, proto: pathWord(open ? peers.find((p) => p.id === id).path : null), ...(link === 'waiting' && wait.calls ? { retryAt: wait.next } : {}), ...(link === 'waiting' && !wait.calls ? { theirTurn: true } : {}) };
  });
  const nodes = [
    ...devices.map((d) => ({ k: `d:${d.id}`, kind: 'devices', name: d.name, proto: d.proto, where: '', state: d.link === 'open' ? 'ok' : d.link || 'idle', word: LINK_WORD[d.link || 'none'], why: d.link === 'waiting' ? (d.theirTurn ? 'last call did not connect; waiting for it to call' : 'last call did not connect') : '', okAt: null, retryAt: d.retryAt, heardAt: d.heardAt, link: d.link,
      sees: 'Your own device: it can read your Foldbase. While connected straight, it also sees this device\u2019s network address.' })),
    ...routes.map((r) => {
      const s = schemeOf(r.uri), turn = s === 'turn' || s === 'stun', way = turn || !r.provider, kind = way ? 'ways' : r.keeps ? 'places' : 'intro';
      const why = r.uri === 'webrtc:peers' && snap.directAuto ? 'Turned on by the app, to have a way with no company in between. It can be turned off in Settings. ' : (snap.routes || []).some((x) => x.uri === r.uri && x.added) ? 'Added by the app: a default place, so that there is more than one. ' : '';
      const role = why + (way ? '' : r.keeps ? (r.local ? 'On this computer. ' : /^(relay|http):/.test(r.uri) ? RELAY_HOLDS : 'Keeps a copy. ') : 'Introduces devices only. ');
      return { k: r.uri, proto: r.proto, kind, name: r.where || SHORT[s] || r.name, where: r.where ? r.name : '', state: r.state, word: r.word, why: r.why, okAt: r.okAt, retryAt: r.retryAt, timed: !way && !turn, provider: r.provider, providerName: r.providerName, sees: role + r.sees, added: why ? 'added by the app' : '' };
    }),
  ];
  const groups = GROUPS.map(([key, title, icon]) => {
    const own = nodes.filter((n) => n.kind === key).sort((a, b) => a.providerName?.localeCompare(b.providerName || '') || a.name.localeCompare(b.name) || a.k.localeCompare(b.k));   // by name, never by state: a row stays where it is when its state changes
    const count = {}; for (const n of own) count[n.state] = (count[n.state] || 0) + 1;
    return { key, title, icon, nodes: own, count, line: ['carrying', 'ok', 'trying', 'failing', 'waiting', 'quiet'].find((x) => count[x]) || 'none' };
  }).filter((g) => g.nodes.length);
  // what connects this device to each linked one, from what was seen: the ways its changes actually arrived, and the straight link with its real reason when there is none
  const lagOf = new Map(((sync && sync.devices) || []).filter((d) => !d.self).map((d) => [d.device.replace(/^guest\./, ''), ['unheard', 'mirror'].includes(d.level) ? null : d.lag]));   // regex-ok: writer format
  const links = linked.map((l) => {
    const d = devices.find((x) => x.id === l.id), wait = dialing.waiting.find((w) => w.id === l.id);
    const from = Object.entries(l.arrived || {}).filter(([uri]) => uri !== 'webrtc:peers').map(([uri, at]) => ({ uri, at, name: whereOf(uri) || SHORT[schemeOf(uri)] || protocolOf(uri), proto: protocolOf(uri) }));
    if ((l.arrived || {})['webrtc:peers']) from.push({ uri: 'webrtc:peers', at: l.arrived['webrtc:peers'], name: 'straight from it', proto: 'WebRTC' });
    from.sort((a, b) => b.at - a.at);
    const why = directOff ? directOff : d.link === 'trying' ? 'calling it now' : wait ? (!wait.calls ? 'it is the one that calls, and the last try did not connect' : wait.kind === 'open' ? 'it answered, but the two networks did not connect' : 'it did not answer the last call (its app may be closed, or straight connections off there)') : 'no call has been made yet';
    return { id: l.id, name: d.name, from, last: from.length ? from[0].at : null, heardAt: d.heardAt, lag: lagOf.has(l.id) ? lagOf.get(l.id) : null, marked: lagOf.has(l.id), direct: d.link === 'open' ? { open: true, words: `Connected straight: ${d.proto}.` } : { open: false, words: `No direct link: ${why}.` } };
  });
  return { links, routes, devices, nodes, groups, problems: nodes.filter(isProblem).sort((a, b) => (a.state !== 'failing') - (b.state !== 'failing') || a.name.localeCompare(b.name)), verdict: verdict(routes, snap, now, devices.filter((d) => d.link === 'open').map((d) => d.name), !!sync && sync.level === 'in-sync'), escape: escapeWords(routes, snap, now), log: (snap.log || []).slice(-8) };
}

const since = (t, h) => `<span data-since="${h.esc(t)}"></span>`, until = (t, h) => `<span data-until="${h.esc(t)}"></span>`;

const FEW = 4;   // typed gap: hand-set. With more linked devices than this each folds to its name
function linkHtml(l, h, fold) {
  const names = [...new Set(l.from.map((f) => f.name))];
  const through = l.from.length ? l.from.map((f) => `<span class="dm-via">${h.esc(f.name)} <span class="dm-proto">${h.esc(f.proto)}</span></span>`).join('') : '<span class="dm-via none">nothing seen yet</span>';
  const heard = l.from.length ? `Last new from it ${since(l.last, h)}, through ${h.esc(listed(names))}.` : `Nothing new from it has been seen arriving by any route.${l.heardAt ? ` The newest change it wrote, held here, is from ${since(l.heardAt, h)}.` : ''}`;
  const has = l.lag === 0 ? 'It has shown it has your changes.' : l.lag > 0 ? `It has not yet shown it has ${plural(l.lag, 'change')} held here.` : l.marked ? 'It has written nothing that shows what it has.' : 'Whether it has your changes is checked once you mark it as yours.';
  const body = `<div class="dm-path"><span class="dm-end">${h.esc(l.name)}</span><span class="dm-mid" aria-label="its changes arrived through">${through}</span><span class="dm-end">This device</span></div><p>${heard}</p><p>${h.esc(has)} Which route it reads them by is not visible from here.</p><p class="dm-direct${l.direct.open ? ' on' : ''}">${h.esc(l.direct.words)}</p>`;
  return fold ? `<details class="dm-link" data-k="l:${h.esc(l.id)}"><summary><b>${h.esc(l.name)}</b><small>${l.last ? `last new ${since(l.last, h)}` : 'nothing seen yet'}</small></summary>${body}</details>` : `<div class="dm-link">${body}</div>`;
}
const shape = (state, h, k = '') => `<i class="dm-s s-${state}" aria-hidden="true"${k ? ` data-k="${h.esc(k)}" onclick="event.preventDefault();devMapPick(this.dataset.k)"` : ''}></i>`;
function when(n, h) {
  const bits = [n.why ? h.esc(n.why) : ''];
  if (n.retryAt) bits.push(`next try ${until(n.retryAt, h)}`);
  if (n.kind === 'devices' && n.link !== 'open') bits.push(n.heardAt ? `newest change here ${since(n.heardAt, h)}` : 'nothing it wrote has arrived here');
  if (n.timed && n.state !== 'off') bits.push(n.okAt == null ? 'no success since the app was opened' : n.state === 'carrying' || n.state === 'ok' ? `last succeeded ${since(n.okAt, h)}` : `<b>last succeeded ${since(n.okAt, h)}</b>`);
  return bits.filter(Boolean).join(' \u00b7 ');
}
function rowHtml(n, h) {
  const sub = [n.where ? h.esc(n.where) : '', n.added || '', when(n, h)].filter(Boolean).join(' \u00b7 ');
  return `<details class="dm-row s-${n.state}" data-k="${h.esc(n.k)}"><summary>${shape(n.state, h)}<span class="dm-what"><b>${h.esc(n.name)}</b><small><span class="dm-proto">${h.esc(n.proto)}</span> ${sub}</small></span><em>${h.esc(n.word)}</em></summary><div class="dm-sees">${h.esc(n.sees)}</div></details>`;
}
/** what a group holds, in words: "9 answering \u00b7 2 failing" */
export function countWords(g) {
  const words = g.key === 'devices' ? { ok: 'connected', idle: 'not connected', trying: 'being called', waiting: 'waiting' } : { carrying: 'carrying', ok: 'answering', trying: 'trying', quiet: 'quiet', idle: 'not tried', off: 'not used', failing: 'failing', waiting: 'waiting' };
  const n = { ...g.count }; if (n.carrying && n.ok !== undefined) { n.ok += n.carrying; delete n.carrying; }
  return ['failing', 'waiting', 'trying', 'carrying', 'ok', 'quiet', 'idle', 'off'].filter((x) => n[x]).map((x) => `${n[x]} ${words[x] || x}`).join(' \u00b7 ');
}
function groupHtml(g, h) {
  const bad = g.nodes.filter(isProblem).length, live = g.nodes.filter((n) => n.state === 'ok' || n.state === 'carrying').length;
  const pill = bad ? `<em class="dm-pill wait">${bad} not answering</em>` : live ? '<em class="dm-pill ok">Working</em>' : '<em class="dm-pill">Not in use</em>';
  // a few are named on the card itself; many are a mark each, so sixty take the room of a few lines
  const face = g.nodes.length <= 6 ? `<span class="dm-names">${g.nodes.map((n) => `<span class="dm-name">${shape(n.state, h)}<span>${h.esc(n.name)} <span class="dm-proto">${h.esc(n.proto)}</span></span></span>`).join('')}</span>`
    : `<span class="dm-marks">${g.nodes.map((n) => `<span title="${h.esc(`${n.name} (${n.proto}): ${n.word}`)}">${shape(n.state, h, n.k)}</span>`).join('')}</span>`;
  const shared = (p) => g.nodes.filter((n) => n.provider === p).length;
  let last = null, rows = '';
  for (const n of g.nodes) {
    if (n.provider && n.provider !== last && shared(n.provider) > 1) rows += `<h4>${h.esc(n.providerName)} <small>${h.esc(`${shared(n.provider)} routes, one provider: they can fail together`)}</small></h4>`;
    last = n.provider; rows += rowHtml(n, h);
  }
  return `<details class="dm-g l-${g.line}" data-k="g:${g.key}"><summary><span class="dm-head">${h.ic(g.icon)}<b>${h.esc(g.title)}</b><span class="dm-n">${g.nodes.length}</span></span>${pill}<small>${h.esc(countWords(g))}</small>${face}</summary><div class="dm-list" data-s="${g.key}">${rows}</div></details>`;
}

/**
 * the top of the page: one quiet line, with everything behind a tap on it. Only a real loss of sync (tone 'bad') is said aloud. A way that fails while others carry is not a problem of its own:
 * it shows as a state on the map, and its reason is in the line's details.
 */
export function topHtml(m, h) {
  const v = m.verdict;
  const why = [...(m.escape ? m.escape.lines : []), ...m.problems.slice(0, 3).map((n) => `${n.name}: ${n.word}${n.why ? `, ${n.why}` : ''}.`), ...(m.problems.length > 3 ? [`${m.problems.length - 3} more are not answering.`] : [])];
  const more = `${why.map((l) => `<p>${h.esc(l)}</p>`).join('')}${m.escape ? `<small>${h.esc(m.escape.rule)}</small>` : ''}`;
  if (v.tone === 'bad') return `<div class="nstat bad">${h.ic('warning')}<div><b>${h.esc(v.title)}</b><small>${h.esc(v.detail)}</small></div></div>${more ? `<details class="dm-status" data-k="st"><summary><b>Details</b></summary><div class="dm-why">${more}</div></details>` : ''}`;
  return `<details class="dm-status ${v.tone}" data-k="st"><summary>${h.ic(v.tone === 'ok' ? 'check-circle' : 'lock-simple')}<b>${h.esc(v.line)}</b></summary><div class="dm-why"><p>${h.esc(v.detail)}</p>${more}</div></details>`;
}
/** the search box: drawn once and left alone, so typing is never interrupted */
export function toolsHtml(m, view = {}, h) {
  return m.nodes.length > 8 ? `<input type="search" class="txt dm-q" placeholder="${h.esc(`Search ${m.nodes.length} devices and routes`)}" aria-label="Search devices and routes" value="${h.esc(view.q || '')}" oninput="devMapSearch(this.value)">` : '';
}
const FILTERS = [['all', 'All'], ['bad', 'Not answering'], ['live', 'Working']];
const SHOWN = 40;   // typed gap: hand-set. More matches than this are not listed: the search narrows them
export function bodyHtml(m, h, view = {}) {
  const q = String(view.q || '').trim().toLowerCase(), f = view.f || 'all';
  let out = '';
  if (m.nodes.length > 8 || f !== 'all') out += `<div class="chips dm-chips">${FILTERS.map(([k, label]) => `<button type="button" class="chip" aria-pressed="${f === k}" data-k="f:${k}" onclick="devMapFilter('${k}')">${label}${k === 'bad' && m.problems.length ? ` ${m.problems.length}` : ''}</button>`).join('')}</div>`;
  if (q || f !== 'all') {
    const hit = m.groups.flatMap((g) => g.nodes).filter((n) => (f !== 'bad' || isProblem(n)) && (f !== 'live' || n.state === 'ok' || n.state === 'carrying') && (!q || `${n.name} ${n.proto} ${n.where} ${n.word} ${n.providerName || ''} ${n.k}`.toLowerCase().includes(q)));
    out += `<div class="card dm"><div class="dm-found">${h.esc(hit.length ? plural(hit.length, 'match', 'matches') : 'Nothing matches')}${hit.length > SHOWN ? h.esc(`, the first ${SHOWN} shown`) : ''}</div><div class="dm-list" data-s="found">${hit.slice(0, SHOWN).map((n) => rowHtml(n, h)).join('')}</div></div>`;
  } else {
    out += (m.links || []).map((l) => linkHtml(l, h, m.links.length > FEW)).join('');
    out += `<div class="dm dm-map"><div class="dm-hub">${h.ic('broadcast')}<b>This device</b></div><div class="dm-groups" style="--n:${m.groups.length}">${m.groups.map((g) => groupHtml(g, h)).join('')}</div></div>`;
  }
  out += `<details class="setmore" data-k="about"><summary>How this is judged</summary><div class="note u-my4">${h.esc('From calls this app made since it was opened. A place counts when it holds what you send for the others to fetch and answered in the last 2 minutes (a relay holds it only until it restarts, and is then filled again); places run by one provider count once, and providers are told apart by their names, so two names on one company\u2019s machines would count twice. Your own internet connection is not counted: if it fails, this device still has its copy. A line is coloured only for something observed. Open a row to see what that route can see.')}</div>`;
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
