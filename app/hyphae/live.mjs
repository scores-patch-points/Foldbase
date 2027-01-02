// live.mjs: a drive of pieces that is changed while it is open. It knows things, bytes and the store; never how they are asked for (tools/virtual-drive.mjs) or where they lie.
// What is written waits in memory, never in a plain file. When it is asked to be safe (`commit`), or has waited, only the pieces around what changed are cut and kept again: the cuts fall where they fell before, so the rest of the recipe stays.
// The old version stays in the log, and its pieces on the drive (pieces.mjs `past`).
// SAFE: what was committed (programs do that when they save, macOS when a file is closed) is on the drive before the answer. A new name, a rename or a removal follows within SOON: a crash may lose the last of those, never a file that was there.
// A program that commits a few bytes at a time (a database) would keep about one piece each time. With `soon` (soon.mjs) everything that is done is written there first, in order, and only now and then cut into pieces and named in the log
// (`checkpoint`); what a crash leaves is then the state as it was at some moment, and never before the last commit.
// Typed gaps: SOON, IDLE, MOST, ALL, ROOM, FULL, EVERY and BIG are typed in.
import { cutAt, MAX } from './pieces.mjs';
const BLOCK = 64 * 1024, SOON = 1000, IDLE = 5000, MOST = 64 * 1024 * 1024, ALL = 256 * 1024 * 1024, ROOM = 192 * 1024 * 1024, FULL = 32 * 1024 * 1024, EVERY = 10 * 60 * 1000, BIG = 8 * 1024 * 1024, RECORD = 1024 * 1024;
const fail = (code, message) => Object.assign(new Error(message || code), { code });
/** one after another; one that fails does not stop the next */
const line = () => { let last = Promise.resolve(); return (go) => { const r = last.then(go); last = r.catch(() => {}); return r; }; };
export const turns = line;
export const pathOf = (n) => { const p = []; for (; n.up; n = n.up) p.push(n.name); return p.reverse().join('/'); };

