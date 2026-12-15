// branches.mjs: branching histories of the data. A branch is a line of work that starts from where the space was at one moment, goes its own way, and may be
// merged back. Pure: the answer is a function of the log, so every device that holds the same entries shows the same thing, with no one in charge of it.
//
//   branch+         a branch begins:  { id, name, from }     `from` is the branch it was made on (default: main). Its `seen` IS the fork point: what its
//                                                            writer had observed. Entries from before that are the branch's past; main's later ones are not.
//   basis: { br }   every data entry written while a branch is open carries its id here (the core's own `basis` field, so no op's body changes).
//                   An entry with no tag is main's. Devices that know nothing of branches write untagged entries: they are main's.
//   branch-merge+   a merge:  { id, from, into, take }       adopts what `from` had when the merge was written (its entries in the merge's causal past:
//                                                            a snapshot, as a merge commit is) into `into`. `take` is 'all' or a list of entry ids.
//
// WHAT A VIEW IS. The view of a branch is: its own entries, the entries of the line it was made on as they stood at the fork (and that line's own past, cut
// at its own fork, and so on up to main), and whatever merges have adopted into it. Nothing else of the data. Entries of operations that are not data
// (automation claims, devices, inference, mail...) belong to no branch: every view has them all, so a branch never hides a device's machinery.
// An entry tagged with a branch that does not exist in the log (or was never verified) is shown nowhere: it is never silently main's.
//
// MERGING NEVER GUESSES. Where both sides changed the same address, that is a conflict; merging stops and lists it. To settle one, a new entry is written on the
// target, causally after both, so that the chosen value wins the same way on every device.

import { ancestors } from './syncmap.mjs';
import { deadSet } from './history.mjs';

export const MAIN = 'main';

/** the operations that are the person's data: their structure and content. Everything else is machinery, which no branch holds back. */
export const BRANCHABLE = new Set([
  'ws+', 'ws=', 'tb+', 'tb=', 'fld+', 'fld=', 'row+', 'rows+', 'cell=', 'doc+', 'doc=', 'blk+', 'blk=', 'blkm=', 'shc=', 'shs=', 'cmt+', 'cmt=',
  'file+', 'folder+', 'folder=', 'in=', 'pos=', 'ficon=', 'map', 'retract',
  'fork+', 'fork-part+', 'fork-name=', 'fork-flag=', 'fork-hold+', 'fork-judge+', 'fork-merge+', 'fork-rebase+',
]);
export const isBranchable = (op) => BRANCHABLE.has(op);

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;
const PLAIN = /^[\w.:-]+$/;   // regex-ok: id format. A branch's id is written into the page's buttons, and another member chooses it.
const tagOf = (e) => (e.br && isId(e.br) ? e.br : MAIN);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** the branches a log has: Map id -> { id, name, parent, entry, by, ts, seen }. Only verified entries count; a branch taken back (retracted) is gone. */
export function branchesOf(L) {
  // a branch is taken back by a retraction that belongs to no branch (the engine writes it so): a retraction made inside a branch is that branch's own
  const global = L.filter((e) => e.op !== 'retract' || tagOf(e) === MAIN);
  const dead = deadSet(global);
  const out = new Map();
  for (const e of L) {
    if (e.op !== 'branch+' || !e.ok || !e.body || dead.has(e.id)) continue;
    const { id, name, from } = e.body;
    if (!isId(id) || !PLAIN.test(id) || id === MAIN || out.has(id)) continue;   // the first to take a name keeps it
    out.set(id, { id, name: typeof name === 'string' && name ? name : id, parent: isId(from) ? from : MAIN, entry: e.id, by: e.writer, ts: e.ts, seen: e.seen || [] });
  }
  for (const b of out.values()) if (b.parent !== MAIN && !out.has(b.parent)) b.parent = MAIN;   // made on a branch that is gone: it stands on main
  return out;
}

/**
 * what a branch's view holds. Returns { view, visible(entry), lineage }: `view` is the branch actually shown (an unknown or taken-back one is main),
 * `visible(e)` says whether an entry is in it, `lineage` lists the branch and the lines it stands on, from itself up to main.
 * `graph` is every entry the core holds by id (Map id -> { seen, of }), the signatures and other machinery too: a writer's frontier is often made of those,
 * and a walk back through the past that cannot step over them finds nothing. Without it the log given is the graph.
 */
