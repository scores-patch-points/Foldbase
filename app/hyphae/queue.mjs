// queue.mjs: work put in by any of a person's devices, taken by whichever of them have room, all parts at once, and started again elsewhere when one goes. Pure: it knows messages and time, never sockets, files or the log.
//
// A JOB is parts of one kind of work ({ name, v, run(input, { saved, save, signal }) -> output }, as in work.mjs; the same input gives the same output, so a part may be run twice). Every device with room takes parts at the
// same time. Nobody assigns: a device takes when it has room, so a crowded one takes nothing.
//
// THE McCAULEY RULE for work (commons-escape.mjs has it for files): nothing is held in one place without knowing where it goes next. A job has a KEEPER, who hands out parts, and an UNDERSTUDY, who holds the same book.
//   a worker goes quiet      the keeper hands its part to another, from where the part last saved itself
//   the keeper goes quiet    the understudy keeps the job from then on (`term` goes up), names an understudy of its own, and what is being worked on goes on. A keeper that comes back to a higher term steps down
//   the asker goes quiet     the job goes on, and what came of it is held until it is fetched or the job ends (`until`)
//   both that held it gone   the asker has kept what it asked: not having heard of the job for three times `quiet`, it keeps it again itself, on the same term, so that if they do come back whoever ends first is heard. Not for `once`
//   all of them switched off `disk` has it: a book is written down before the job is said to be taken, a part's answer before its worker is let go, and an answer before its keeper is. Started again, each goes on with what it had
// When nothing is left to hand out, a device with room is given the part that has been out longest: the first answer counts and the other is told to stop.
//
// WHERE IT GOES. To whoever will have it done first, by the clock and not by a guess: from the moment it is handed out to its answer, files and all. Times are kept for each device, in the job and, for a kind that names its work
// (`sig(input)`), from one job to the next (`past`).
//   a device that would finish after the ones at work have done all that is left gets nothing
//   a part on a slow device is given to a faster one too when that one, from the start, would still be first: so work moves
//   (a part that went on from where another left it is not timed: how much of it was left is not known)
//   a part of a sort never timed on a device with room is tried there once, when it has been out for `quiet`: that is how it is learned
// NOTHING IS HELD UP. A device that says it is at work and never ends is not believed for ever: past twice its own time, or, with no time known, three times `quiet`, the part is given to another as well, and to a third when twice as
// long has gone by again. What failed on one device waits for others that may take it, and no longer than three times `quiet`: then it is tried there again. A device with no room is asked by its load manager's own bound (load.spare).
//
// ONCE. A part that does something in the world (sends, publishes) is not for running twice. `once: true`: it is handed out only when the understudy has said it wrote that down, and one whose worker went quiet is never handed
// out again: it is said to be 'not-known', and the person decides. A keeper that has named an understudy never names another in its place for
// such a job, so there is one line of keepers, only the last of them can hand a part out, and two halves of a cut network never both do.
//
// WHAT IS WRITTEN: to `disk`, if there is one, only while the job lasts (work-keep.mjs), by the devices that hold the book and the one that asked. To the log nothing: `note` is told twice a job, asked and ended, and whoever wires this decides what the log keeps. Beats, copies and answers are messages (`send`), heard now or never. A device talks to the
// devices of the job, and says "there is work" to at most NEAR others; a message is repeated by the next beat, so a lost one costs time and nothing else.
//
// DATA. Files a job needs (`data: { name: bytes }`) go in pieces, only to those who ask: a worker when it begins, and the understudy, so that they too are never in one place. Kept in memory by their hash, once for all parts, and
// let go with the last job here that names them. A piece is asked of whoever keeps the job, then of the asker and the others at it; what does not match its hash is thrown away and asked for elsewhere.
//
// WHAT A PART MAKES (`give(name, bytes)`) goes the same way back, and a part is not done before its files are held by more than the one that made them: the worker lets go when the keeper has them, the keeper when the asker has.
// The understudy fetches them too; if the keeper goes before it could, the part is done again. All that one job makes is at most `mostData`: what goes over that is said to have failed, and is not tried again.
//
// Typed gaps, hand-set: every number in QUEUE, and the twice and three times above. A file nobody has any more is waited for. A part and its answer are small (MOST characters): what is larger is a file. The kinds are what each device's person put on it: no code travels. Who may be a peer is the
// caller's to say; it must be the person's own devices only, for a worker reads its parts and a keeper all of them.
import { sha256 } from '../vendor/pharos/core.mjs';

export const QUEUE = Object.freeze({ piece: 120_000, ahead: 8, mostData: 64 * 1024 * 1024, beat: 3000, quiet: 10_000, near: 8, tries: 3, most: 48_000, hold: 30 * 24 * 3600_000 });
const newId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join(''), hashOf = (b) => hex(sha256(b));
const b64 = (u) => { let t = ''; for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(t); }, unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const nameOf = (k) => `${k.name}@${k.v}`;

/**
 * me: this device's name. peers() -> names of the person's other devices heard of now. send(to, message): may be lost. room() -> how many parts this device may run now. kinds: what it can do.
 * room(wanting) is told whether there is work it could do. disk: { book, part, drop, asked, answer, release, data, undata, all } (work-keep.mjs), all at once done or thrown.
 * Call `hear(from, message)` for what comes in and `tick()` every beat or oftener.
 */
