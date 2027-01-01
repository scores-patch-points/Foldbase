// heimdall.mjs: what passed through Foldbase today, as rows for one screen (heimdall-ui.js). Pure: no DOM, no engine, no clock of its own.
// It reads the records that are kept:
//   the AI record of the app       (hyphae/ai-journal.mjs, `acct-ai+`): each question to a model, by which door
//   the AI record of the keeper    (connect/keeper.mjs): each call of an AI on a lease, and each one refused
//   the log                        what another device wrote, each webhook that came in (`auto-event+`), and, from the person's own account, what passed in and out of this page and of each app it runs (`app=`, flow-watch.js)
// WHAT IT CANNOT SAY, so the screen does not: which table an AI read (the record never holds a name), what a background helper of Foldbase fetched,
// or anything an AI saw by reading the screen or the disk. The time of a change is the clock of the device that made it.

const APP = 'app: ';
const TOOL = { space_overview: 'Counted tables and files', query: 'Read a table' };
const REASON = { 'no lease': ['Asked without a pass', 'no pass'], 'not allowed': ['Asked for something its pass does not open', 'not allowed'], 'not answered': ['Asked, and got no answer', 'it could not be answered'] };
const SEALED_DOORS = new Set(['chat-external', 'agent-sealed']);
const KIND = { word: 'name or word', email: 'email', phone: 'phone', secret: 'secret', number: 'number', url: 'link', date: 'date' };
const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const hourOf = (at) => Math.floor(at / 3_600_000);
export const deviceOf = (writer) => { const p = String(writer || '').split('.'); return p[0] === 'guest' ? p[1] : p[0]; };
export const startOfDay = (now) => new Date(now).setHours(0, 0, 0, 0);

/** one question or call, as a row */
function fromAi(r) {
  const door = String(r.door || ''), base = { g: 'AI', ai: true, at: r.at, key: r.id || `${r.at} ${r.lease} ${r.tool}`, agent: r.agent, count: 1 };
  if (r.lease || r.refused || door === 'mcp' || door === 'http') {
    const via = door === 'http' ? 'API' : 'MCP', who = r.agent === 'no lease' ? 'Unknown program' : r.agent;
    if (r.refused) { const [what, why] = REASON[r.refused] || ['Asked, and was refused', r.refused]; return { ...base, g: 'Stopped', ai: r.agent !== 'no lease', dir: 'In', who, what, door: via, status: 'Refused', lease: r.lease, why, facts: [['Sent back', 'nothing'], ['Reason', why]] }; }
    const kinds = Object.entries(r.kinds || {}).filter(([, k]) => k).map(([k, c]) => `${c} ${KIND[k] || k}`).join(', ');
    return { ...base, dir: 'Out', who, what: TOOL[r.tool] || 'Asked', door: via, status: r.sealed || r.tool === 'space_overview' ? 'Sealed' : 'Plain', lease: r.lease,
      facts: [['Sent as written', r.released], ['Sent as stand-ins', r.sealed], ['Held back', r.withheld], ...(kinds ? [['Stand-ins for', kinds]] : [])] };
  }
  const own = door.startsWith(APP) ? door.slice(APP.length) : door, sealed = SEALED_DOORS.has(own);
  const what = own === 'automation' ? 'Asked by an automation' : own.startsWith('agent') || own === 'opencode' ? 'A coding step' : 'You asked';
  return { ...base, dir: 'Out', who: r.agent, what, door: 'In app', status: sealed ? 'Sealed' : 'Plain',
    facts: sealed ? [['Went to', 'a model off your devices'], ['Sent as stand-ins', 'secrets, addresses, long numbers']] : own === 'opencode' ? [['Went to', 'OpenCode, which picks the model'], ['Words sent', 'as written']] : [['Went to', 'a model on your devices'], ['Words sent', 'as written']] };
}

/** the same thing over and over within an hour is one row that says how often */
function together(rows) {
  const out = [];
  for (const r of rows) {
    const p = out.at(-1);
    if (p && p.what === r.what && p.who === r.who && p.door === r.door && p.status === r.status && p.lease === r.lease && hourOf(p.at) === hourOf(r.at)) {
      p.count += r.count; p.at = r.at;   // its key stays the first one's, so a row that is open stays open
      p.facts = p.facts.map(([k, v], i) => [k, typeof v === 'number' && typeof r.facts[i]?.[1] === 'number' ? v + r.facts[i][1] : v]);
    } else out.push({ ...r, facts: r.facts.slice() });
  }
  return out;
}