export function visibility(L, want = MAIN, graph = null) {
  const branches = branchesOf(L), byId = graph || new Map(L.map((e) => [e.id, e]));
  const view = want !== MAIN && branches.has(want) ? want : MAIN;
  const pasts = new Map();
  const past = (id) => pasts.get(id) || pasts.set(id, ancestors(byId, [id])).get(id);

  // the lines this view is made of, nearest first, each cut at the fork of the one above it
  const sources = [], lineage = [];
  let cur = view, cut = null;
  for (let guard = 0; ; guard++) {
    lineage.push(cur);
    sources.push({ br: cur, cut });
    if (cur === MAIN || guard > branches.size) break;
    const b = branches.get(cur), here = ancestors(byId, b.seen);   // everything its writer had seen when it began
    cut = cut ? new Set([...cut].filter((id) => here.has(id))) : here;
    cur = b.parent;
  }

  // merges that reach this view, and what they bring in: entries of the merged line that were in the merge's past (and in `take`, if it lists)
  const adopted = [];
  const merges = L.filter((e) => e.op === 'branch-merge+' && e.ok && e.body && isId(e.body.from) && isId(e.body.into) && (e.body.take === 'all' || Array.isArray(e.body.take)));
  const inLines = (e) => sources.some((s) => s.br === tagOf(e) && (!s.cut || s.cut.has(e.id)));
  const adoptedBy = (e) => adopted.some((a) => a.from === tagOf(e) && a.past.has(e.id) && (!a.take || a.take.has(e.id)));
  const reached = (e) => inLines(e) || adoptedBy(e);
  const done = new Set();
  for (let again = true; again;) {   // a merge that is itself adopted brings in what it merged: go on until nothing new arrives
    again = false;
    for (const m of merges) {
      if (done.has(m.id) || !reached({ ...m, br: m.body.into === MAIN ? null : m.body.into })) continue;
      done.add(m.id); again = true;
      adopted.push({ from: m.body.from, past: past(m.id), take: m.body.take === 'all' ? null : new Set(m.body.take) });
    }
  }
  return { view, lineage, visible: (e) => !BRANCHABLE.has(e.op) || reached(e) };
}

/** the entries of a log as one branch shows them */
export function viewOf(L, want = MAIN, graph = null) {
  if (!L.some((e) => e.op === 'branch+')) return L;   // no branches: the log, as it always was
  const { visible } = visibility(L, want, graph);
  return L.filter(visible);
}

/** the changes on one side that the other lacks, and where both changed the same thing */
export function compare(L, from, into = MAIN, graph = null) {
  const f = visibility(L, from, graph), t = visibility(L, into, graph);
  const data = L.filter((e) => BRANCHABLE.has(e.op));
  const onlyFrom = data.filter((e) => f.visible(e) && !t.visible(e)), onlyInto = data.filter((e) => t.visible(e) && !f.visible(e));
  const byAddr = (list) => { const m = new Map(); for (const e of list) if (e.op !== 'retract' && e.addr) (m.get(e.addr) || m.set(e.addr, []).get(e.addr)).push(e); return m; };
  const a = byAddr(onlyFrom), b = byAddr(onlyInto), conflicts = [];
  for (const [addr, fs] of a) {
    const ts = b.get(addr);
    if (!ts) continue;
    const mine = fs.at(-1), theirs = ts.at(-1);   // the newest of each side is what that side says now
    if (!same(mine.body, theirs.body)) conflicts.push({ addr, from: mine.id, into: theirs.id, fromOp: mine.op, intoOp: theirs.op, fromBody: mine.body, intoBody: theirs.body, fromBy: mine.writer, intoBy: theirs.writer });
  }
  return { from: f.view, into: t.view, adds: onlyFrom, theirs: onlyInto, conflicts };
}

/** the newest entries of one line: the ones no other entry of that line names. The merge record names them, so the join shows in the history. */
export function headsOf(L, id) {
  const own = L.filter((e) => tagOf(e) === id && BRANCHABLE.has(e.op)), named = new Set();
  for (const e of own) for (const p of [...(e.seen || []), ...(e.of || [])]) named.add(p);
  return own.filter((e) => !named.has(e.id)).map((e) => e.id);
}

/**
 * the history as lanes, for drawing. Position is the entry's place in the log (causal order), not a time. One lane per line, with the places its entries
 * sit, where each branch began and where merges joined, and where each device's newest change stands.
 */
export function historyMap(L, { self = '', deviceOf = (w) => String(w) } = {}) {
  const branches = branchesOf(L), data = L.filter((e) => BRANCHABLE.has(e.op) || e.op === 'branch+' || e.op === 'branch-merge+');
  const at = new Map(data.map((e, i) => [e.id, i]));
  const lanes = [{ id: MAIN, name: 'main', parent: null, forkAt: null, xs: [], count: 0 }];
  const lane = new Map([[MAIN, lanes[0]]]);
  for (const b of branches.values()) { const l = { id: b.id, name: b.name, parent: b.parent, forkAt: at.get(b.entry) ?? null, xs: [], count: 0, by: b.by }; lanes.push(l); lane.set(b.id, l); }
  const heads = new Map();
  for (const e of data) {
    if (e.op === 'branch+' || e.op === 'branch-merge+') continue;
    const l = lane.get(tagOf(e)); if (!l) continue;   // tagged with a branch no verified entry makes: shown nowhere
    l.xs.push(at.get(e.id)); l.count++;
    heads.set(deviceOf(e.writer), { device: deviceOf(e.writer), lane: l.id, at: at.get(e.id) });
  }
  const merges = L.filter((e) => e.op === 'branch-merge+' && e.ok && e.body && lane.has(e.body.from) && lane.has(e.body.into)).map((e) => ({ id: e.id, from: e.body.from, into: e.body.into, at: at.get(e.id), by: e.writer, take: e.body.take === 'all' ? 'all' : (e.body.take || []).length }));
  return { total: data.length, lanes, merges, devices: [...heads.values()].map((h) => ({ ...h, self: h.device === self })) };
}