/** inStore: the one turn at the store, shared by all that write to it (`turns()`). room(): bytes free where the store is. touch(): someone is here */
export function makeLive(store, { room = () => Infinity, touch = () => {}, saw = () => {}, soon = SOON, idle = IDLE, most = MOST, tell = () => {}, inStore = line(), journal = null, every = EVERY, full = FULL, through = null } = {}) {
  const { state } = store, pending = new Set();
  let total = 0, broken = null, next = null, timer = null, stamped = 0, closed = false;
  const whole = () => { if (broken) throw fail(broken.code === 'ENOSPC' || broken.say === 'the drive is full' ? 'ENOSPC' : 'EIO', `nothing more can be written until the drive is opened again: ${broken.message}`); if (closed) throw fail('EIO', 'closed'); };
  const storing = async (go) => { whole(); try { return await go(); } catch (e) { if (!broken) { broken = e; tell(`Could not write to the drive: ${e.say || e.message}. What was saved before is safe. Open the drive again to go on.`); } throw e; } };
  /** what is said from here on was done now, by hand */
  const stamp = (every = 0) => { const now = Date.now(); if (now - stamped > every || !state.live) { stamped = now; store.say(['at', new Date(now).toISOString(), true]); } };
  // `through`: another live drive on the same store has a journal, and this one has none: what is said goes out with that one's next whole state, or its journal would be done again over things it did already
  const flush = () => (through ? storing(through) : next ||= inStore(() => { next = null; return storing(() => store.flush()); }));

  // ---- with `journal`: changes go in beside each other; what must be alone waits until they are out, and they wait for it
  let inside = 0, shutting = null, emptied = null, point = null, began = Date.now(), redoing = false, changed = false; const alones = line();
  const enter = async () => { touch(); while (shutting) await shutting; inside++; }, leave = () => { if (!--inside && emptied) emptied(); };
  const change = async (go) => { if (!journal) return go(); await enter(); try { return await go(); } finally { leave(); } };
  const alone = (go) => alones(async () => { let open; shutting = new Promise((r) => { open = r; }); try { if (inside) await new Promise((r) => { emptied = r; }); emptied = null; return await go(); } finally { shutting = null; open(); } });
  const jot = (what, bytes) => { if (!journal || redoing) return; whole(); changed = true; journal.add(what, bytes); };
  const due = () => changed || pending.size > 0 || store.waiting > 0;
  async function turnOver() { for (const n of [...pending]) await save(n); await storing(async () => { store.say(['soon', await journal.next(), journal.secret]); }); changed = false; await flush(); journal.forget(); began = Date.now(); }
  /** everything so far is in the log, and the journal begins again */
  const checkpoint = () => (point ||= (async () => { whole(); for (const n of [...pending]) await save(n); await alone(turnOver); })().finally(() => { point = null; }));
  const dirty = (n, a, b) => { if (!journal || redoing) return; const D = n.dirty ||= [], l = D.at(-1); if (l && a <= l[1] && b >= l[0]) { l[0] = Math.min(l[0], a); l[1] = Math.max(l[1], b); } else D.push([a, b]); };
  const owing = (n) => (n.dirty || []).reduce((x, [a, b]) => x + b - a, 0);
  /** what was written to a file and not yet put down, put down */
  const down = (n) => { if (!n.dirty?.length) return null; return waits(n).turn(async () => { const D = n.dirty; n.dirty = null; if (!D) return; for (const [a, z] of D) for (let p = a; p < Math.min(z, n.m.size); p += RECORD) { const b = await view(n, p, Math.min(p + RECORD, z, n.m.size)); if (n.dead) return; jot(['w', pathOf(n), p], b); } if (!n.dead) jot(['m', pathOf(n), n.m.size, n.m.note]); }); };

  /** what waits for a file: blocks over a base of whole pieces. Past the base and outside the blocks it is zeros */
  const waits = (n) => (n.w ||= { blocks: new Map(), base: { recipe: n.m.recipe, size: n.m.size }, clip: null, at: 0, turn: line() });
  const drop = (w, i) => { if (w.blocks.delete(i)) total -= BLOCK; };
  async function fromBase(w, from, to, out, at) { for await (const b of store.bytes(w.base, from, to, saw)) { out.set(b, at); at += b.length; } }
  async function view(n, from, to) {
    const w = n.w, out = Buffer.alloc(to - from);
    for (let p = from; p < to;) {
      let i = Math.floor(p / BLOCK); const b = w.blocks.get(i);
      if (b) { const z = Math.min(to, (i + 1) * BLOCK); b.copy(out, p - from, p - i * BLOCK, z - i * BLOCK); p = z; continue; }
      while (i * BLOCK < to && !w.blocks.has(i)) i++;
      const z = Math.min(to, i * BLOCK), e = Math.min(z, w.base.size); if (p < e) await fromBase(w, p, e, out, p - from); p = z;
    }
    return out;
  }
  /** cut and keep what changed. `last` false: more is still coming, so the open end waits */
  async function settle(n, last) {
    const w = n.w, size = n.m.size, { state: { pieces } } = store, old = w.base.recipe, off = [0]; for (const p of old) off.push(off.at(-1) + pieces[p].size);
    const spans = [], add = (a, b) => { const s = spans.at(-1); if (a >= b) return; if (s && a <= s[1]) s[1] = Math.max(s[1], b); else spans.push([a, b]); };
    const all = [...w.blocks.keys()].sort((a, b) => a - b).map((i) => [i * BLOCK, (i + 1) * BLOCK]); if (size > w.base.size) all.push([w.base.size, size]);
    for (const [a, b] of all.sort((x, y) => x[0] - y[0])) add(w.clip !== null && a < w.clip ? w.clip : a, Math.min(b, size));
    const out = []; let bi = 0, pos = 0, open = null; const win = Buffer.alloc(spans.length ? MAX : 0);
    for (const [from, to] of spans) {
      if (to <= pos) continue;
      let k = bi, z = old.length; while (k < z) { const m = (k + z + 1) >> 1; if (m < old.length && off[m] <= from) k = m; else z = m - 1; }   // the piece it begins in; past the end, the last one: its cut was only the end of the file
      for (; bi < k; bi++) out.push(old[bi]);
      pos = off[bi]; let have = 0;
      for (;;) {
        if (!last && to === size && size - pos < MAX) { if (pos > off[k] || k === old.length) open = pos; break; }
        const more = Math.min(MAX - have, size - pos - have); if (more > 0) { (await view(n, pos + have, pos + have + more)).copy(win, have); have += more; }
        const end = cutAt(win, have), b = Buffer.from(win.subarray(0, end)); win.copy(win, 0, end, have); have -= end;
        out.push(await inStore(() => storing(() => { stamp(1000); return store.keep(b); }))); pos += end;
        while (bi < old.length && off[bi] < pos) bi++;
        if (pos >= size || (pos >= to && bi < old.length && off[bi] === pos)) break;
      }
      if (open !== null || pos >= size) break;
      if (!last && to === size) return;   // nothing whole to keep yet
    }
    if (open === null && pos < size) for (; bi < old.length; bi++) out.push(old[bi]);
    const kept = open ?? size; w.base = { recipe: out, size: kept }; w.clip = kept;
    for (const i of [...w.blocks.keys()]) if ((i + 1) * BLOCK <= kept || open === null) drop(w, i);
  }
  const same = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
  function sayMade(n) {
    whole(); stamp(); const at = pathOf(n), was = state.made.get(at), recipe = n.w?.base.recipe || n.m.recipe, { size, note } = n.m, k = was ? same(was.recipe, recipe) : 0;
    const hash = recipe.length === n.m.recipe.length && same(recipe, n.m.recipe) === recipe.length ? n.m.hash : '';   // '': no hash of the whole; each piece has its own
    store.say(['made', at, k ? { size, hash, same: k, recipe: recipe.slice(k), note } : { size, hash, recipe, note }]); n.m = state.made.get(at); n.known = true;
  }
  const save = async (n) => {
    const go = async () => { if (n.dead || !pending.has(n)) return; if (n.w) await settle(n, true); if (n.dead) return; pending.delete(n); sayMade(n); if (n.w && !n.w.blocks.size) n.w.base = { recipe: n.m.recipe, size: n.m.size }; };
    return n.w ? n.w.turn(go) : go();
  };
  const mark = (n) => { if (!n.up || n.dead) return; pending.add(n); if (!timer && !closed) timer = setTimeout(tick, soon); };
  async function tick() {
    try { if (journal) { if (!redoing && due() && (Date.now() - began > every || journal.size > full)) await checkpoint(); timer = null; if (due() && !broken && !closed) timer = setTimeout(tick, soon); return; } for (const n of [...pending]) if (!n.w?.blocks.size || Date.now() - n.w.at >= idle) await save(n); if (store.waiting) await flush(); } catch (e) { if (!broken) tell(`${e.message}`); }
    timer = null; if ((pending.size || store.waiting) && !broken && !closed) timer = setTimeout(tick, soon);
  }
  const set = (n, note, size = n.m.size) => { n.m = { ...n.m, size, note: { ...n.m.note, ...note } }; n.ctime = Date.now(); mark(n); };
  const gone = (n, at, said = false) => { if (!said) jot(['g', at]); n.dead = true; n.dirty = null; pending.delete(n); if (n.w) { for (const i of [...n.w.blocks.keys()]) drop(n.w, i); } if (state.made.has(at)) { stamp(); store.say(['gone', at]); } if (!timer && !closed) timer = setTimeout(tick, soon); };
  const live = {
    /** run a change of names or bytes: beside others, never while the log is being brought up to date */
    change, checkpoint,
    /** the same, begun after now: what another has just said is surely in it */
    async fresh() { while (point) await point.catch(() => {}); return checkpoint(); },
    /** a new thing: it is there from now on */
    born(n) { mark(n); jot(['b', pathOf(n), n.m.note]); },
    /** what is said about a thing is another: its rights, its owner, its time */
    noted(n, note) { set(n, note); jot(['n', pathOf(n), note]); },
    /** before a file takes another's place, or is seen under a second name: what was written to it is not lost with the old one */
    ready: (n) => (journal ? down(n) : save(n)),
    copied(from, to) { jot(['c', from, to]); },
    /** do again what the journal holds (`redo` does one), then go on from there */
    async redo(redo) { redoing = true; let n; try { n = await journal.replay(store.state.soon?.n || 0, redo); } finally { redoing = false; } store.held = true; await alone(turnOver); return n; },
    whole() { touch(); whole(); },
    set, mark, gone,
    async read(n, from, to) { return n.w ? n.w.turn(() => view(n, from, Math.min(to, n.m.size))) : null; },
    async write(n, at, b) {
      touch(); whole(); if (room() - total - b.length < ROOM) throw fail('ENOSPC');
      const w = waits(n);
      return w.turn(async () => {
        if (n.dead) throw fail('ESTALE');
        for (let p = at; p < at + b.length;) {
          const i = Math.floor(p / BLOCK), from = i * BLOCK, z = Math.min(at + b.length, from + BLOCK); let k = w.blocks.get(i);
          if (!k) { k = p === from && z === from + BLOCK ? Buffer.alloc(BLOCK) : Buffer.concat([await view(n, from, Math.max(from, Math.min(from + BLOCK, n.m.size))), Buffer.alloc(BLOCK)], BLOCK); w.blocks.set(i, k); total += BLOCK; }
          b.copy(k, p - from, p - at, z - at); p = z;
        }
        if (w.clip !== null && at < w.clip) w.clip = null; dirty(n, at, at + b.length);
        w.at = Date.now(); set(n, { mtime: w.at }, Math.max(n.m.size, at + b.length));
        if (w.blocks.size * BLOCK >= most || total >= ALL) await settle(n, false);
        touch();
      });
    },
    async resize(n, size) {
      touch(); whole(); if (size > n.m.size && room() - total < ROOM) throw fail('ENOSPC'); const w = waits(n);
      return w.turn(async () => {
        if (size < n.m.size) {
          for (const i of [...w.blocks.keys()]) if (i * BLOCK >= size) drop(w, i);
          const cut = w.blocks.get(Math.floor(size / BLOCK)); if (cut) cut.fill(0, size % BLOCK);
          if (size < w.base.size) {   // whole pieces stay; what is left of the one it ends in waits with the rest
            let k = 0, o = 0; while (o + state.pieces[w.base.recipe[k]].size <= size) o += state.pieces[w.base.recipe[k++]].size;
            const kept = w.clip !== null || ![...w.blocks.keys()].some((i) => i * BLOCK < o);   // is all before `o` as the base has it? A change before it that still waits must be cut again, or it is lost
            const first = Math.floor(o / BLOCK); for (let i = first; i * BLOCK < size; i++) if (!w.blocks.has(i)) { const b = Buffer.alloc(BLOCK); (await view(n, i * BLOCK, Math.min(size, (i + 1) * BLOCK))).copy(b); w.blocks.set(i, b); total += BLOCK; }
            w.base = { recipe: w.base.recipe.slice(0, k), size: o }; w.clip = kept ? o : null;
          }
        }
        if (n.dirty) n.dirty = n.dirty.filter(([a]) => a < size); w.at = Date.now(); set(n, { mtime: w.at }, size); jot(['s', pathOf(n), size]);
      });
    },
    /** before a file takes another's place: it is all there */
    save,
    renamed(from, to, over, dir = true) { stamp(); if (over) gone(over, to, true); jot(['r', from, to]); if (!journal || dir || state.made.has(from)) store.say(['named', from, to]); /* with a journal, a file the log never had leaves no trace in it */ if (!timer && !closed) timer = setTimeout(tick, soon); },
    async commit(n) {
      if (!journal) return live.put(n); touch(); whole(); if (owing(n) > BIG) return checkpoint();   // much at once goes into pieces straight away, and is written once
      await change(async () => { await down(n); await storing(() => journal.sync()); }); if (journal.size > full) { const p = checkpoint(); if (journal.size > 4 * full) await p; else p.catch(() => {}); }
    },
    async put(n) { touch(); whole(); if (pending.has(n)) await save(n); await flush(); touch(); },
    /** this file is that version now: a change like any other, so it can be taken back too */
    async become(n, m) { whole(); const go = () => { if (n.dead) return; if (n.w) { for (const i of [...n.w.blocks.keys()]) drop(n.w, i); n.w.base = { recipe: m.recipe, size: m.size }; n.w.clip = null; } n.m = m; n.ctime = Date.now(); mark(n); }; return n.w ? n.w.turn(go) : go(); },
    /** all that was changed so far is in the log */
    async settled() { if (journal) return checkpoint(); for (const n of [...pending]) await save(n); await flush(); },
    /** alone with the store: nothing is kept meanwhile */
    alone: (go) => (journal ? alone(async () => { if (due()) await turnOver(); return inStore(go); }) : inStore(go)),
    get waiting() { return due(); }, get broken() { return broken; },
    async close() { try { if (journal && !broken) { if (due()) await checkpoint(); await journal.close(); } else if (!broken) { for (const n of [...pending]) await save(n); await flush(); } } finally { closed = true; clearTimeout(timer); } if (broken) throw broken; },
  };
  return live;
}
