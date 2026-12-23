// commons-ledger.mjs: one commons over two resources, storage and AI answers, worked out from the log alone (Ostrom: the users can monitor it themselves).
// The aim is the health of the whole, not a score for each device: nothing is owed, refused or sent anywhere. Each device reads the same traces and applies
// the same rule to itself (stigmergy), and every level is set by the difference that makes a difference (commons-dmd.mjs), never typed here:
//   strained  answers are only ordered when the oldest waiting question is older than the usual wait (p95 over its DMD window) by more than its own spread.
//             Otherwise, and whenever the record is too thin to say, it is first come, first served.
//   rate      how much storage one answer matches is the ratio the network itself shows (bytes kept for others / answers given to others).
//   behind    a device goes last only if it is below the middle by more than the spread of the middle.
//   window    old traces stop counting once forgetting them no longer changes who is behind (they stay in the log: nothing is deleted).
// ADVICE ONLY, as any trail (NETWORK-FRUGALITY.md, A9). It uses commons-pool.mjs (who holds what) and commons-fairness.mjs.
// TYPED GAPS: an answer counts as one unit whatever its length. A wait is between two devices' own clocks. A slowness that lasts becomes the usual.
// "Holds" is what the log says a device keeps, not a proof it still has it (redundancy.mjs reads copies back). A device's own requests are not counted;
// two devices answering each other to look generous are not detected.
import { poolBalances } from './commons-pool.mjs';
import { assess } from './commons-fairness.mjs';
import { dmdWindow, dmdValue, depthsFor, bootstrapSpread, p95 } from './commons-dmd.mjs';

const deviceOf = (writer) => String(writer).split('.').slice(0, String(writer).startsWith('guest.') ? 2 : 1).join('.');
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
/** those below the middle by more than the middle's own spread */
const behindOf = (standing) => { const v = [...standing.values()]; if (v.length < 2) return []; const line = median(v) - bootstrapSpread(v, median); return [...standing].filter(([, x]) => x < line).map(([d]) => d).sort(); };
const net = (answers) => { const m = new Map(); for (const a of answers) if (a.asker !== a.server) { m.set(a.server, (m.get(a.server) || 0) + 1); m.set(a.asker, (m.get(a.asker) || 0) - 1); } return m; };

/** the latest answers that already say who is behind; all of them while no shorter run does. `answers`: oldest first */
export function recent(answers) {
  const candidates = depthsFor(answers.length);
  if (candidates.length < 2) return answers;
  const w = dmdWindow(answers, (a) => behindOf(net(a)), { candidates, stable: true, frame: 'who is behind on answers' });
  return w.window ? answers.slice(-w.window) : answers;
}

/** `entries`: { id, kind, by, body, of } as the log holds them. `answers`: [{ asker, server }], oldest first. -> assess()'s result, one row per device, with `behind` */
export function ledger(entries, answers = []) {
  const gone = new Set(); for (const e of entries) if (e.kind === 'retract') for (const id of e.of || []) gone.add(id);
  const added = new Map();   // hash -> { by, size }
  for (const e of entries) if (e.kind === 'file+' && !gone.has(e.id) && e.body && !added.has(e.body.hash)) added.set(e.body.hash, { by: deviceOf(e.by), size: Number(e.body.size) || 0 });
  const devices = new Set([...[...added.values()].map((f) => f.by), ...answers.flatMap((a) => [a.asker, a.server])]);
  const held = poolBalances(entries, [...devices]).balances;
  const rows = new Map([...devices, ...Object.keys(held)].map((d) => [d, { device: d, storageGiven: 0, storageUsed: 0, computeGiven: 0, computeUsed: 0 }]));
  for (const [device, h] of Object.entries(held)) for (const hash of h.files) {
    const f = added.get(hash), row = rows.get(device);
    if (!f || !row || f.by === device) continue;
    row.storageGiven += f.size; rows.get(f.by).storageUsed += f.size;
  }
  for (const a of recent(answers)) if (a.asker !== a.server) { rows.get(a.server).computeGiven += 1; rows.get(a.asker).computeUsed += 1; }
  const all = [...rows.values()], kept = all.reduce((n, r) => n + r.storageGiven, 0), given = all.reduce((n, r) => n + r.computeGiven, 0);
  const rate = kept && given ? kept / given : null;   // none until both have happened: then answers are compared with answers alone
  const books = assess(all, { rate: rate || 0 });
  const standing = new Map(books.perDevice.map((d) => [d.device, rate ? d.balance : d.computeGiven - d.computeUsed]));
  return { ...books, rate, behind: behindOf(standing) };
}

/** is answering strained? `waits`: how long past questions waited for an answer, oldest first. `oldest`: how long the oldest one still waiting has. All in ms */
export function waitState(waits, oldest = 0) {
  const w = dmdValue(waits, p95, { frame: 'how long a question waits for an answer' });
  if (!w.window) return { state: 'unknown', why: w.gap, oldest };
  return { state: oldest > w.value + w.tolerance ? 'strained' : 'ok', usual: w.value, oldest };
}

/** the requests in the order to take them. Unless strained, as they came; then those behind go last. Every one stays in the list. */
export function inTurn(requests, books, health) {
  if (!health || health.state !== 'strained') return requests;
  const behind = new Set(books.behind), last = (r) => behind.has(deviceOf(r.by));
  return [...requests.filter((r) => !last(r)), ...requests.filter(last)];
}
export { deviceOf };