const bytesOf = (b) => (b < 1000 ? n(b, 'byte') : b < 1e6 ? `${(b / 1e3).toFixed(1)} KB` : `${(b / 1e6).toFixed(1)} MB`);
/** what an app did, a row for each address, direction and thing within an hour. Only the address is ever recorded: never a page, a question or a word of what was sent */
function fromApp(m, e, nameOf) {
  const d = deviceOf(e.writer), who = String(e.body.name || e.body.app || 'An app').slice(0, 60); for (const f of Array.isArray(e.body.rows) ? e.body.rows.slice(0, 200) : []) {
    const times = Math.max(1, Math.floor(Number(f.n) || 1)), bytes = Math.max(0, Number(f.bytes) || 0), host = String(f.host || '').slice(0, 120), what = String(f.what || '').slice(0, 40), key = `app ${d} ${e.body.app} ${host} ${f.dir} ${what} ${!!f.ok} ${hourOf(e.ts)}`;
    const own = e.body.app === 'foldbase', r = m.get(key) || { g: own ? 'Foldbase' : f.ok ? 'Apps' : 'Stopped', app: own ? '' : String(e.body.app || ''), unsaid: false, has: new Set(), host, asks: what === 'a request', at: 0, key, count: 0, size: 0, dir: ['In', 'Out', 'Kept', 'Read'].includes(f.dir) ? f.dir : 'Out', who, what: `${what[0] ? what[0].toUpperCase() + what.slice(1) : 'Something'}, ${host}`, door: own ? 'Foldbase' : 'App', status: own ? 'Seen' : f.fake ? 'Faked' : f.dir === 'Read' ? (f.ok ? 'Read' : 'Stopped') : f.ok ? (f.dir === 'Kept' ? 'Encrypted' : 'Allowed') : 'Stopped', facts: [] };
    r.count += times; r.size = f.dir === 'Kept' ? bytes : r.size + bytes; r.unsaid ||= !!f.u; for (const h of Array.isArray(f.has) ? f.has.slice(0, 40) : []) r.has.add(String(h).slice(0, 44)); r.at = Math.max(r.at, e.ts); r.facts = [['Address', host], ['Times', r.count], ['Size', r.unsaid ? (r.size ? 'more than ' + bytesOf(r.size) : 'not known') : bytesOf(r.size)], ['On', nameOf(d) || 'this device'], ...(r.has.size ? [[f.ok ? 'Had in it' : 'Would have had', [...r.has].join(', ')]] : []), ...(f.fake ? [['Given', 'a common value, not yours']] : f.ok ? [] : [['Sent', 'nothing']])]; m.set(key, r);
  }
}

/**
 * ai: rows of the app's own record. kept: rows of the keeper's, or null when it was not looked at. log: the space's entries. me: this device's id. nameOf(id): a device's name.
 * Returns { rows (newest first), looks, by, stopped, reasons }.
 */
