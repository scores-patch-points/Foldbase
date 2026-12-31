// heimdall.mjs: what passed through Foldbase today, as rows for one screen (heimdall-ui.js). Pure: no DOM, no engine, no clock of its own.
// Nothing new is written down for it. It reads three records that exist already:
//   the AI record of the app       (hyphae/ai-journal.mjs, `acct-ai+`): each question to a model, by which door
//   the AI record of the keeper    (connect/keeper.mjs): each call of an AI on a lease, and each one refused
//   the log                        what another device wrote, and each webhook that came in (`auto-event+`)
// WHAT IT CANNOT SAY, so the screen does not: which table an AI read (the record never holds a name), what a device of yours fetched (nobody notes it),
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

/**
 * ai: rows of the app's own record. kept: rows of the keeper's, or null when it was not looked at. log: the space's entries. me: this device's id. nameOf(id): a device's name.
 * Returns { rows (newest first), looks, by, stopped, reasons }.
 */
export function today({ ai = [], kept = null, log = [], me = '', nameOf = () => '', now = Date.now() }) {
  const from = startOfDay(now), seen = new Set(), all = [];
  for (const r of [...ai, ...(kept || [])]) { if (!r || !(r.at >= from) || r.at > now + 60_000 || (r.id && seen.has(r.id))) continue; if (r.id) seen.add(r.id); all.push(r); }   // the app tells the keeper its rows too: each once
  const asked = all.sort((a, b) => a.at - b.at).map(fromAi), looks = asked.filter((r) => r.status !== 'Refused'), no = asked.filter((r) => r.status === 'Refused');
  const tally = (rows, f) => { const m = new Map(); for (const r of rows) m.set(f(r), (m.get(f(r)) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const hooks = [], written = new Map();
  for (const e of log) {
    if (!(e.ts >= from) || e.ts > now + 60_000 || !e.body) continue;
    if (e.op === 'auto-event+') { hooks.push({ g: 'Apps', at: e.ts, key: e.id, count: 1, dir: 'In', who: 'Another app', what: `Sent something to ${String(e.body.path || 'a webhook').slice(0, 60)}`, door: 'Webhook', status: 'Plain', facts: [['Address', String(e.body.path || '').slice(0, 60)], ['Kept', 'in your Foldbase']] }); continue; }
    const d = deviceOf(e.writer); if (!d || d === me) continue;
    const at = `${d} ${hourOf(e.ts)}`, x = written.get(at) || written.set(at, { d, at: 0, count: 0, id: e.id }).get(at); x.count++; if (e.ts > x.at) x.at = e.ts;
  }
  const sync = [...written].map(([key, x]) => ({ g: 'Sync', at: x.at, key: `sync ${key}`, count: 1, dir: 'In', who: nameOf(x.d) || 'Another device', what: n(x.count, 'change'), door: 'Sync', status: 'Encrypted', facts: [['Changes', x.count], ['On the way', 'sealed end to end']] }));
  const rows = [...together(asked), ...together(hooks.sort((a, b) => a.at - b.at)), ...sync].sort((a, b) => b.at - a.at);
  return { rows, looks: looks.length, by: tally(looks, (r) => r.who), stopped: no.length, reasons: tally(no, (r) => r.why) };
}

/** the passes that are open now */
export const openPasses = (leases, now = Date.now()) => (leases || []).filter((l) => !l.ended && l.until > now);
export const FILTERS = ['All', 'AI', 'Apps', 'Sync', 'Stopped'];
export const shown = (rows, f) => rows.filter((r) => f === 'All' || r.g === f || (f === 'AI' && r.ai));
