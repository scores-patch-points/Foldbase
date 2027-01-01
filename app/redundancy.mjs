// redundancy.mjs: the device finds its own redundancy, by itself, and adds copies where a file has too few independent ones.
//
// WHAT IT DOES. Copies are counted by OPERATOR (repack.mjs operatorOf): Gmail and Drive are one company, two machines under one domain are one operator, so two places of one operator are one copy.
// The organ runs the check by itself, with no one asking, when something happened that can change the count:
//   - a place was ADDED                    (a place this device has not seen before)
//   - a place FELL BEHIND                  (the Witness says it was behind and was topped up: `space.witness().healed`, the pass it first appears in)
//   - a place STOPPED ANSWERING            (the `answers` standing of commons-standing.mjs says silent; needs `commons: true`, or no standing exists)
//   - a place ANSWERS AGAIN                (its last use failed and now one has worked: what could not be copied to it is tried)
//   - a FILE was added                     (a live file+ whose hash this device had not seen)
//   - the device OPENED                    (the first pass: the count starts from what is there)
// Each trigger fires on the EDGE, when the thing becomes true, not on every pass it stays true: a place that stays behind starts one check, not one per pass.
// When a file has fewer than `copies` operators the organ plans where the next copy goes with `planMoves` and performs the plan: it puts the file's bytes at those places (`space.copyFileTo`).
// It then lists again and says what the count is now, and, for each file still short, why (summary(): `atRisk` and `why`, shown in networkSummary()).
//
// ESCAPE (the McCauley rule, commons-escape.mjs, with the reserve of commons-fdic.mjs). When a place stops answering for the `answers` standing, or its host is reclaimed (`reclaim({ uri | host })`), every file that
// only that place holds is copied to a place of ANOTHER operator first, before any top-up: `escapePlan` plans it, the pledged reserve (`pledge(uri, member, capacity)`) is the fallback when no ordinary place can take it,
// and every pledge, draw and reclaim is a line in the ledger (`audit()`), kept with the device's other small state when a `keep` port is given. Then the top-up above runs with the leaving place counted as gone,
// and last, a file the leaving place held that would STILL be left with one owner (nowhere ordinary to take it, or the person's choice of places kept the top-up off it) is copied to a place held in reserve.
// The engine calls `reclaim` when a place is taken off a space (engine.mjs removeRoute), and `restore` when it is added back.
//
// THE LAW. This is ADVICE in the sense of the shadow law (commons-shadow.mjs, tested by redundancy.test.mjs as commons-gate.test.mjs tests the trace): the final state of the log is identical with it on and off.
//   - It writes NOTHING to the log: no `keep=`, no retract, no entry of any kind. A move only ADDS a copy of bytes at a place; nothing is deleted, evicted or moved away.
//   - Whatever goes wrong inside it stays inside it: `nudge` never throws into the pass, a failed copy is a line in the report, and a sabotaged port changes nothing the engine does.
//   - A file the person pinned with `keep=` (it is stored only where they chose) is not copied past that choice by the top-up: it is reported with its cause, `pinned`. The one exception is escape: a file that only
//     the leaving place holds is copied wherever it can go, because the choice cannot be kept at a place that is gone and a lost file cannot be chosen back; the draw says `overrodePin`.
//
// THE TARGET. With no `copies` given, how many owners a file should be at is worked out from this device's own record of which owners have failed together (copy-target.mjs), kept with the ledger; until that record
// can support an answer it is the repack's typed 2, and summary() says which of the two it is.
//
// TYPED GAPS (ours, not measured; none decides more than the line it is on):
//   - The operator map is small and hand-kept (repack.mjs): an operator it does not know counts by its registrable domain, or as itself.
//   - A place's free space is not measured. An ordinary candidate is assumed to fit and a refusal is handled by trying the next; only the reserve has a stated capacity (what its member pledged).
//   - A pledge is a record and an order of use, not a lock: it does not stop the ordinary sync from using that place, and a pledged place is drawn on only if it is one of this space's places (a carrier to write to).
//   - It copies what THIS device holds. A file whose bytes are not here is reported (`bytes-not-here`); a device that holds everything (a node) tops it up on its own pass. Escape is the exception: it asks for the
//     bytes (`fetchFile`) while the leaving place still answers, since after that they may be gone.
//   - "Silent" is the `answers` standing's verdict, so it needs the trace (`commons: true`) and as many passes as that verdict needs. Without the trace only an explicit `reclaim` starts an escape.
//   - What it last saw each place hold is kept in memory only, to credit a place that no longer answers with what it held; after a restart that memory is empty. The ledger (pledges, draws, reclaims) survives a restart
//     when a `keep` port is given, and is not trimmed: it is an account.
//   - A copy counts when the place LISTS it after the send, as `locations()` counts (presence, not that the bytes still verify).
//   - No real provider was involved in any test; every place there was a stand-in or a local relay.
import { census, planMoves, safetyFromCensus, operatorOf, hostOf, REPACK_DEFAULTS, liveFileEntries } from './repack.mjs';
import { escapePlan } from './commons-escape.mjs';
import { makeReserve } from './commons-fdic.mjs';
import { labelOf } from './commons-trace.mjs';
import { enforced } from './release.mjs';
import { copyTarget, describeTarget, stateOf, record as recordState, ROWS } from './copy-target.mjs';