export function today({ ai = [], kept = null, log = [], me = '', nameOf = () => '', now = Date.now() }) {
  const from = startOfDay(now), seen = new Set(), all = [];
  for (const r of [...ai, ...(kept || [])]) { if (!r || !(r.at >= from) || r.at > now + 60_000 || (r.id && seen.has(r.id))) continue; if (r.id) seen.add(r.id); all.push(r); }   // the app tells the keeper its rows too: each once
  const asked = all.sort((a, b) => a.at - b.at).map(fromAi), looks = asked.filter((r) => r.status !== 'Refused'), no = asked.filter((r) => r.status === 'Refused');
  const tally = (rows, f) => { const m = new Map(); for (const r of rows) m.set(f(r), (m.get(f(r)) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const hooks = [], written = new Map(), apps = new Map();
  for (const e of log) {
    if (!(e.ts >= from) || e.ts > now + 60_000 || !e.body) continue;
    if (e.op === 'auto-event+') { hooks.push({ g: 'Apps', at: e.ts, key: e.id, count: 1, dir: 'In', who: 'Another app', what: `Sent something to ${String(e.body.path || 'a webhook').slice(0, 60)}`, door: 'Webhook', status: 'Plain', facts: [['Address', String(e.body.path || '').slice(0, 60)], ['Kept', 'in your Foldbase']] }); continue; }
    if (e.op === 'app=') { if (e.body.k === 'flow') fromApp(apps, e, nameOf); continue; }
    const d = deviceOf(e.writer); if (!d || d === me) continue;
    const at = `${d} ${hourOf(e.ts)}`, x = written.get(at) || written.set(at, { d, at: 0, count: 0, id: e.id }).get(at); x.count++; if (e.ts > x.at) x.at = e.ts;
  }
  const sync = [...written].map(([key, x]) => ({ g: 'Sync', at: x.at, key: `sync ${key}`, count: 1, dir: 'In', who: nameOf(x.d) || 'Another device', what: n(x.count, 'change'), door: 'Sync', status: 'Encrypted', facts: [['Changes', x.count], ['On the way', 'sealed end to end']] }));
  const ran = [...apps.values()], kept_ = ran.filter((r) => r.g === 'Stopped').reduce((s, r) => s + r.count, 0);
  const rows = [...together(asked), ...ran, ...together(hooks.sort((a, b) => a.at - b.at)), ...sync].sort((a, b) => b.at - a.at);
  return { rows, looks: looks.length, by: tally(looks, (r) => r.who), stopped: no.length + kept_, reasons: [...tally(no, (r) => r.why), ...(kept_ ? [['from apps', kept_]] : [])] };
}

/** the programs on this Mac (hyphae/flows.mjs), a row for each, and one row that stands for them all among the rest */
export function macRows(list, names = {}) {
  const by = new Map(); for (const r of list || []) { const p = by.get(r.who) || { who: r.who, in: 0, out: 0, at: 0, to: [] }; p.in += r.in; p.out += r.out; p.at = Math.max(p.at, r.at); p.to.push(r); by.set(r.who, p); }
  const size = (r) => r.in + r.out, L = [...by.values()].sort((a, b) => size(b) - size(a)), base = { count: 1, door: 'This Mac', status: 'Seen' }, way = (r) => (r.in > r.out ? 'In' : 'Out');
  const rows = L.map((p) => { const to = p.to.sort((a, b) => size(b) - size(a)), far = to.filter((r) => r.to.includes('.') || r.to.includes(':')).length; return { ...base, g: 'This Mac', mac: p.who, at: p.at, key: `mac ${p.who}`, dir: way(p), who: p.who, what: `${bytesOf(p.in)} in, ${bytesOf(p.out)} out`, far, facts: [['In', bytesOf(p.in)], ['Out', bytesOf(p.out)], ...to.slice(0, 12).map((r) => [names[r.to] || r.to, bytesOf(size(r))]), ...(to.length > 12 ? [['And', n(to.length - 12, 'more address', 'more addresses')]] : [])] }; });
  if (L.length) { const a = L.reduce((s, p) => s + p.in, 0), b = L.reduce((s, p) => s + p.out, 0); rows.push({ ...base, g: 'Mac sum', at: Math.max(...L.map((p) => p.at)), key: 'mac all', dir: way({ in: a, out: b }), who: n(L.length, 'program'), what: `${bytesOf(a)} in, ${bytesOf(b)} out`, facts: L.slice(0, 12).map((p) => [p.who, bytesOf(size(p))]) }); }
  return rows;
}
/** the passes that are open now */
export const openPasses = (leases, now = Date.now()) => (leases || []).filter((l) => !l.ended && l.until > now);
export const FILTERS = ['All', 'AI', 'Apps', 'Sync', 'Stopped', 'Network', 'Local'];
export const shown = (rows, f) => rows.filter((r) => (f === 'All' && r.g !== 'This Mac') || r.g === f || (f === 'AI' && r.ai) || (f === 'Apps' && r.app));

const big = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1000 ? `${Math.round(n / 1000)} KB` : `${n} bytes`);
/**
 * the connections, latest first. page: this page's own (traffic-page.js). server: the snapshot of this computer's server (traffic.mjs), or null.
 * In the desktop app Chromium's record holds the page's requests too (app: this page is in it, and not in another browser on the same server), so only the page's direct lines, which that record does not have, are taken from the page. routes: the addresses this Foldbase syncs with.
 */
export function network({ page = [], server = null, routes = new Set(), local = false, app = false }) {
  const own = app && server && server.window ? page.filter((r) => ['Direct', 'Through a relay', 'Relay', 'Finding a way'].includes(r.how)) : page;
  return [...own, ...(server ? server.rows : [])].filter((r) => !!r.local === local && r.n + r.stopped + r.in + r.out > 0).sort((a, b) => b.last - a.last).map((r) => ({
    key: `net ${r.key}`, at: r.last, dir: r.dir, who: r.host, count: 1, door: r.how, what: `${r.who}${r.dir === 'Out' && routes.has(r.host) ? ', syncing' : ''} \u00b7 ${n(r.n, 'time')}${r.sized ? `, ${big(r.in + r.out)}` : ''}`,
    status: r.stopped && r.stopped >= r.n ? 'Failed' : r.secure === true ? 'Encrypted' : r.secure === false ? 'Open' : 'Not known', first: r.first,
    facts: [['Used by', r.who], ['Times', r.n], ...(r.stopped ? [['Failed', r.stopped]] : []), ['Sent', r.sized ? big(r.out) : 'not measured'], ['Received', r.sized ? big(r.in) : 'not measured'], ...(r.via ? [['Went through', r.via]] : []), ['Connection', r.secure === true ? 'encrypted' : r.secure === false ? 'not encrypted by itself' : 'not known']] }));
}
export const isNet = (f) => f === 'Network' || f === 'Local';
/** what traffic goes through, in words. way: tunnels.mjs lookAtTunnels() */
export function wayWords(way) {
  const t = way.tunnels.map((x) => `${x.kind} is on (${x.card})${x.devices !== undefined ? `, ${x.met} of ${x.devices} devices met` : ''}, ${x.all ? 'and everything goes through it' : 'for its own addresses only'}.`), p = way.proxies.length ? [`A proxy is set: ${way.proxies.join(', ')}.`] : [];
  return [...t, ...p].join(' ') || 'No VPN or proxy found.';
}
/** the page's own list as lines beside the server's: what a page can count, which is not connections, so it is not called conn */
export const pageRecord = (rows) => rows.map((r) => JSON.stringify({ _path: 'foldbase_page', ts: r.first / 1000, last: r.last / 1000, host: r.host, how: r.how, times: r.n, failed: r.stopped, ...(r.sized ? { sent: r.out, received: r.in } : {}) }) + '\n').join('');