export function makeQueue({ me, peers, send, kinds = [], room = () => 1, now = Date.now, note = () => {}, times = {}, onError = () => {}, past = new Map(), disk = null }) {
  const T = { ...QUEUE, ...times }, can = new Map(kinds.map((k) => [nameOf(k), k]));
  const kept = new Map(), under = new Map(), waits = new Map(), doing = new Map(), offers = new Map(), ended = new Map(), heard = new Map(), store = new Map(), coming = new Map(), fetched = new Set(), mine = new Map(), answers = new Map();
  // kept: jobs this device keeps; under: those it is understudy of; waits: those it asked for; doing: parts it runs; offers: job -> who keeps it, as far as heard here; ended: jobs over, so that a late message does not bring one back; fetched: those of them whose answer the asker has; store: data here, by hash; coming: data on its way; mine: what this device asked and another keeps now; answers: what came of jobs put in with `hold`, until released
  const down = (f) => { if (disk) try { f(disk); } catch (e) { onError(e); } };   // a disk that fails later on: the job goes on without it, and it is said
  const tell = (to, m) => { if (to === me) queueMicrotask(() => hear(me, m)); else try { Promise.resolve(send(to, m)).catch(onError); } catch (e) { onError(e); } };
  const sizes = (data) => (data || []).reduce((n, d) => n + d.size, 0);
  const others = () => peers().filter((p) => p !== me), quiet = (at) => now() - at > T.quiet;
  const partOf = (p) => ({ state: p.state, saved: p.saved, out: p.out, files: p.files, error: p.error, failed: p.failed, by: [...p.by.keys()] });
  const bookOf = (j) => ({ id: j.id, kind: j.kind, once: j.once, until: j.until, asker: j.asker, term: j.term, data: j.data, parts: j.parts.map((p) => ({ input: p.input, ...partOf(p) })) });
  const onDisk = (j) => ({ ...bookOf(j), keeper: j.keeper, understudy: j.understudy });
  const fromBook = (b, keeper) => ({ ...b, keeper, understudy: null, parts: b.parts.map((p) => ({ ...p, by: new Map((p.by || []).map((w) => [w, { since: now(), at: now() }])) })) });
  const over = (j) => j.parts.every((p) => p.state === 'done' || p.state === 'not-known' || p.state === 'failed');

  // ---- the data of a job ----
  const madeIn = (ps) => (ps || []).flatMap((p) => [...(p.files || []), ...(p.by ? [...p.by.values()].flatMap((x) => x.files || []) : [])]);   // the files the parts made, and those on their way from a worker
  const names = (d) => (d || []).map((x) => x.hash), used = () => new Set([...[...kept.values(), ...under.values(), ...mine.values(), ...doing.values(), ...offers.values(), ...waits.values()].flatMap((x) => names(x.data)), ...names([...kept.values(), ...under.values(), ...mine.values(), ...answers.values()].flatMap((x) => madeIn(x.parts))), ...names([...doing.values(), ...waits.values()].flatMap((x) => x.files || []))]);
  const tidy = () => { const now_ = used(); for (const h of store.keys()) if (!now_.has(h)) { store.delete(h); down((d) => d.undata(h)); } for (const [h, c] of coming) if (!now_.has(h)) { coming.delete(h); c.no(new Error('called off')); } };
  /** who may have it, the likeliest first: said by the job, never by the data */
  const holders = (c) => { const o = offers.get(c.id); return [...new Set([c.first, o && o.keeper, c.asker, ...others()].filter((p) => p && p !== me))]; };
  const pull = (c) => { const at = holders(c); if (!at.length) return; const to = c.src % 2 && at.length > 1 ? at[1 + (c.src >> 1) % (at.length - 1)] : at[0]; c.from = to; let out = 0;   // every second try is the likeliest again: it may only have been messages that were lost
    for (let i = 0; i < c.parts.length && out < T.ahead; i++) if (!c.parts[i]) { out++; if (!(c.asked.get(i) > now() - 2 * T.beat)) { c.asked.set(i, now()); tell(to, { t: 'need', id: c.id, hash: c.hash, i }); } } };
  function fetch(id, asker, d, first = null) {
    if (store.has(d.hash)) return Promise.resolve(store.get(d.hash)); let c = coming.get(d.hash); if (c && first) c.first = first;
    if (!c) { c = { id, asker, first, hash: d.hash, size: d.size, parts: new Array(Math.ceil(d.size / T.piece)).fill(null), asked: new Map(), src: 0, moved: now() }; c.all = new Promise((ok, no) => { c.ok = ok; c.no = no; }); c.all.catch(() => {}); coming.set(d.hash, c); pull(c); }
    return c.all;
  }
  /** get files that `from` has, then go on; asked again while they come, it is not done twice */
  const going = new Set();
  function bring(id, asker, files, from, then) {
    const k = `${id}|${from}|${names(files)}`; if (going.has(k)) return; going.add(k);
    Promise.all(files.map((f) => fetch(id, asker, f, from))).then(() => { going.delete(k); then(); }, () => going.delete(k)).catch(onError);
  }
  const lacks = (files) => (files || []).some((f) => !store.has(f.hash)), write = (files) => { for (const f of files || []) if (store.has(f.hash)) down((d) => d.data(f.hash, store.get(f.hash))); };
  /** what a part made is nowhere to be had any more: it is done again, or, if it may not be, that is said */
  const mend = (j) => { for (const p of j.parts) if (p.state === 'done' && lacks(p.files)) Object.assign(p, { state: j.once ? 'not-known' : 'waiting', out: undefined, files: undefined, error: j.once ? 'it was done, but the files it made are lost' : undefined }); };
  /** parts as they are given to whoever asked, with the bytes of their files */
  const whole = (ps) => ps.map((p) => (p.files ? { ...p, files: p.files.map((f) => ({ ...f, bytes: store.get(f.hash) })) } : p));
  function piece(m) {
    const c = coming.get(m.hash); if (!c || typeof m.b !== 'string' || !(m.i in c.parts) || c.parts[m.i]) return; c.parts[m.i] = unb64(m.b); c.moved = now();
    if (c.parts.some((p) => !p)) return pull(c); const all = new Uint8Array(c.parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of c.parts) { all.set(p, at); at += p.length; }
    if (all.length !== c.size || hashOf(all) !== c.hash) { c.parts.fill(null); c.asked.clear(); c.src++; return pull(c); }
    coming.delete(c.hash); store.set(c.hash, all); c.ok(all);
  }

  // ---- keeping a job ----
  /** what changed in one part, for the understudy. A part done once is handed out only after this was answered */
  const mark = (j, i, extra) => { const part = partOf(j.parts[i]); down((d) => d.part(j.id, i, part)); if (j.understudy) tell(j.understudy, { t: 'mark', id: j.id, term: j.term, i, part, ...extra }); };
  function nameUnderstudy(j) {
    const free = others().filter((p) => heard.has(p) && !quiet(heard.get(p)) && p !== j.understudy && !(j.left || new Set()).has(p)), k = free.length ? free[Math.floor(Math.random() * free.length)] : null;
    const was = j.understudy; j.understudy = k; j.seen = now(); if (k !== was) down((d) => d.book('keep', onDisk(j))); if (k) tell(k, { t: 'copy', book: bookOf(j) });
  }
  // ---- how long a part takes a device ----
  const middle = (l) => [...l].sort((a, b) => a - b)[l.length >> 1], sigOf = (j, i) => { try { const k = can.get(j.kind); return k && k.sig ? `${j.kind}|${k.sig(j.parts[i].input)}` : null; } catch { return null; } };
  const est = (j, i, who) => { const l = j.speed && j.speed.get(who); if (l) return middle(l); const g = sigOf(j, i); return g ? past.get(`${g}|${who}`) : undefined; };
  function timed(j, i, who, ms) { (j.took ||= []).push(ms); j.speed ||= new Map(); (j.speed.get(who) || j.speed.set(who, []).get(who)).push(ms); const g = sigOf(j, i); if (g) { const k = `${g}|${who}`, was = past.get(k); past.set(k, was === undefined ? ms : Math.round((was + ms) / 2)); } }
  /** would what is left be done sooner without this device? */
  function better(j, i, who) {
    const mine = est(j, i, who); if (mine === undefined) return false;
    const slots = []; for (const [n, p] of j.parts.entries()) if (p.state === 'out') for (const [w, x] of p.by) { const e = est(j, n, w); if (w !== who && e !== undefined && !quiet(x.at) && now() - x.since < 2 * e) slots.push({ e, free: Math.max(0, x.since + e - now()) }); }
    if (slots.length) { let last = 0; for (const p of j.parts) if (p.state === 'waiting') { const s = slots.reduce((a, c) => (c.free + c.e < a.free + a.e ? c : a)); s.free += s.e; last = Math.max(last, s.free); } return last <= mine; }
    // nobody at it yet: one known to be faster is waited for, two beats, if that is worth it
    return now() - j.begun < 2 * T.beat && others().some((o) => o !== who && !(j.parts[i].failed || []).includes(o) && est(j, i, o) + 2 * T.beat < mine);
  }
  function next(j, who) {
    const mine = (p) => p.by.has(who) || (p.failed || []).includes(who), k = j.parts.findIndex((p) => p.state === 'waiting' && !mine(p)); if (k >= 0) return better(j, k, who) ? -1 : k;
    if (j.once) return -1;
    const any = j.parts.findIndex((p) => p.state === 'waiting' && !p.by.size); if (any >= 0 && (now() - (j.parts[any].idle || 0) > 3 * T.quiet || !others().some((o) => !(j.parts[any].failed || []).includes(o) && o !== who))) return any;   // it failed here before, but there is nobody else, or none that took it
    let best = -1, gain = 0; j.parts.forEach((p, i) => {
      if (p.state !== 'out' || mine(p) || !p.by.size) return; const n = 2 ** (p.by.size - 1), [w, x] = [...p.by].reduce((a, c) => (c[1].since > a[1].since ? c : a)), out = now() - x.since, there = est(j, i, w), here = est(j, i, who); let g = 0;
      if (n === 1 && there !== undefined && here !== undefined && out < there) g = there - out - here;   // it would be first, from the start
      else if ((j.took || []).length) g = out - n * middle(j.took);                           // later than half of those that are done
      else if (n === 1 && here === undefined && sigOf(j, i) && out > T.quiet) g = out;        // never timed here: tried once
      else if (there !== undefined) g = out - 2 * n * there;                                  // it says it is at it, and should long be done
      else if (out > 3 * n * T.quiet) g = out;
      if (g > gain) { gain = g; best = i; }
    }); return best;
  }
  /** is one out for so long that another device may have it as well? Then it is said that there is work, or one that came since would never hear of it */
  const late = (j) => !j.once && j.parts.some((p, i) => { if (p.state !== 'out' || !p.by.size) return false; const n = 2 ** (p.by.size - 1), [w, x] = [...p.by].reduce((a, c) => (c[1].since > a[1].since ? c : a)), e = est(j, i, w); return now() - x.since > n * ((j.took || []).length ? middle(j.took) : e !== undefined ? 2 * e : 3 * T.quiet); });
  function hand(j, who) {
    if (j.keeper !== me || over(j)) return false;
    if (j.once && j.understudy && j.waitsFor) return false;   // one at a time: what was handed out last is not written down there yet
    const i = next(j, who); if (i < 0) return false; const p = j.parts[i];
    p.state = 'out'; p.by.set(who, { since: now(), at: now(), whole: p.saved === undefined });
    const give = () => tell(who, { t: 'part', id: j.id, term: j.term, i, kind: j.kind, input: p.input, saved: p.saved, ...(j.data ? { data: j.data, asker: j.asker } : {}) });
    if (j.once && j.understudy) { j.waitsFor = { i, give }; mark(j, i, { say: true }); } else { give(); mark(j, i); }
    return true;
  }
  function finish(j) {
    if (!over(j)) return; j.over = true;
    tell(j.asker, { t: 'ended', id: j.id, term: j.term, parts: j.parts.map((p) => ({ state: p.state, out: p.out, files: p.files, error: p.error })) });
  }
  function drop(id, got = false) { ended.set(id, now()); if (got) fetched.add(id); if (kept.has(id) || under.has(id) || mine.has(id)) down((d) => d.drop(id)); kept.delete(id); under.delete(id); mine.delete(id); offers.delete(id); for (const [k, d] of doing) if (d.id === id) { d.off.abort(); doing.delete(k); } tidy(); }
  const say = (j) => { for (const p of others().sort(() => Math.random() - 0.5).slice(0, T.near)) tell(p, { t: 'work', id: j.id, term: j.term, kind: j.kind }); };

  // ---- doing parts ----
  const busy = () => { let n = 0; for (const d of doing.values()) if (!d.out) n++; return n; };   // one that is done and waits for its keeper takes no room
  const mineNow = (id) => { for (const d of doing.values()) if (d.id === id) d.keeper = me; };   // this device keeps the job from now on: what it is at itself it tells itself
  const want = () => { let free = room([...offers.values()].some((o) => can.has(o.kind))) - busy(); for (const [id, o] of offers) { if (free <= 0) return; if (can.has(o.kind) && !(o.asked > now() - T.beat)) { o.asked = now(); free--; tell(o.keeper, { t: 'take', id, room: free + 1 }); } } };
  async function work(m, keeper) {
    const key = `${m.id}/${m.i}`, kind = can.get(m.kind); if (!kind || doing.has(key) || ended.has(m.id)) return;
    const d = { id: m.id, i: m.i, input: m.input, kind: m.kind, data: m.data, files: [], keeper, off: new AbortController(), saved: undefined, out: null }; doing.set(key, d); const o = offers.get(m.id); if (o && m.data) o.data = m.data;   // kept for the job's next part, while the job is heard of
    try { const out = await kind.run(m.input, { saved: m.saved ?? null, save: (s) => { if (JSON.stringify(s).length <= T.most) { d.saved = s; d.news = true; } }, signal: d.off.signal,
      data: async (name) => { const f = (m.data || []).find((x) => x.name === name); if (!f) throw new Error(`the job has no file ${name}`); return fetch(m.id, m.asker, f); }, files: (m.data || []).map((f) => f.name),
      give: (name, bytes) => { if (sizes(d.files) + bytes.length > T.mostData) throw new Error('the files it made are too large to send'); const hash = hashOf(bytes); store.set(hash, bytes); d.files.push({ name, hash, size: bytes.length }); } }); if (JSON.stringify(out ?? null).length > T.most) throw new Error('the output is not something one answer can carry'); d.out = { ok: true, out: out ?? null, ...(d.files.length ? { files: d.files } : {}) }; }
    catch (e) { d.out = { ok: false, error: String((e && e.message) || e).slice(-400) }; }
    if (doing.get(key) !== d) return;   // called off meanwhile
    tell(d.keeper, { t: 'out', id: d.id, i: d.i, ...d.out });   // repeated at each beat until the keeper says it has it
  }

  /** the understudy's own copy of what a part made */
  const copyOf = (u, p, from) => { if (p.state === 'done' && p.files) { if (lacks(p.files)) bring(u.id, u.asker, p.files, from, () => { if (under.has(u.id) || kept.has(u.id)) write(p.files); }); else write(p.files); } };

  // ---- what comes in ----
  const newer = (id, term) => { const j = kept.get(id); if (j && term > j.term) { kept.delete(id); if (j.asker === me) { mine.set(id, j); down((d) => d.book('mine', onDisk(j))); } else down((d) => d.drop(id)); return true; } return !j; };
  function hear(from, m) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' && m.t !== 'any' && m.t !== 'copy') return; if (from !== me) { heard.set(from, now()); for (const x of kept.values()) if (!x.understudy && !x.over) nameUnderstudy(x); }
    if (fetched.has(m.id || m.book?.id) && (m.t === 'here' || m.t === 'work' || m.t === 'copy' || m.t === 'mark')) { tell(from, { t: 'got', id: m.id || m.book.id, sure: true }); return; }   // a keeper that was away while the job ended: it can let go
    const j = kept.get(m.id), u = under.get(m.id);
    if (m.t === 'any') { for (const x of kept.values()) { if (!x.over) tell(from, { t: 'work', id: x.id, term: x.term, kind: x.kind }); else if (x.asker === from) finish(x); } return; }
    if (m.t === 'work' || m.t === 'moved') {   // `from` keeps this job
      if (ended.has(m.id)) return; const o = offers.get(m.id); if (o && o.term > m.term) { if (m.t === 'work') tell(from, { t: 'moved', id: m.id, term: o.term, keeper: o.keeper, kind: o.kind }); return; }
      const keeper = m.keeper || from; if (keeper !== me && !newer(m.id, m.term)) return;
      if (!o && (!can.has(m.kind) || room() <= busy())) tell(from, { t: 'hi', id: m.id });   // no room, or not its kind of work: it can still hold the book
      if (!o || o.keeper !== keeper) offers.set(m.id, { keeper, term: m.term, kind: m.kind, at: now(), asked: 0 }); else o.at = now();
      for (const d of doing.values()) if (d.id === m.id) d.keeper = keeper; const w = waits.get(m.id); if (w) w.at = now(); want(); return;
    }
    if (m.t === 'take') {
      if (!j) { if (ended.has(m.id)) tell(from, { t: 'none', id: m.id, over: true }); return; }
      let any = false; for (let n = Math.max(1, Math.min(64, m.room | 0)); n > 0 && hand(j, from); n--) any = true; if (!any && over(j)) tell(from, { t: 'none', id: m.id, over: true }); return;
    }
    if (m.t === 'part') { if (busy() < Math.max(1, room())) work(m, from); else tell(from, { t: 'back', id: m.id, i: m.i }); return; }
    if (m.t === 'back') { const p = j && j.parts[m.i]; if (p && p.state === 'out' && p.by.delete(from) && !p.by.size) { p.state = 'waiting'; mark(j, m.i); } return; }   // it had no room after all, and began nothing
    if (m.t === 'none') { const o = offers.get(m.id); if (o && o.keeper === from && m.over && !j && !u) { if (waits.has(m.id)) offers.delete(m.id); else drop(m.id); } return; }   // whoever keeps the job, or waits for it, holds on until the answer is fetched
    if (m.t === 'beat') {   // from a worker, about a part
      if (!j) { if (ended.has(m.id)) tell(from, { t: 'stop', id: m.id, i: m.i }); return; } const p = j.parts[m.i]; if (!p) return; if (p.state === 'done') { tell(from, { t: 'stop', id: j.id, i: m.i }); return; }
      const w = p.by.get(from); if (w) w.at = now(); else if (p.state !== 'failed') { p.by.set(from, { since: now(), at: now() }); p.state = 'out'; }   // it went quiet and is back, or had it from the keeper before
      if (m.saved !== undefined) { p.saved = m.saved; mark(j, m.i); } return;
    }
    if (m.t === 'out') {
      if (!j) { if (ended.has(m.id)) tell(from, { t: 'stop', id: m.id, i: m.i }); return; }
      const p = j.parts[m.i]; if (!p) return; if (p.state === 'done') { tell(from, { t: 'stop', id: j.id, i: m.i }); return; }
      if (m.ok && m.files && sizes(j.parts.flatMap((x) => x.files || [])) + sizes(m.files) > T.mostData) m = { ...m, ok: false, final: true, error: 'the files this job made are too large together' };
      if (m.ok && lacks(m.files)) {   // not done before they are here: its worker says it again at each beat, and if it goes the part is another's
        const x = p.by.get(from) || { since: now() }; x.at = now(); x.files = m.files; p.by.set(from, x); p.state = 'out'; bring(j.id, j.asker, m.files, from, () => { if (kept.get(m.id) === j) hear(from, m); }); return;
      }
      if (m.ok) write(m.files);
      const w = p.by.get(from); if (m.ok) { if (w && w.whole) { const ms = now() - w.since, g = sigOf(j, m.i); timed(j, m.i, from, ms); if (g) for (const [o, x] of p.by) if (o !== from && x.whole && past.get(`${g}|${o}`) === undefined) past.set(`${g}|${o}`, Math.max(ms, now() - x.since)); } for (const x of p.by.keys()) if (x !== from) tell(x, { t: 'stop', id: j.id, i: m.i }); p.by.clear(); p.state = 'done'; p.out = m.out; p.files = m.files; p.saved = undefined; p.error = undefined; }
      else { p.by.delete(from); (p.failed ||= []).push(from); p.error = m.error; if (!p.by.size) { p.state = j.once || m.final || p.failed.length >= T.tries ? 'failed' : 'waiting'; p.idle = now(); } }
      mark(j, m.i); tell(from, { t: 'stop', id: j.id, i: m.i }); if (over(j)) finish(j); else hand(j, from); return;
    }
    if (m.t === 'stop') { const k = `${m.id}/${m.i}`, d = doing.get(k); if (d && d.keeper === from) { doing.delete(k); d.off.abort(); want(); } return; }
    if (m.t === 'need') { const b = store.get(m.hash); if (!b) tell(from, { t: 'lacks', id: m.id, hash: m.hash }); else if ( Number.isInteger(m.i) && m.i >= 0 && m.i * T.piece < Math.max(1, b.length)) tell(from, { t: 'piece', id: m.id, hash: m.hash, i: m.i, b: b64(b.subarray(m.i * T.piece, (m.i + 1) * T.piece)) }); return; }
    if (m.t === 'piece') { piece(m); return; }
    if (m.t === 'lacks') { const c = coming.get(m.hash); if (c && c.from === from) { c.src++; c.moved = now(); c.asked.clear(); if (c.src % (2 * holders(c).length)) pull(c); } return; }   // the next at once; when all were asked, at the next beat
    // the understudy's side
    if (m.t === 'copy') { const b = m.book; if (!b || ended.has(b.id) || kept.has(b.id) && !newer(b.id, b.term)) return; const was = under.get(b.id); if (was && was.term > b.term) return; const own = { ...fromBook(b, from), at: now() }; under.set(b.id, own); down((d) => d.book('under', onDisk(own))); offers.set(b.id, { keeper: from, term: b.term, kind: b.kind, at: now(), asked: 0 }); tell(from, { t: 'kept', id: b.id, term: b.term }); for (const d of b.data || []) if (sizes(b.data) <= T.mostData) fetch(b.id, b.asker, d).then((all) => { if (under.has(b.id) || kept.has(b.id)) down((x) => x.data(d.hash, all)); }).catch(() => {}); for (const p of own.parts) copyOf(own, p, from); want(); return; }
    if (m.t === 'mark') { if (!u || m.term < u.term) { if (!u && !j && !ended.has(m.id)) tell(from, { t: 'lack', id: m.id }); return; } u.at = now(); const p = u.parts[m.i]; if (!p) return; Object.assign(p, m.part, { by: new Map((m.part.by || []).map((w) => [w, { since: now(), at: now() }])) }); down((d) => d.part(m.id, m.i, partOf(p))); copyOf(u, p, from); if (m.say) tell(from, { t: 'kept', id: m.id, term: u.term, i: m.i }); return; }
    if (m.t === 'here') { if (u && m.term >= u.term) { u.at = now(); tell(from, { t: 'kept', id: m.id, term: u.term }); } else if (!u && !j && !ended.has(m.id)) tell(from, { t: 'lack', id: m.id }); else if (j && j.term > m.term) tell(from, { t: 'moved', id: m.id, term: j.term, kind: j.kind }); return; }
    if (m.t === 'lack') { if (j && j.understudy === from) tell(from, { t: 'copy', book: bookOf(j) }); return; }
    if (m.t === 'kept') { if (j && j.understudy === from) { j.seen = now(); if (j.waitsFor && j.waitsFor.i === m.i) { const { give } = j.waitsFor; j.waitsFor = null; give(); } } return; }
    // the asker's side
    if (m.t === 'ended') { const w = waits.get(m.id), files = madeIn(m.parts); if (w && lacks(files)) { w.files = files; w.at = now(); bring(m.id, me, files, from, () => hear(from, m)); return; }   // whoever keeps it holds them until they are all here
      const parts = w && whole(m.parts); if (w) { write(w.hold ? files : null); if (w.hold) answers.set(m.id, { parts: m.parts, about: w.about }); down((d) => (w.hold ? d.answer(m.id, m.parts) : d.release(m.id))); } tell(from, { t: 'got', id: m.id }); if (!w) return;
      waits.delete(m.id); if (j && from !== me && j.understudy) tell(j.understudy, { t: 'got', id: m.id, sure: true }); if (!j || from !== me) drop(m.id, true); note({ ended: m.id, parts: m.parts.length, ok: m.parts.every((p) => p.state === 'done'), ms: now() - w.since }); w.done(parts); return; }
    if (m.t === 'got') { if (j && (j.asker === from || m.sure)) { if (j.understudy) tell(j.understudy, { t: 'got', id: m.id }); drop(m.id, true); } else if (u && (u.keeper === from || m.sure)) drop(m.id, true); }
  }

  /** keep a job (again) that was put away here: what this device itself was at is not going on any more */
  function restart(j) {
    mend(j); j.keeper = me; mineNow(j.id); j.waitsFor = null; j.seen = now(); kept.set(j.id, j); offers.set(j.id, { keeper: me, term: j.term, kind: j.kind, at: now(), asked: 0 });
    j.parts.forEach((p, i) => { if (!doing.has(`${j.id}/${i}`)) p.by.delete(me); for (const x of p.by.values()) x.at = now(); if (p.state === 'out' && !p.by.size) p.state = j.once ? 'not-known' : 'waiting'; }); down((d) => d.book('keep', onDisk(j)));
  }
  function wait(id, w) { const e = { since: now(), at: now(), ...w }; e.p = new Promise((done, fail) => { e.done = done; e.fail = fail; }); waits.set(id, e); return e.p; }
  /** what this device had when it was last switched off */
  if (disk) {
    const had = disk.all(); for (const [h, b] of had.data) store.set(h, b);
    for (const a of had.asked) if (a.answer) answers.set(a.id, { parts: a.answer, about: a.about }); else { const b = had.books.find((x) => x.id === a.id); wait(a.id, { until: a.until, data: b && b.data, hold: true, about: a.about }).catch((e) => answers.set(a.id, { error: e.message, about: a.about })); }
    for (const b of had.books) {
      if (now() > b.until) { down((d) => d.drop(b.id)); continue; } const j = { ...fromBook(b, b.keeper), understudy: b.understudy, begun: now() };
      if (b.role === 'keep') restart(j); else if (b.role === 'mine') mine.set(b.id, j); else { under.set(b.id, { ...j, understudy: null, at: now() }); offers.set(b.id, { keeper: b.keeper, term: b.term, kind: b.kind, at: now(), asked: 0 }); for (const d of b.data || []) if (!store.has(d.hash)) queueMicrotask(() => fetch(b.id, b.asker, d).then((all) => down((x) => x.data(d.hash, all))).catch(() => {})); queueMicrotask(() => { const u = under.get(b.id); if (u) for (const p of u.parts) copyOf(u, p, u.keeper); }); }
    }
    tidy();
  }

  /** every beat: say what is held here, notice who went quiet, take what there is room for */
  function tick() {
    for (const d of doing.values()) { if (d.out) tell(d.keeper, { t: 'out', id: d.id, i: d.i, ...d.out }); else { tell(d.keeper, { t: 'beat', id: d.id, i: d.i, ...(d.news ? { saved: d.saved } : {}) }); d.news = false; } }
    for (const j of [...kept.values()]) {
      if (now() > j.until) { drop(j.id); continue; }
      j.parts.forEach((p, i) => { let gone = false; for (const [w, x] of p.by) if (quiet(x.at) && p.state === 'out') { p.by.delete(w); gone = true; } if (gone && !p.by.size) { p.state = j.once ? 'not-known' : 'waiting'; mark(j, i); } });
      if (j.understudy && quiet(j.seen)) { if (!j.once) { (j.left ||= new Set()).add(j.understudy); nameUnderstudy(j); } } else if (!j.understudy) { j.left = null; nameUnderstudy(j); }
      if (j.understudy) tell(j.understudy, { t: 'here', id: j.id, term: j.term }); if (j.waitsFor) mark(j, j.waitsFor.i, { say: true });
      if (over(j)) finish(j); else { if (j.parts.some((p) => p.state === 'waiting') || (late(j) && !(now() - j.said < T.quiet))) { j.said = now(); say(j); } if (j.asker !== me) tell(j.asker, { t: 'work', id: j.id, term: j.term, kind: j.kind }); }
    }
    for (const u of [...under.values()]) {
      if (now() > u.until) { drop(u.id); continue; } if (!quiet(u.at)) continue;
      under.delete(u.id); const was = u.keeper, j = { ...u, keeper: me, term: u.term + 1, begun: now(), left: new Set([was]) }; for (const p of j.parts) for (const [w, x] of p.by) if (w === was) p.by.delete(w); else x.at = now();   // the others are given time to say they are at it
      j.parts.forEach((p) => { if (p.state === 'out' && !p.by.size) p.state = j.once ? 'not-known' : 'waiting'; }); mend(j); kept.set(j.id, j); mineNow(j.id); j.understudy = null; down((d) => d.book('keep', onDisk(j))); offers.set(j.id, { keeper: me, term: j.term, kind: j.kind, at: now(), asked: 0 }); if (!over(j)) nameUnderstudy(j);   // all done: the asker is told first, and may have it already; if not, one is named at the next beat
      for (const p of new Set([...others(), j.asker])) if (p !== me) tell(p, { t: 'moved', id: j.id, term: j.term, kind: j.kind }); else if (waits.has(j.id)) waits.get(j.id).at = now(); if (over(j)) finish(j);
    }
    for (const [id, w] of waits) {
      if (now() > w.until) { waits.delete(id); drop(id); down((d) => d.release(id)); w.fail(Object.assign(new Error('the job was not finished in its time'), { code: 'TIMEOUT' })); continue; }
      const j = mine.get(id); if (j && !j.once && !under.has(id) && !kept.has(id) && now() - w.at > 3 * T.quiet) { mine.delete(id); j.over = false; j.begun = now(); j.left = null; restart(j); }   // nobody that had it is heard of
    }
    for (const c of coming.values()) { if (quiet(c.moved)) { c.src++; c.moved = now(); c.asked.clear(); } pull(c); }
    for (const [id, at] of ended) if (now() - at > T.hold) { ended.delete(id); fetched.delete(id); }
    for (const [id, o] of offers) if (!kept.has(id) && !under.has(id) && quiet(o.at) && ![...doing.values()].some((d) => d.id === id)) offers.delete(id);
    if (store.size || coming.size) tidy(); want();
  }
  return {
    /** put work in: resolves to one { state: 'done' | 'failed' | 'not-known', out, files: [{ name, size, bytes }], error } a part, in order. It is written down when this returns. id: the caller's own, 24 figures, so that asking again is not asking twice.
     * hold: the answer is kept, through a restart too, until `release(id)`; about: a word on it, given back by `answer` and `jobs` */
    put(kind, inputs, { once = false, until = now() + T.hold, data = null, id = newId(), hold = false, about = null } = {}) {
      if (answers.has(id) || waits.has(id)) return this.answer(id).then((a) => { if (a.error) throw new Error(a.error); return a.parts; }); const name = typeof kind === 'string' ? kind : nameOf(kind); for (const x of inputs) if (JSON.stringify(x).length > T.most) throw Object.assign(new Error('a part is too large to send'), { code: 'TOO_LARGE' });
      if (!inputs.length) return Promise.resolve([]);
      const files = data && Object.entries(data).map(([n, b]) => { const hash = hashOf(b); return { name: n, hash, size: b.length, b }; }); if (sizes(files) > T.mostData) throw Object.assign(new Error('the files are too large to send'), { code: 'TOO_LARGE' });
      for (const f of files || []) store.set(f.hash, f.b); const said = files ? files.map(({ b, ...f }) => f) : undefined;
      const j = { id, kind: name, data: said, once, until: Math.min(until, now() + T.hold), asker: me, term: 1, begun: now(), keeper: me, understudy: null, parts: inputs.map((input) => ({ input, state: 'waiting', by: new Map(), failed: [] })) };
      if (disk) try { for (const f of files || []) disk.data(f.hash, f.b); disk.book('keep', onDisk(j)); disk.asked(id, { kind: name, parts: inputs.length, until: j.until, about }); } catch (e) { for (const f of [() => disk.drop(id), () => disk.release(id), tidy]) try { f(); } catch { /* the first fault is the one to say */ } throw e; }   // not written: not taken
      const p = wait(id, { until: j.until, data: said, hold, about }); kept.set(id, j); offers.set(id, { keeper: me, term: 1, kind: name, at: now(), asked: 0 });
      note({ asked: id, kind: name, parts: inputs.length }); nameUnderstudy(j); say(j); want(); return p;
    },
    /** what came of a job put in here, now or before a restart: { parts, about } or { error, about }, when it is over; null: none such */
    answer: (id) => { if (answers.has(id)) { const a = answers.get(id); return Promise.resolve(a.parts ? { ...a, parts: whole(a.parts) } : a); } const w = waits.get(id); return w ? w.p.then((parts) => ({ parts, about: w.about }), (e) => ({ error: e.message, about: w.about })) : null; },
    release: (id) => { answers.delete(id); down((d) => d.release(id)); tidy(); },
    jobs: () => [...[...waits].map(([id, w]) => { const j = kept.get(id); return { id, about: w.about, over: false, ...(j ? { parts: j.parts.length, done: j.parts.filter((p) => p.state === 'done').length } : {}) }; }), ...[...answers].map(([id, a]) => ({ id, about: a.about, over: true }))],
    /** for a screen: the jobs asked for or worked on here: [{ id, mine, what, parts, done, here, away }]. `what` is what the kind itself calls it (kind.what), never its input */
    shows: () => [...new Set([...waits.keys(), ...kept.keys(), ...[...doing.values()].map((d) => d.id)])].map((id) => {
      const j = kept.get(id) || under.get(id) || mine.get(id), at = [...doing.values()].filter((d) => d.id === id), k = can.get(j ? j.kind : at[0] && at[0].kind); let what = ''; try { what = k && k.what ? k.what(j ? j.parts[0].input : at[0].input) : ''; } catch { /* its name will do */ }
      return { id, mine: waits.has(id), what: what || (k && k.name) || '', here: at.filter((d) => !d.out).length, ...(kept.has(id) || under.has(id) ? { parts: j.parts.length, done: j.parts.filter((p) => p.state === 'done').length, away: j.parts.filter((p) => p.state === 'out' && [...p.by.keys()].some((x) => x !== me)).length } : {}) };
    }),
    hear, tick, ask: () => { for (const p of others().slice(0, T.near)) tell(p, { t: 'any' }); },
    state: () => ({ keeping: [...kept.values()].map((j) => ({ id: j.id, kind: j.kind, understudy: j.understudy, term: j.term, parts: j.parts.length, done: j.parts.filter((p) => p.state === 'done').length })), under: [...under.keys()], doing: [...doing.values()].map((d) => ({ id: d.id, i: d.i })), data: store.size + coming.size }),
    /** is there a job heard of that this device could work on? */
    offered: () => [...offers.values()].some((o) => can.has(o.kind)),
    stop: () => { for (const d of doing.values()) d.off.abort(); doing.clear(); },
  };
}