export { operatorOf };
export const TRAIL_CAP = 32;   // typed gap: how many recent checks are kept in memory (a bound on memory, not a conclusion)
const BYTES = 'bytes-not-here';   // what copyFileTo says (engine.mjs) when the bytes are not on this device: a code, never read out of a sentence
const LEAVING = 'the-leaving-places';   // the one name escapePlan sees for every place that is going: a file held by two of them is still held only by what is going
const te = new TextEncoder(), td = new TextDecoder();
const say = (e) => String((e && e.message) || e).slice(0, 160);

export function makeRedundancy(space, { copies, keep = null, reserve = makeReserve(), standing, now = Date.now, readBack = enforced() } = {}) {
  // READ-BACK (staged): a place that lists a file is asked for it once per run; what it cannot give is not counted as a copy.
  const proven = new Map();   // `uri hash` -> true | false
  const counted = async (c) => {
    if (!readBack || typeof space.checkFileAt !== 'function') return c;
    const locations = {};
    for (const [hash, uris] of Object.entries(c.locations || {})) {
      locations[hash] = [];
      for (const u of uris) { const k = `${u} ${hash}`; if (!proven.has(k)) proven.set(k, await space.checkFileAt(u, hash)); if (proven.get(k)) locations[hash].push(u); }
    }
    return { ...c, locations };
  };
  const fixed = Number.isInteger(copies) && copies > 0 ? copies : null;
  const fails = []; let measured = null;   // which owners were not answering, at each change (copy-target.mjs); measured again only when a row is added
  const targetNow = () => (fixed ? { copies: fixed } : (measured ||= copyTarget(fails)));
  const readStanding = typeof standing === 'function' ? standing : () => (typeof space.commons === 'function' ? space.commons() : null);
  const seen = { routes: null, files: null, behind: new Set(), down: new Set() };
  const silent = new Map(), leaving = new Set(), lastSeen = new Map(), pledged = new Set();
  const ledger = [], recent = [];
  const state = { last: null, lastEscape: null, error: null, checks: 0, signals: { standing: null } };
  let running = null, pending = null, shut = false;

  // ---- the ledger: every pledge, draw and reclaim, in order. Rebuilt from the keep port at the start. ----
  const save = async () => { if (!keep || typeof keep.put !== 'function') return; try { await keep.put(te.encode(JSON.stringify({ v: 1, ledger, fails }))); } catch (e) { /* kept in memory; written again at the next entry */ } };
  const record = (kind, data) => { const row = { kind, at: now(), ...data }; ledger.push(row); return row; };
  const ready = (async () => {
    if (!keep || typeof keep.get !== 'function') return;
    try {
      const raw = await keep.get(); const o = raw ? JSON.parse(td.decode(raw)) : null;
      if (!o || o.v !== 1 || !Array.isArray(o.ledger)) return;
      if (Array.isArray(o.fails)) { fails.unshift(...o.fails.filter((x) => Array.isArray(x) && x.every((s) => typeof s === 'string')).slice(-ROWS)); measured = null; }
      for (const row of o.ledger) {
        if (!row || typeof row !== 'object') continue;
        if (row.kind === 'pledge' && typeof row.uri === 'string') { if (reserve.pledge(row.uri, row.member, row.capacity)) { pledged.add(row.uri); ledger.push(row); } }
        else if (row.kind === 'unpledge' && typeof row.uri === 'string') { reserve.release(row.uri); pledged.delete(row.uri); ledger.push(row); }
        else if (row.kind === 'draw' && typeof row.uri === 'string') { if (reserve.draw(row.uri, row.file, row.bytes)) ledger.push(row); }
        else if (row.kind === 'reclaim' && Array.isArray(row.uris)) { for (const u of row.uris) leaving.add(u); ledger.push(row); }
        else if (row.kind === 'restore' && Array.isArray(row.uris)) { for (const u of row.uris) leaving.delete(u); ledger.push(row); }
      }
    } catch (e) { /* unreadable: start again; a pledge is then asked for again, never made up */ }
  })();

  // ---- what this device can see of its places, with no listing of its own ----
  const placesNow = () => { try { return space.routeList().filter((r) => r && typeof r.uri === 'string' && !r.uri.startsWith('webrtc:') && operatorOf(r.uri) && !String(r.error || '').startsWith('refused:')); } catch (e) { return []; } };
  const goneNow = () => new Set([...leaving, ...silent.keys()]);
  const noteSeen = (c, places) => {   // what a place that answered holds, so that one that stops answering can still be credited with it
    for (const p of places) if (p.ok === true) { const held = new Set(); for (const [h, us] of Object.entries(c.locations || {})) if (us.includes(p.uri)) held.add(h); lastSeen.set(p.uri, held); }
  };
  const placementOf = (hash) => { try { return space.keptAt(hash); } catch (e) { return null; } };   // null: stored everywhere; else the node ids the person chose
  const nodeIds = () => { const m = new Map(); try { for (const n of space.nodes()) if (n.kind === 'place' && n.uri) m.set(n.uri, n.id); } catch (e) { /* no node ids: a pin cannot be read, so it is treated as not permitting */ } return m; };
  const permits = (hash, uri, ids) => { const k = placementOf(hash); return !k || (ids.has(uri) && k.includes(ids.get(uri))); };

  // ---- the check: count by operator, plan, perform, list again ----
  async function topUp(reasons, unpinned = new Set()) {   // unpinned: files escape already moved past their pin; the pin is set aside for them until they reach the target
    const c = await counted(await census(space)), places = placesNow(), target = targetNow().copies; noteSeen(c, places);
    const out = goneNow(), ids = nodeIds();
    const loc = {}; for (const [h, us] of Object.entries(c.locations || {})) loc[h] = us.filter((u) => !out.has(u));
    const judged = (l) => safetyFromCensus({ ...c, locations: l }, { copies: target });
    const before = judged(loc), files = new Map(c.files.map((f) => [f.hash, f]));
    const sibling = new Set([...out].map(operatorOf));   // a place of the operator that is leaving goes last: it is the likelier to go with it
    const eligible = places.filter((p) => p.ok !== false && !out.has(p.uri) && !pledged.has(p.uri)).map((p) => p.uri).sort((a, b) => Number(sibling.has(operatorOf(a))) - Number(sibling.has(operatorOf(b))));   // an ordinary place: answering, not leaving, not held back for escape
    const moves = [], causes = new Map();
    for (const row of before.files) {
      if (row.operators.length >= target) continue;
      const present = loc[row.hash] || [], f = files.get(row.hash), held = new Set(present.map(operatorOf));
      const fits = (u) => !present.includes(u) && !held.has(operatorOf(u)), open = eligible.filter(fits);   // a place of an operator that does not hold it yet
      const waiting = places.some((p) => p.ok === false && !out.has(p.uri) && !pledged.has(p.uri) && fits(p.uri));   // one that would do, if it answered
      const free = open.filter((u) => unpinned.has(row.hash) || permits(row.hash, u, ids));
      const plan = planMoves({ files: [{ ...f, cold: false, local: row.local }], locations: { [row.hash]: present }, routes: free }, { copies: target });
      if (!present.length && !row.local) causes.set(row.hash, 'unreachable');
      else if (!open.length) causes.set(row.hash, waiting ? 'place-down' : 'no-other-operator');
      else if (!free.length) causes.set(row.hash, 'pinned');
      else if (plan.moves.length) { for (const m of plan.moves) moves.push({ ...m, size: f.size, local: row.local }); causes.set(row.hash, 'to-copy'); }
      else causes.set(row.hash, 'no-other-operator');
    }
    // perform: only ever ADD a copy. The log is not touched.
    const loc2 = Object.fromEntries(Object.entries(loc).map(([h, us]) => [h, [...us]])), done = [];
    for (const m of moves) {
      const did = { hash: m.hash, why: m.why, to: [] };
      for (const uri of m.to) {
        let r; try { r = m.local ? await space.copyFileTo(uri, m.hash) : { ok: false, code: BYTES, why: 'the bytes are not on this device' }; } catch (e) { r = { ok: false, why: say(e) }; }
        if (r.ok && readBack && typeof space.checkFileAt === 'function') { const gives = await space.checkFileAt(uri, m.hash); proven.set(`${uri} ${m.hash}`, gives); if (!gives) r = { ok: false, why: 'the place lists it and cannot give it back' }; }
        did.to.push({ uri, ok: !!r.ok, ...(r.ok ? {} : { why: r.why || 'refused', ...(r.code ? { code: r.code } : {}) }), ...(r.already ? { already: true } : {}), ...(unpinned.has(m.hash) && !permits(m.hash, uri, ids) ? { overrodePin: true } : {}) });
        if (r.ok) (loc2[m.hash] ||= []).push(uri);
      }
      done.push(did);
    }
    const after = judged(loc2), still = new Map(after.files.filter((r) => r.operators.length < target).map((r) => [r.hash, r]));
    for (const [h, cause] of causes) {
      if (!still.has(h)) causes.delete(h);
      else if (cause === 'to-copy') { const d = done.find((x) => x.hash === h), bad = d && d.to.find((t) => !t.ok); causes.set(h, bad && bad.code === BYTES ? 'bytes-not-here' : 'copy-failed'); }
    }
    for (const h of still.keys()) if (!causes.has(h)) causes.set(h, 'no-other-operator');   // (a file the plan found nothing for)
    const why = whyOf(causes, still, places, out);
    const row = { at: new Date(now()).toISOString(), trigger: [...reasons], files: after.summary.total, atRiskBefore: before.summary.atRisk, atRisk: after.summary.atRisk, minCopies: after.summary.minCopies, why, moves: { planned: done.reduce((n, d) => n + d.to.length, 0), done: done.reduce((n, d) => n + d.to.filter((t) => t.ok).length, 0), failed: done.reduce((n, d) => n + d.to.filter((t) => !t.ok).length, 0) }, moved: done, atRiskFiles: after.files.filter((r) => r.atRisk).map((r) => ({ hash: r.hash, names: r.names, operators: r.operators, cause: causes.get(r.hash) || 'unreachable', reasons: r.reasons })), single: after.files.filter((r) => r.operators.length < 2).map((r) => ({ hash: r.hash, name: r.names[0] || r.hash.slice(0, 8), operators: r.operators, local: r.local })) };
    state.last = row; state.checks++; recent.push({ at: row.at, trigger: row.trigger, atRiskBefore: row.atRiskBefore, atRisk: row.atRisk, moves: row.moves }); while (recent.length > TRAIL_CAP) recent.shift();
    return row;
  }
  const WORDS = {
    'no-other-operator': (n, ctx) => `${n} file${n === 1 ? ' is' : 's are'} held by too few operators and there is no other operator to copy to: ${ctx.operators}. Add a place at another operator.`,
    'place-down': (n) => `${n} file${n === 1 ? '' : 's'} could be copied to another operator, but the place for ${n === 1 ? 'it' : 'them'} is not answering. It is tried when that place answers.`,
    pinned: (n) => `${n} file${n === 1 ? '' : 's'} could be copied to another operator, but you chose where ${n === 1 ? 'it is' : 'they are'} stored. Widen that choice to let it be copied.`,
    'bytes-not-here': (n) => `${n} file${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} another copy and the bytes are not on this device. A device that holds everything tops ${n === 1 ? 'it' : 'them'} up.`,
    'copy-failed': (n) => `${n} file${n === 1 ? '' : 's'} could not be copied: a place refused or did not answer. It is tried again at the next change.`,
    unreachable: (n) => `${n} file${n === 1 ? ' is' : 's are'} not on this device and no place lists ${n === 1 ? 'it' : 'them'}.`,
  };
  function whyOf(causes, still, places, out) {
    const by = new Map(); for (const [h, cause] of causes) if (still.has(h)) (by.get(cause) || by.set(cause, []).get(cause)).push(h);
    const ops = new Map(); for (const p of places) { if (out.has(p.uri)) continue; const o = operatorOf(p.uri); ops.set(o, (ops.get(o) || 0) + 1); }
    const operators = [...ops].map(([o, n]) => `${o} (${n} place${n === 1 ? '' : 's'})`).join(', ') || 'no place answers';
    return [...by].map(([cause, hs]) => ({ cause, files: hs.length, text: (WORDS[cause] || ((n) => `${n} file(s): ${cause}`))(hs.length, { operators }) }));
  }

  // ---- escape: what only the leaving places hold is copied to another operator first ----
  async function escape(gone, trigger, reason) {
    const c = await counted(await census(space)), places = placesNow(); noteSeen(c, places);
    const out = goneNow(); for (const u of gone) out.add(u);
    const ids = nodeIds(), goneOps = new Set([...gone].map(operatorOf));
    const usable = (p) => p.ok !== false && !out.has(p.uri) && !goneOps.has(operatorOf(p.uri));   // another operator, and answering
    const holdings = {}, sizeOf = new Map();
    for (const f of c.files) {
      const listed = (c.locations || {})[f.hash] || [], holders = new Set(listed.filter((u) => !out.has(u)));
      if (listed.some((u) => out.has(u)) || [...out].some((u) => (lastSeen.get(u) || new Set()).has(f.hash))) holders.add(LEAVING);
      if (holders.has(LEAVING)) { holdings[f.hash] = { size: Math.max(1, Number(f.size) || 0), holders: [...holders] }; sizeOf.set(f.hash, Number(f.size) || 0); }
    }
    const live = new Set(places.filter(usable).map((p) => p.uri));
    const ordinary = (bad = new Set()) => places.filter((p) => usable(p) && !pledged.has(p.uri) && !bad.has(p.uri)).map((p) => ({ host: p.uri, free: null }));
    const fromReserve = (bad = new Set()) => reserve.candidates().filter((r) => live.has(r.host) && !bad.has(r.host));
    const plan = escapePlan(holdings, { host: LEAVING, reason }, ordinary(), fromReserve());
    const moved = [], uncovered = plan.uncovered.map((u) => ({ hash: u.file, reason: u.reason }));
    const place = async (m) => {
      const bad = new Set(); let cur = m;
      for (;;) {
        let r;
        try {
          if (!space.blobs.has(cur.file)) { try { await space.fetchFile(cur.file); } catch (e) { /* said below */ } }
          r = space.blobs.has(cur.file) ? await space.copyFileTo(cur.to, cur.file) : { ok: false, code: BYTES, why: 'the bytes are not on this device and the place did not give them' };
        } catch (e) { r = { ok: false, why: say(e) }; }
        if (r.ok && readBack && typeof space.checkFileAt === 'function' && !(await space.checkFileAt(cur.to, cur.file))) r = { ok: false, why: 'the place lists it and cannot give it back' };   // the escape believes only what can be read back
        if (r.ok) {
          const pin = placementOf(cur.file), overrodePin = !!pin && !(ids.has(cur.to) && pin.includes(ids.get(cur.to)));
          const out1 = { hash: cur.file, to: cur.to, size: sizeOf.get(cur.file), ...(cur.via ? { via: cur.via } : {}), ...(overrodePin ? { overrodePin: true } : {}) };
          if (cur.via === 'reserve') { const d = reserve.draw(cur.to, cur.file, Math.max(1, sizeOf.get(cur.file) || 0)); record('draw', { uri: cur.to, operator: operatorOf(cur.to), file: cur.file, bytes: Math.max(1, sizeOf.get(cur.file) || 0), ok: !!d }); }   // every draw is a line
          moved.push(out1); return;
        }
        bad.add(cur.to);
        if (cur.via === 'reserve') record('draw-failed', { uri: cur.to, operator: operatorOf(cur.to), file: cur.file, why: r.why });   // asked of the reserve and not taken: nothing was drawn
        if (r.code === BYTES) { uncovered.push({ hash: cur.file, reason: r.why }); return; }
        const again = escapePlan({ [cur.file]: holdings[cur.file] }, { host: LEAVING, reason }, ordinary(bad), fromReserve(bad));
        if (!again.moves.length) { uncovered.push({ hash: cur.file, reason: `every place that could take it failed or refused (${say(r.why)})` }); return; }
        cur = again.moves[0];
      }
    };
    for (const m of plan.moves) await place(m);
    const report = { at: new Date(now()).toISOString(), trigger, reason: reason || null, leaving: [...gone], sole: Object.values(holdings).filter((h) => h.holders.length === 1).length, moved, unlisted: plan.unlist.length, uncovered, audit: plan.audit };
    state.lastEscape = report;
    return report;
  }

  // ---- the reserve's own turn: after the escape and the top-up, what a leaving place held and one owner or none would be left holding ----
  async function fromTheReserve(gone) {
    if (!reserve.size()) return;
    const c = await counted(await census(space)), places = placesNow(), out = goneNow(); for (const u of gone) out.add(u);
    const goneOps = new Set([...gone].map(operatorOf)), ids = nodeIds(), up = new Set(places.filter((p) => p.ok !== false && !out.has(p.uri)).map((p) => p.uri));
    const reserved = [];
    for (const f of c.files) {
      const listed = (c.locations || {})[f.hash] || [];
      if (!listed.some((u) => out.has(u)) && ![...out].some((u) => (lastSeen.get(u) || new Set()).has(f.hash))) continue;   // the leaving place never had it
      const left = new Set(listed.filter((u) => !out.has(u)).map(operatorOf).filter(Boolean));
      if (left.size >= 2) continue;
      const size = Math.max(1, Number(f.size) || 0);
      for (const cand of reserve.candidates()) {
        if (!up.has(cand.host) || cand.free < size || listed.includes(cand.host) || left.has(operatorOf(cand.host)) || goneOps.has(operatorOf(cand.host))) continue;
        let r;
        try {
          if (!space.blobs.has(f.hash)) { try { await space.fetchFile(f.hash); } catch (e) { /* said below */ } }
          r = space.blobs.has(f.hash) ? await space.copyFileTo(cand.host, f.hash) : { ok: false, code: BYTES, why: 'the bytes are not on this device and the place did not give them' };
        } catch (e) { r = { ok: false, why: say(e) }; }
        if (!r.ok) { record('draw-failed', { uri: cand.host, operator: operatorOf(cand.host), file: f.hash, why: r.why }); if (r.code === BYTES) break; continue; }
        const d = reserve.draw(cand.host, f.hash, size), pin = placementOf(f.hash), overrodePin = !!pin && !(ids.has(cand.host) && pin.includes(ids.get(cand.host)));
        record('draw', { uri: cand.host, operator: operatorOf(cand.host), file: f.hash, bytes: size, ok: !!d, ...(overrodePin ? { overrodePin: true } : {}) });
        reserved.push({ hash: f.hash, to: cand.host, size, via: 'reserve', ...(overrodePin ? { overrodePin: true } : {}) });
        break;
      }
    }
    if (!reserved.length) return;
    if (state.lastEscape) { state.lastEscape.moved.push(...reserved); const done = new Set(reserved.map((x) => x.hash)); state.lastEscape.uncovered = state.lastEscape.uncovered.filter((u) => !done.has(u.hash)); }
    await topUp(['reserve-drawn'], new Set(reserved.map((x) => x.hash)));   // counted again, so what the summary says is what is true now
  }

  // ---- the work: serialised, coalesced, and it never rejects ----
  async function work(job) {
    if (shut) return;
    if (!placesNow().length) { state.last = { at: new Date(now()).toISOString(), trigger: [...job.reasons], skipped: 'there is no place to copy to yet', files: null, atRisk: null, why: [], moves: { planned: 0, done: 0, failed: 0 } }; return; }
    let moved = new Set();
    if (job.escape.size) { try { moved = new Set((await escape(job.escape, [...job.reasons], job.note)).moved.map((m) => m.hash)); } catch (e) { state.error = say(e); } }
    try { await topUp(job.reasons, moved); state.error = null; } catch (e) { state.error = say(e); }
    if (job.escape.size) { try { await fromTheReserve(job.escape); } catch (e) { state.error = say(e); } }
    await save();
  }
  async function loop() {
    try { await ready; while (pending) { const job = pending; pending = null; try { await work(job); } catch (e) { state.error = say(e); } } } finally { running = null; }
  }
  function schedule(reasons, escapeUris = [], note = null) {
    pending ||= { reasons: new Set(), escape: new Set(), note: null };
    for (const r of reasons) pending.reasons.add(r); for (const u of escapeUris) pending.escape.add(u);
    if (note) pending.note = note;
    if (!running) running = loop();
    return running;
  }
  const settled = async () => { while (running) await running; };

  // ---- the triggers: one cheap look at the end of each pass ----
  function nudge(info = {}) {
    try {
      if (shut) return;
      const why = [], escapes = [], places = placesNow(), uris = new Set(places.map((p) => p.uri));
      if (seen.routes === null) why.push('opened'); else for (const u of uris) if (!seen.routes.has(u)) why.push('place-added');
      seen.routes = uris;
      if (seen.files === null || info.fetched || info.published) {
        const hashes = new Set(liveFileEntries(space.viewAll()).map((e) => e.body.hash));
        if (seen.files !== null) for (const h of hashes) if (!seen.files.has(h)) { why.push('file-added'); break; }
        seen.files = hashes;
      }
      const behind = new Set(); try { for (const h of space.witness().healed || []) if (h && h.uri && (h.copied || h.refused)) behind.add(h.uri); } catch (e) { /* no report */ }
      for (const u of behind) if (!seen.behind.has(u)) { why.push('place-behind'); break; }
      seen.behind = behind;
      for (const p of places) { if (p.ok === false) seen.down.add(p.uri); else if (p.ok === true && seen.down.delete(p.uri)) why.push('place-answers-again'); }
      if (!fixed && recordState(fails, stateOf(places))) {   // which owners are not answering has changed: a row of the record the target is worked out from
        const was = targetNow().copies; measured = null; save();
        if (targetNow().copies > was) why.push('target-raised');
      }
      // the standings are costly to reach, and only a place that is not answering can be called silent: they are asked for while one is, or to learn once whether there is a trace at all
      let rows = null;
      if (state.signals.standing === null || silent.size || places.some((p) => p.ok !== true)) { try { rows = readStanding(); } catch (e) { rows = null; } state.signals.standing = Array.isArray(rows); }
      if (Array.isArray(rows)) {
        const byLabel = new Map(); for (const p of places) { const k = labelOf(p.uri); byLabel.set(k, [...(byLabel.get(k) || []), p.uri]); }
        const quiet = new Set();
        for (const row of rows) { const a = row && row.answers; if (a && (a.verdict === 'silent' || (a.verdict === 'changed' && a.now === 'silent'))) for (const u of byLabel.get(row.route) || []) quiet.add(u); }
        for (const u of quiet) if (!silent.has(u)) { silent.set(u, now()); escapes.push(u); why.push('place-silent'); }
        for (const u of [...silent.keys()]) if (!quiet.has(u) || !uris.has(u)) { silent.delete(u); why.push('place-answers-again'); }
      }
      if (why.length) schedule(why, escapes);
    } catch (e) { state.error = say(e); }   // whatever happens here stays here: the pass that called it has finished
  }

  // ---- what a person or the screen can ask ----
  const reclaim = async ({ uri, host, reason = 'reclaimed' } = {}) => {
    await ready;
    const places = placesNow(), want = typeof host === 'string' ? host.toLowerCase() : null;
    const hit = places.filter((p) => (uri && p.uri === uri) || (want && hostOf(p.uri) === want)).map((p) => p.uri);
    if (!hit.length) return { found: false, why: 'no place of this space is at that address' };
    for (const u of hit) leaving.add(u);
    record('reclaim', { uris: hit, reason }); await save();
    await schedule(['place-reclaimed'], hit, reason); await settled();
    return { found: true, leaving: hit, escape: state.lastEscape, check: state.last };
  };
  const restore = async (uri) => { await ready; const was = leaving.delete(uri); if (was) { record('restore', { uris: [uri] }); await save(); schedule(['place-restored']); await settled(); } return was; };
  // with nothing said about who or how much: this device's person, and as much as the place will take
  const pledge = async (uri, member = 'this device', capacity = Number.MAX_SAFE_INTEGER) => {
    await ready;
    if (typeof uri !== 'string' || !uri) return null;
    const r = reserve.pledge(uri, member, capacity); if (!r) return null;
    pledged.add(uri); record('pledge', { uri, operator: operatorOf(uri), member, capacity }); await save();
    return r;
  };
  const unpledge = async (uri) => {
    await ready;
    if (!reserve.release(uri)) return false;
    pledged.delete(uri); record('unpledge', { uri }); await save();
    schedule(['reserve-released']); await settled();
    return true;
  };
  const summary = () => {
    const l = state.last, places = placesNow(), ops = new Map(); for (const p of places) { const o = operatorOf(p.uri); (ops.get(o) || ops.set(o, []).get(o)).push(hostOf(p.uri) || p.uri); }
    const r = reserve.audit();
    let single = (l && l.single) || [];
    try { if (single.length) { const live = new Set(liveFileEntries(space.viewAll()).map((e) => e.body.hash)); single = single.filter((f) => live.has(f.hash)); } } catch (e) { /* as of the last check */ }
    return {
      single: single.map((f) => ({ ...f, operators: [...f.operators] })),
      on: true, copies: targetNow().copies, copiesIs: fixed ? 'set by the caller, not measured' : describeTarget(targetNow()),
      checked: !!l && !l.skipped, at: l ? l.at : null, trigger: l ? l.trigger : [], skipped: l && l.skipped ? l.skipped : null,
      files: l ? l.files : null, atRisk: l ? l.atRisk : null, why: l ? l.why : [], moves: l ? l.moves : null,
      operators: [...ops].map(([operator, hosts]) => ({ operator, places: hosts.length })), busy: !!running, error: state.error,
      leaving: [...leaving], silent: [...silent.keys()], standing: state.signals.standing,
      reserve: { pledged: r.pledged.length, places: r.pledged.map((p) => p.host), free: r.pledged.reduce((n, p) => n + p.free, 0), draws: r.draws.length },
      escape: state.lastEscape ? { at: state.lastEscape.at, moved: state.lastEscape.moved.length, uncovered: state.lastEscape.uncovered.length } : null,
    };
  };
  return {
    nudge, summary, settled, reclaim, restore, pledge, unpledge,
    /** run the check now, whatever happened; resolves to what it found */
    async check(reason = 'asked') { await ready; schedule([reason]); await settled(); return state.last; },
    /** everything, for a person who wants to read it: the last check and escape, the recent checks, the ledger, and the reserve as makeReserve audits it */
    report: () => ({ last: state.last, lastEscape: state.lastEscape, recent: recent.map((x) => ({ ...x })), ledger: ledger.map((x) => ({ ...x })), reserve: reserve.audit(), error: state.error }),
    audit: () => ({ ledger: ledger.map((x) => ({ ...x })), reserve: reserve.audit() }),
    close() { shut = true; },
  };
}
