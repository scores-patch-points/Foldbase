// THE INCREMENTAL FOLD'S ORACLE. After every action the page makes `refreshLog(); D = fold()`, and both went over the WHOLE log: making each entry safe (safeEntry, about 1.7 microseconds an entry) and folding it (0.4 to 0.6).
// Measured on the real engine at 32,000 entries (generated log, CPU time, a loaded machine): refreshLog 60 to 70 ms, of which the engine's own view() is 12, and fold 13 to 20. Both now KEEP what they built: while the log has
// only grown at the end, the entries already made safe stay, and the fold applies only the new entries onto the kept state (a fold is a left fold; what an earlier entry means can change only by a new retract or tomb+, which is
// folded whole, as is anything else that is not an append at the end).
// THE ORACLE is the page as it was: its refreshLog (the one line, below) and its fold (fixtures/page-fold-before.js, verbatim) run beside the page's own, over the SAME fake engine, and after EVERY step the whole state and the whole
// LOG are compared (test 1; test 2 does the same to the fold alone, with the LOG array changed directly). The steps are random: appends at the end of every op the fold handles (the person's own writes), foreign entries taken in at
// the middle, one taken out of the middle and one put in with one added at the end (the first and last entries stay, and the log has grown), an entry that is not in this branch's view put in the middle (the ids stay, the seqs
// shift), withdrawals, deletions for good and a withdrawal of a withdrawal, a withdrawal of an entry that has not arrived yet, a block put after one whose own entry is dead, a reply that quotes what is then deleted for good, entries
// the page leaves out, who has vouched for old entries changing, a history prefix, an empty log, a LOG cleared by something else. Whether the fast path may be taken is worked out from the MODEL of the steps (the old part the same
// entry in the same place, no new retract or tomb+), and the fold's own counter (fold.stats) must say it was taken exactly then: a fold that always does the whole thing fails, and so does one that does the fast thing when it must not.
// Test 3 holds what the fold hands out. Test 4 BREAKS THE CODE ON PURPOSE: each break is a text change to the page's code, and the oracle must turn red on it. Test 5 measures the cost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as Chat from '../chat.mjs';
import { seeded, randomOp } from './fixtures/page-fold-ops.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const at = (m, from = 0) => { const i = page.indexOf(m, from); assert.ok(i >= 0, `the page has ${m}`); return i; };
const KEPT_AT = at("/* The page's LOG is the engine's view"), FOLD_AT = at('/* ================= FOLD: state = fold(log)'), SEED_AT = at('/* ================= SEED');
const SAFE = page.slice(at('const IDISH='), KEPT_AT);                                        // safeEntry and what it needs: not changed
const OLD_REFRESH = 'function refreshLog(){LOG.length=0;for(const e of ENGINE.view()){const x=safeEntry(e);if(x)LOG.push(x);}}';   // the page's, verbatim, before it kept anything
const OLD_FOLD = fs.readFileSync(new URL('./fixtures/page-fold-before.js', import.meta.url), 'utf8');
const NEW_CODE = (text) => ({ page: text.slice(text.indexOf('const IDISH='), text.indexOf('/* ================= SEED')), fold: text.slice(text.indexOf('/* ================= FOLD: state = fold(log)'), text.indexOf('/* ================= SEED')) });
const OLD_PAGE = `${SAFE}\n${OLD_REFRESH}\n${OLD_FOLD}`;

/** a page: its code in a context of its own, over a fake engine whose view() is `view` (a new array of new entries each call, as the engine's is) */
function makePage(code, view) {
  const cx = vm.createContext({ window: { Chat }, Chat, ENGINE: { view }, console });
  vm.runInContext(`const LOG = []; let D = null, CNT = 0; const FONTS = { sans: 1, serif: 1, mono: 1 }; const safeBlock = (x) => x;\n${code}`, cx);
  const ev = (s) => vm.runInContext(s, cx), json = (s) => JSON.parse(ev(`JSON.stringify(${s})`));
  return { ev, state: () => json('D'), log: () => json('LOG'), hist: (k) => json(`fold(${k})`), stats: () => json('fold.stats || null') };
}

const clone = (x) => JSON.parse(JSON.stringify(x));

/** one random session: the same steps done to the page as it is and to the page as it was; returns what it built (for the non-vacuity guards). mode 'page': through refreshLog and a fake engine; mode 'fold': the LOG array
 *  changed directly, with the old entries' objects kept in it, so the fold's own check of the old part is on trial without refreshLog's */
function session(seed, { code, mode = 'page', steps = 80 }) {
  const R = seeded(seed), int = (k) => Math.floor(R() * k), pick = (a) => a[int(a.length)];
  let counter = 0, stepNo = 0;
  const world = [];   // what the engine holds, in order; an entry is { id, op, body: [for the page, for the old page], writer, ts, ok, sig, hidden, obj }
  const mkRaw = (op, body) => { const n = ++counter; return { id: 'e' + n, op, body: [clone(body), clone(body)], writer: R() < 0.1 ? 'guest.x' : 'w', ts: 1_700_000_000_000 + n * 1000, ok: R() < 0.5, sig: R() < 0.5 ? 's' + n : '', hidden: false, obj: [null, null] }; };
  // seq is the position in the whole engine log; an entry that is not in this view (another branch's) still takes a position
  const view = (k) => () => { const out = []; world.forEach((e, i) => { if (!e.hidden) out.push({ id: e.id, writer: e.writer, seq: i + 1, ts: e.ts, op: e.op, body: e.body[k], of: [], seen: [], sig: e.sig, ok: e.ok, addr: 'a', br: null }); }); return out; };
  const NEW = makePage(code, view(0)), OLD = makePage(OLD_PAGE, view(1));
  const place = (pg, k) => { const L = pg.ev('LOG'), objs = []; world.forEach((e, i) => { if (!e.hidden) objs.push(e.obj[k] || (e.obj[k] = { id: e.id, writer: e.writer, seq: i + 1, ts: e.ts, op: e.op, body: e.body[k] })); }); L.length = 0; L.push(...objs); };
  const chatOp = () => R() < 0.6 ? ['chatmsg+', { chat: 'ch' + int(2), id: 'm' + counter, role: pick(['user', 'sys']), text: 'hi', cites: R() < 0.5 ? ['doc:d' + int(4)] : [], att: R() < 0.3 ? [{ kind: 'doc', id: 'd' + int(4), name: 'x' }] : [] }] : ['chat=', { id: 'ch' + int(2), title: 'T' + int(5), projectId: R() < 0.5 ? 'p0' : null }];
  const dupBlock = () => { const bl = world.filter((e) => e.op === 'blk+'); if (!bl.length) return null; const b = pick(bl).body[0]; return ['blk+', { doc: b.doc, id: b.id, t: 'p', x: 'again ' + counter, ...(R() < 0.5 ? { after: b.id } : {}) }]; };   // a block id that is already in the document
  const plainOp = () => { for (;;) { if (R() < 0.12) return chatOp(); if (R() < 0.08) { const d = dupBlock(); if (d) return d; } const o = randomOp(R, world); if (o && o[0] !== 'retract' && o[0] !== 'tomb+') return o; } };
  const junkOp = () => ['cell=', { tb: 't1', rid: 'not an id!', fid: 'f1', v: 1 }];   // safeEntry leaves it out of the page's LOG
  const withdrawOp = () => {
    let target; const r = R();
    if (r < 0.08) target = 'e' + (counter + 2 + int(3));   // an entry that has not arrived yet (its own id is the next)
    else if (r < 0.55) { const c = world.filter((e) => ['doc+', 'file+', 'tb+'].includes(e.op)); target = (c.length ? pick(c) : pick(world)).id; }   // what a reply may have quoted
    else target = pick(world).id;   // anything, including a withdrawal
    return [R() < 0.75 ? 'retract' : 'tomb+', { of: target }];
  };
  const tally = { steps: 0, incremental: 0, whole: 0, history: 0, tables: 0, rows: 0, docs: 0, blocks: 0, dupDocs: 0, forgotten: 0, tombKept: 0, deadAfter: 0, kinds: {} };
  const stepBoth = () => { if (mode === 'fold') { place(NEW, 0); place(OLD, 1); NEW.ev('D = fold()'); OLD.ev('D = fold()'); } else { NEW.ev('refreshLog(); D = fold()'); OLD.ev('refreshLog(); D = fold()'); } };
  // What the fast path may be taken on, from the MODEL and not from the code under test: the old part must be the same entry in the same place (the page: its id and its seq; the LOG array: the very object), and nothing new may be a
  // retract or a tomb+ (that the page does not leave out). Whether it was TAKEN is read from the counters the fold keeps.
  const token = (e, i) => (mode === 'page' ? `${e.id}@${i + 1}` : e);
  const visible = () => { const out = []; world.forEach((e, i) => { if (!e.hidden) out.push({ e, t: token(e, i) }); }); return out; };
  let seen = null;   // what the fold last saw
  const spec = (now) => !seen || now.length < seen.length || seen.some((x, i) => x.t !== now[i].t) ? 'whole' : now.slice(seen.length).some((x) => x.e.op === 'retract' || x.e.op === 'tomb+') ? 'whole' : 'incremental';
  const check = (what, expectNow) => {
    stepNo++; tally.steps++; tally.kinds[what] = (tally.kinds[what] || 0) + 1;
    const now = visible(), expect = expectNow || spec(now);
    const s0 = NEW.stats(); stepBoth(); const s1 = NEW.stats();
    const here = `seed ${seed}, step ${stepNo} (${what}, ${mode})`, n = NEW.state(), o = OLD.state();
    assert.deepEqual(n, o, `${here}: the state is not what the whole fold of the old page makes`);
    if (mode === 'page') assert.deepEqual(NEW.log(), OLD.log(), `${here}: the LOG is not what the old refreshLog makes`);
    const did = s1.whole - s0.whole === 1 && s1.incremental === s0.incremental && s1.history === s0.history ? 'whole' : s1.incremental - s0.incremental === 1 && s1.whole === s0.whole && s1.history === s0.history ? 'incremental' : 'other';
    assert.equal(did, expect, `${here}: the fold was done ${did}, it should be ${expect}`);
    seen = now; tally[did]++; tally.tables += o.tb.length; tally.docs += o.docs.length;
    tally.rows += o.tb.reduce((k, t) => k + t.r.length, 0); tally.blocks += o.docs.reduce((k, d) => k + d.blocks.length, 0);
    tally.dupDocs += o.docs.filter((d) => new Set(d.blocks.map((x) => x.id)).size < d.blocks.length).length;
    tally.forgotten += o.chats.reduce((k, c) => k + c.msgs.filter((m) => m.text === Chat.FORGOTTEN).length, 0);
    if (did === 'incremental' && NEW.ev('FOLDED.tomb')) tally.tombKept++;
  };
  const interior = () => 1 + int(Math.max(1, world.length - 1));

  for (const [op, body] of [['ws+', { id: 'w1', name: 'W' }], ['ws+', { id: 'w2', name: 'W2' }]]) world.push(mkRaw(op, body));
  for (let i = 0; i < 40; i++) world.push(mkRaw(...plainOp()));
  check('the first fold');
  for (let i = 0; i < steps; i++) {
    const r = R();
    if (r < 0.40) { for (let k = 1 + int(3); k > 0; k--) world.push(mkRaw(...plainOp())); check('append at the end'); }
    else if (r < 0.48 && world.length) { world.push(mkRaw(...withdrawOp())); check('withdraw or delete for good'); }
    else if (r < 0.54) { for (let k = 1 + int(2); k > 0; k--) world.splice(interior(), 0, mkRaw(...plainOp())); check('foreign entry taken in at the middle'); }
    else if (r < 0.57 && mode === 'page') { const h = mkRaw(...plainOp()); h.hidden = true; world.splice(interior(), 0, h); check('an entry of another branch at the middle (ids stay, seqs shift)'); }
    else if (r < 0.60 && world.length > 3) { world.splice(int(world.length), 1); check('an entry taken out'); }
    else if (r < 0.63 && world.length > 6) { world.splice(2 + int(world.length - 4), 1); world.splice(2 + int(world.length - 4), 0, mkRaw(...plainOp())); if (R() < 0.7) world.push(mkRaw(...plainOp())); check('one taken out and one put in at the middle, one added at the end: the first and last entries stay where they were'); }
    else if (r < 0.69) { for (let k = 1 + int(3); k > 0; k--) { const w = pick(world); w.ok = !w.ok; w.sig = w.sig ? '' : 's' + int(99); } check('who has vouched for old entries changes'); }
    else if (r < 0.75) {
      const blocks = world.filter((e) => e.op === 'blk+');
      if (!blocks.length) { world.push(mkRaw(...plainOp())); check('append at the end'); continue; }
      const dead = pick(blocks), doc = dead.body[0].doc;
      world.push(mkRaw('retract', { of: dead.id })); check('a block withdrawn');
      const bx = 'bx' + counter; world.push(mkRaw('blk+', { doc, id: bx, t: 'p', x: 'after a dead one', after: dead.body[0].id }));
      world.push(mkRaw('blkm=', { doc, id: pick(blocks).body[0].id, after: dead.body[0].id })); world.push(mkRaw('blk=', { doc, id: dead.body[0].id, x: 'edit of a dead one' }));
      check('a block put after one whose own entry is dead');
      const d = OLD.state().docs.find((x) => x.id === doc); if (d && d.blocks.some((x) => x.id === bx)) tally.deadAfter++;
    }
    else if (r < 0.80) {
      const upto = pick([0, 1, int(world.length + 1), world.length, int(world.length + 1)]);
      const s0 = NEW.stats(), h = NEW.hist(upto), s1 = NEW.stats();
      assert.deepEqual(h, OLD.hist(upto), `seed ${seed}, history up to ${upto} (${mode})`);
      assert.deepEqual([s1.whole - s0.whole, s1.incremental - s0.incremental, s1.history - s0.history], [0, 0, 1], `seed ${seed}: a history prefix is folded whole, whether or not it is the whole log, and it does not touch what is kept`);
      tally.history++; check('the fold after a history prefix');
    }
    else if (r < 0.82) { world.length = 0; world.push(mkRaw('ws+', { id: 'w1', name: 'W' })); check('the log emptied and started again'); }
    else if (r < 0.85) {
      const q = counter, doc = mkRaw('doc+', { id: 'dq' + q, ws: 'w1', title: 'Quoted' });
      if (!world.some((e) => e.op === 'chat+' && e.body[0].id === 'chq')) world.push(mkRaw('chat+', { id: 'chq' }));
      world.push(doc, mkRaw('chatmsg+', { chat: 'chq', id: 'mq' + q, role: 'sys', text: 'it says', cites: ['doc:dq' + q], att: [] })); check('a reply quotes a document');
      world.push(mkRaw('tomb+', { of: doc.id })); check('the document is deleted for good');
      world.push(mkRaw('chatmsg+', { chat: 'chq', id: 'mr' + q, role: 'sys', text: 'and again', cites: ['doc:dq' + q], att: [{ kind: 'doc', id: 'dq' + q, name: 'x' }] })); check('another reply quotes it, with a deletion for good in the log');
    }
    else if (r < 0.88) check('nothing new');
    else if (r < 0.91 && mode === 'page') { const had = NEW.ev('LOG.length'); NEW.ev('LOG.length = 0'); OLD.ev('LOG.length = 0'); check('LOG cleared by something else', had ? 'whole' : 'incremental'); }
    else { world.push(mkRaw(...junkOp())); world.push(mkRaw(...plainOp())); check('an entry the page leaves out, then a plain one'); }
  }
  return tally;
}

const SEEDS = 60;
const sum = (rows, k) => rows.reduce((n, t) => n + t[k], 0);

for (const mode of ['page', 'fold']) {
  test(`${mode === 'page' ? '1. the page\'s refreshLog and fold against the page as it was, through a fake engine' : '2. the page\'s fold against the old fold, with the LOG array changed directly'}: ${SEEDS} random sessions, the whole state after every step, and the fast path taken where it should be`, () => {
    const { page: code, fold: foldOnly } = NEW_CODE(page), rows = [];
    for (let seed = 1; seed <= SEEDS; seed++) rows.push(session(seed, { code: mode === 'page' ? code : `${SAFE}\n${foldOnly}`, mode }));
    const steps = sum(rows, 'steps'), inc = sum(rows, 'incremental'), whole = sum(rows, 'whole'), hist = sum(rows, 'history');
    const kinds = {}; for (const t of rows) for (const [k, v] of Object.entries(t.kinds)) kinds[k] = (kinds[k] || 0) + v;
    console.log(`  ${mode}: ${steps} steps (${inc} incremental, ${whole} whole, ${hist} history prefixes); state compared after each: ${sum(rows, 'tables')} tables, ${sum(rows, 'rows')} rows, ${sum(rows, 'docs')} docs, ${sum(rows, 'blocks')} blocks, ${sum(rows, 'dupDocs')} docs with repeated block ids, ${sum(rows, 'forgotten')} forgotten replies, ${sum(rows, 'tombKept')} fast steps with a deletion for good kept, ${sum(rows, 'deadAfter')} blocks put after a dead one`);
    // non-vacuity. The floors are typed in (a declared gap, not a measure), chosen well below what the first run built, which is written beside each: an oracle that compares empty states, or a fast path that is never taken, proves nothing
    assert.ok(inc > steps * 0.5, `the fast path is taken in most steps (${inc} of ${steps}; first run: 3,690 of 5,369 through refreshLog, 3,773 of 5,361 on the fold alone)`);
    assert.ok(whole > steps * 0.1, `and the whole fold is taken where it must be (${whole})`);
    assert.ok(hist > 100, `history prefixes are tried (${hist}; first run: 270 and 239)`);
    assert.ok(sum(rows, 'tables') > 4000 && sum(rows, 'rows') > 5000 && sum(rows, 'docs') > 3500 && sum(rows, 'blocks') > 2500, `the sessions build real state (${sum(rows, 'tables')} tables, ${sum(rows, 'rows')} rows, ${sum(rows, 'docs')} documents, ${sum(rows, 'blocks')} blocks; the floors are typed in, below what the first run built, 6383, 7217, 4886 and 3972: a declared gap, not a measure)`);
    assert.ok(sum(rows, 'dupDocs') > 300, `some documents have blocks whose ids repeat (${sum(rows, 'dupDocs')}; first run: 992 and 689), so the scan that stays for them is exercised on the fast path too`);
    assert.ok(sum(rows, 'forgotten') > 100, `a reply is forgotten (a deletion for good of what it quoted) in some of the states compared (${sum(rows, 'forgotten')}; first run: 7,732 and 6,491)`);
    assert.ok(sum(rows, 'tombKept') > 100, `and the fast path is taken with a deletion for good in the log, the gone addresses asked again (${sum(rows, 'tombKept')}; first run: 2,304 and 2,344)`);
    assert.ok(sum(rows, 'deadAfter') > 20, `blocks are put after one whose own entry is dead, on the fast path, and show in the document (${sum(rows, 'deadAfter')}; first run: 56 and 51)`);
    for (const k of ['append at the end', 'withdraw or delete for good', 'foreign entry taken in at the middle', 'an entry taken out', 'one taken out and one put in at the middle, one added at the end: the first and last entries stay where they were', 'who has vouched for old entries changes', 'a block withdrawn', 'the log emptied and started again', 'nothing new', 'the fold after a history prefix']) assert.ok(kinds[k] > 20, `the step "${k}" is done (${kinds[k]})`);
    if (mode === 'page') for (const k of ['an entry of another branch at the middle (ids stay, seqs shift)', 'LOG cleared by something else', 'an entry the page leaves out, then a plain one']) assert.ok(kinds[k] > 20, `the step "${k}" is done (${kinds[k]})`);
  });
}

test('3. what the fold hands out: a new top-level state each time, its lists its own, no helper map in it; the state held from before is not changed under its holder', () => {
  const cx = makePage(NEW_CODE(page).page, () => world.map((e, i) => ({ id: e.id, writer: 'w', seq: i + 1, ts: 1, op: e.op, body: e.body, of: [], seen: [], sig: '', ok: true, addr: 'a', br: null })));
  const world = []; let n = 0; const add = (op, body) => world.push({ id: 'e' + (++n), op, body: clone(body) });
  add('ws+', { id: 'w1', name: 'W' }); add('tb+', { id: 't1', ws: 'w1', name: 'T' }); add('fld+', { tb: 't1', id: 'f1', n: 'F', t: 'text' }); add('row+', { tb: 't1', id: 'r1', v: {} }); add('doc+', { id: 'd1', ws: 'w1', title: 'D' }); add('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'a' });
  add('chat+', { id: 'ch1' }); add('file+', { ws: 'w1', hash: 'h1', name: 'f', size: 1 }); add('project+', { id: 'p1', name: 'P' }); add('media+', { id: 'v1', title: 'V' }); add('form+', { id: 'fm1', tb: 't1', json: '{}' }); add('map', { src: 's', col: 'c' }); add('feed+', { id: 'fd1', url: 'https://a.test/feed', title: 'A' });
  const step = () => { cx.ev('refreshLog(); D = fold(); 0'); return cx.ev('D'); };
  const before = step(), held = { ws: before.ws, tb: before.tb, files: before.files, docs: before.docs, forms: before.forms, media: before.media, projects: before.projects, feeds: before.feeds, chats: before.chats, mapLog: before.mapLog };
  const lengths = Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.length]));
  add('ws+', { id: 'w2', name: 'W2' }); add('tb+', { id: 't2', ws: 'w2', name: 'T2' }); add('row+', { tb: 't1', id: 'r2', v: {} }); add('doc+', { id: 'd2', ws: 'w1', title: 'D2' }); add('blk+', { doc: 'd1', id: 'b2', t: 'p', x: 'b', after: 'b1' });
  add('chat+', { id: 'ch2' }); add('file+', { ws: 'w1', hash: 'h2', name: 'g', size: 1 }); add('project+', { id: 'p2', name: 'P2' }); add('media+', { id: 'v2', title: 'V' }); add('form+', { id: 'fm2', tb: 't1', json: '{}' }); add('map', { src: 's', col: 'd' }); add('feed+', { id: 'fd2', url: 'https://b.test/feed', title: 'B' });
  const after = step(), s = cx.stats();
  assert.equal(s.incremental, 1, 'the second fold was the fast one'); assert.notEqual(after, before, 'a new top-level state');
  for (const k of Object.keys(held)) { assert.notEqual(after[k], held[k], `${k}: a list of its own`); assert.equal(held[k].length, lengths[k], `${k}: the list held from before is the length it was`); assert.equal(after[k].length, lengths[k] + 1, `${k}: and the new one has the new entry`); }
  assert.equal(after.tb[0], before.tb[0], 'a table is the same object, updated in place (documented: nothing in the page writes into the state, nothing but D itself is keyed on it)');
  assert.equal(before.tb[0].r.length, 2, 'so a table held from before shows the new row');
  assert.deepEqual(Object.keys(after).sort(), Object.keys(makePage(`${SAFE}\n${OLD_FOLD}`, () => []).ev('fold()')).sort(), 'the state has the keys the old fold gave it and no helper map');
  for (const [name, o] of [['a table', after.tb[0]], ['a document', after.docs[0]], ['a block', after.docs[0].blocks[0]]]) for (const v of Object.values(o)) assert.ok(!(v instanceof Map) && !(v instanceof WeakMap) && !(v instanceof Set) && !(v instanceof WeakSet), `${name} holds no helper map or set`);
});

test('feeds: followed once each, only at an https address and with plain words for a name; unfollowing takes one out and leaves the list held from before', () => {
  const world = []; let n = 0; const add = (op, body) => world.push({ id: 'e' + (++n), op, body: clone(body) });
  const cx = makePage(NEW_CODE(page).page, () => world.map((e, i) => ({ id: e.id, writer: 'w', seq: i + 1, ts: 1, op: e.op, body: e.body, of: [], seen: [], sig: '', ok: true, addr: 'a', br: null })));
  const feeds = () => { cx.ev('refreshLog(); D = fold(); 0'); return cx.ev('D').feeds; };
  add('feed+', { id: 'a', url: 'https://a.test/', title: 'A' }); add('feed+', { id: 'a', url: 'https://again.test/', title: 'Again' }); add('feed+', { id: 'b', url: 'https://b.test/', title: { toString: 1 } });
  for (const url of ['http://192.168.1.1/', 'javascript:alert(1)', 'file:///etc/passwd', { a: 1 }, null]) add('feed+', { id: 'x' + n, url, title: 'x' });
  const before = feeds(); assert.deepEqual(clone(before), [{ id: 'a', url: 'https://a.test/', title: 'A', eid: 'e1' }, { id: 'b', url: 'https://b.test/', title: '', eid: 'e3' }]);
  add('feed=', { id: 'a', off: true }); assert.deepEqual(clone(feeds()).map((f) => f.id), ['b']); assert.equal(before.length, 2);
});

// THE BREAKS. Each is a change to the page's code, as text, that a careless edit could make; the oracle must go red on it (an assertion that compares and finds a difference, not a crash). `from` must be in the page exactly once.
const BREAKS = [
  ['a stale prefix accepted after a middle insert: refreshLog compares only the ends of the old part', "if(v.id!==LOGKEPT.ids[i]||v.seq!==LOGKEPT.seqs[i]||(v.own||'')!==LOGKEPT.own[i])keep=false;else{", "if((i===0||i===n0-1)&&(v.id!==LOGKEPT.ids[i]||v.seq!==LOGKEPT.seqs[i]))keep=false;else{", ['page']],
  ['the seq ignored: an entry of another branch put in at the middle shifts every seq after it', "if(v.id!==LOGKEPT.ids[i]||v.seq!==LOGKEPT.seqs[i]||(v.own||'')!==LOGKEPT.own[i])keep=false;else{", "if(v.id!==LOGKEPT.ids[i])keep=false;else{", ['page']],
  ['a LOG cleared by something else not noticed', 'let keep=V.length>=n0&&LOG.length===LOGKEPT.nLog;', 'let keep=V.length>=n0;', ['page']],
  ['ok and sig not copied into the entries kept', 'x.ok=v.ok;x.sig=v.sig;', '', ['page']],
  ['the fold takes the old part to be the same when only its last entry is', 'for(let i=0;same&&i<n;i++)if(LOG[i]!==E[i])same=false;', 'if(n&&LOG[n-1]!==E[n-1])same=false;', ['fold']],
  ['the fold never checks the old part', 'for(let i=0;same&&i<n;i++)if(LOG[i]!==E[i])same=false;', '', ['fold']],
  ['a new retract applied incrementally', "if(op==='retract'||op==='tomb+')same=false;", "if(op==='tomb+')same=false;", ['page', 'fold']],
  ['a new tomb+ applied incrementally', "if(op==='retract'||op==='tomb+')same=false;", "if(op==='retract')same=false;", ['page', 'fold']],
  ['an index not kept: the row index made again for the new entries', 'foldRun(K0,E,n);', 'K0.RI=new WeakMap();foldRun(K0,E,n);', ['page', 'fold']],
  ['an index not kept: the table index made again for the new entries', 'foldRun(K0,E,n);', 'K0.TBI=new Map();foldRun(K0,E,n);', ['page', 'fold']],
  ['an index not kept: the document index made again for the new entries', 'foldRun(K0,E,n);', 'K0.DI=new Map();foldRun(K0,E,n);', ['page', 'fold']],
  ['what is withdrawn not kept: the set of dead ones made again for the new entries', 'foldRun(K0,E,n);', 'K0.dead=new Set();foldRun(K0,E,n);', ['page', 'fold']],
  ['an edit applied twice', 'foldRun(K0,E,n);', 'foldRun(K0,E,n);foldRun(K0,E,n);', ['page', 'fold']],
  ['the last phase skipped on the fast path', 'const S=foldShow(K0,true);', 'const S={...K0.S};', ['page', 'fold']],
  ['the last phase without the filter on tables whose database is gone', 'S.tb=R.tb.filter(t=>S.ws.some(w=>w.id===t.ws));', 'S.tb=R.tb.slice();', ['page', 'fold']],
  ['the last phase without the filter on dead blocks', 'for(const d of K.SHOW)d.blocks=K.ALL.get(d).filter(x=>!x.dead);', 'for(const d of K.SHOW)d.blocks=K.ALL.get(d).slice();', ['page', 'fold']],
  ['a dead block taken out of the kept list, where later blocks are placed after it', 'for(const d of K.SHOW)d.blocks=K.ALL.get(d).filter(x=>!x.dead);', 'for(const d of K.SHOW){K.ALL.set(d,K.ALL.get(d).filter(x=>!x.dead));d.blocks=K.ALL.get(d);}', ['page', 'fold']],
  ['the gone addresses not asked when the log holds a deletion for good', 'whole&&!K.tomb?new Set():Chat.goneAddrs(LOG)', 'whole?new Set():Chat.goneAddrs(LOG)', ['page', 'fold']],
  ['a history prefix taking the fast path', 'if(whole&&K0){', 'if(K0){', ['page', 'fold']],
  ['a history prefix taking the whole log', 'const whole=upto==null,K0=FOLDED;', 'const whole=true,K0=FOLDED;', ['page', 'fold']],
  ['the lists handed out are the kept lists', 'forms:R.forms.slice(),ws:R.ws.slice(),', 'forms:R.forms,ws:R.ws,', ['held']],
];

test('4. each break of the incremental code, made on purpose, turns the oracle red', () => {
  const caught = [];
  for (const [name, from, to, where] of BREAKS) {
    assert.equal(page.split(from).length - 1, 1, `the page has "${from.slice(0, 50)}" exactly once (${name})`);
    const text = page.replace(from, () => to), code = NEW_CODE(text);
    let red = null;
    if (where.includes('held')) {
      try {
        const world = []; let n = 0; const add = (op, body) => world.push({ id: 'e' + (++n), op, body });
        const cx = makePage(code.page, () => world.map((e, i) => ({ id: e.id, writer: 'w', seq: i + 1, ts: 1, op: e.op, body: e.body, of: [], seen: [], sig: '', ok: true, addr: 'a', br: null })));
        add('ws+', { id: 'w1', name: 'W' }); add('form+', { id: 'fm1', tb: 't1', json: '{}' }); cx.ev('refreshLog(); D = fold()'); const held = cx.ev('D.forms'), len = held.length;
        add('form+', { id: 'fm2', tb: 't1', json: '{}' }); cx.ev('refreshLog(); D = fold()'); if (held.length !== len) red = 'a list held from before changed under its holder';
      } catch (e) { red = 'crashed: ' + e.message; }
      assert.ok(red && !red.startsWith('crashed'), `the break "${name}" turned test 3's check red: ${red}`);
      caught.push([name, red]); continue;
    }
    for (const mode of where) {
      for (let seed = 1; seed <= SEEDS && !red; seed++) {
        try { session(seed, { code: mode === 'page' ? code.page : `${SAFE}\n${code.fold}`, mode, steps: 80 }); }
        catch (e) { if (e && e.code === 'ERR_ASSERTION') red = `seed ${seed} (${mode}): ${String(e.message).split('\n')[0].slice(0, 150)}`; else throw new Error(`the break "${name}" crashed the page's code instead of showing a difference: ${e && e.stack}`); }
      }
      if (red) break;
    }
    assert.ok(red, `the break "${name}" is not caught: the oracle stays green on it`);
    caught.push([name, red]);
  }
  for (const [name, red] of caught) console.log(`  red: ${name}\n       ${red}`);
  assert.equal(caught.length, BREAKS.length);
  assert.ok(caught.length >= 6, 'six breaks or more');
});

test('4b. an entry that comes to read otherwise, in the same place (somebody else\'s row after all, whose.mjs), is read again, and as written again after', () => {
  const body = (op, b) => ({ op, body: b }), L = [body('ws+', { id: 'w', name: 'W' }), body('tb+', { id: 't', ws: 'w', name: 'T' }), body('fld+', { tb: 't', id: 'f', n: 'F', t: 'text' }), body('row+', { tb: 't', id: 'r', v: { f: 'mine' } }), body('cell=', { tb: 't', rid: 'r', fid: 'f', v: 'theirs' })];
  let theirs = false; const code = (text) => makePage(NEW_CODE(text).page, () => L.map((e, i) => ({ id: 'e' + i, writer: 'w', seq: i + 1, ts: 1, ...e, of: [], seen: [], sig: '', ok: true, addr: 'a', br: null, ...(theirs && i === 4 ? { op: 'cell?', own: 'suggested' } : {}) })));
  const read = (cx) => { cx.ev('refreshLog(); D = fold()'); return cx.state().tb[0].r[0].v.f; };
  const cx = code(page); assert.equal(read(cx), 'theirs'); theirs = true; assert.equal(read(cx), 'mine'); theirs = false; assert.equal(read(cx), 'theirs');
  const broken = code(page.replace("||(v.own||'')!==LOGKEPT.own[i]", '')); read(broken); theirs = true; assert.equal(read(broken), 'theirs', 'positive control: without the check the page keeps the old reading');
});

// THE COST. Measured by CPU time (process.cpuUsage), a generated log of cells edited and documents with blocks, one entry appended and then refreshLog and fold, as the page does after each action. The fake engine's view() builds the
// entries as the engine's does (about 0.3 to 0.5 microseconds each), so the figures include it. The bar is typed in (a declared gap, not a measure): on code that folds whole every time the ratio is about 1.
function bigLog(N) {
  const R = seeded(11), int = (k) => Math.floor(R() * k), world = [], T = 8, F = 5, DOCS = 40; let nrow = 0, nblk = 0, n = 0; const rows = [], blocks = [];
  const add = (op, body) => world.push({ id: 'e' + (++n), op, body, ok: false, sig: '' });
  add('ws+', { id: 'w1', name: 'W' });
  for (let t = 0; t < T; t++) { add('tb+', { id: 't' + t, ws: 'w1', name: 'T' + t }); for (let f = 0; f < F; f++) add('fld+', { tb: 't' + t, id: `f${t}_${f}`, n: 'N' + f, t: 'text' }); }
  for (let d = 0; d < DOCS; d++) add('doc+', { id: 'd' + d, ws: 'w1', title: 'Doc' + d, kind: 'doc' });
  const edit = () => { const [t, id] = rows[int(rows.length)]; add('cell=', { tb: 't' + t, rid: id, fid: `f${t}_${int(F)}`, v: 'v' + n }); };
  while (world.length < N) {
    const r = R();
    if (r < 0.22 || !rows.length) { const t = int(T), id = 'r' + (++nrow); rows.push([t, id]); add('row+', { tb: 't' + t, id, v: { [`f${t}_0`]: 'x' } }); }
    else if (r < 0.60) edit();
    else if (r < 0.75 || !blocks.length) { const d = int(DOCS), id = 'b' + (++nblk), after = blocks.length && R() < 0.5 ? blocks[int(blocks.length)] : null; blocks.push(id); add('blk+', { doc: 'd' + d, id, t: 'p', x: 'text', ...(after ? { after } : {}) }); }
    else if (r < 0.97) add('blk=', { doc: 'd' + int(DOCS), id: blocks[int(blocks.length)], x: 'edit' });
    else add('doc=', { id: 'd' + int(DOCS), title: 'T' + n });
  }
  return { world, edit };
}
const cpuMs = (fn) => { const c0 = process.cpuUsage(); fn(); const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; };
const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

test('5. at 8,000 and 32,000 entries an action costs several times less than folding whole (CPU time, per appended entry)', () => {
  for (const N of [8000, 32000]) {
    const { world, edit } = bigLog(N);
    const mk = (code) => makePage(code, () => world.map((e, i) => ({ id: e.id, writer: 'w', seq: i + 1, ts: 1, op: e.op, body: e.body, of: [], seen: [], sig: e.sig, ok: e.ok, addr: 'a', br: null })));
    const NEW = mk(NEW_CODE(page).page), OLD = mk(OLD_PAGE);
    NEW.ev('refreshLog(); D = fold()'); OLD.ev('refreshLog(); D = fold()');
    const fresh = [], incr = [], oldRefresh = [], newRefresh = [], oldFold = [], wholeFold = [];
    for (let i = 0; i < 8; i++) {
      edit();
      oldRefresh.push(cpuMs(() => OLD.ev('refreshLog()'))); oldFold.push(cpuMs(() => OLD.ev('D = fold()')));
      newRefresh.push(cpuMs(() => NEW.ev('refreshLog()'))); incr.push(cpuMs(() => NEW.ev('D = fold()')));
      wholeFold.push(cpuMs(() => { NEW.ev('FOLDED = null'); NEW.ev('D = fold()'); })); fresh.push(oldRefresh[i] + oldFold[i]);
    }
    assert.deepEqual(NEW.state(), OLD.state(), `at ${N} entries the state after the appended edits is the old fold's`);
    const s = NEW.stats(), perAction = median(newRefresh) + median(incr), before = median(fresh);
    console.log(`  ${N} entries, CPU ms per action (median of 8): fold whole (new code) ${median(wholeFold).toFixed(2)}, fold incremental ${median(incr).toFixed(3)} (${(median(wholeFold) / median(incr)).toFixed(0)} times less); refreshLog old ${median(oldRefresh).toFixed(2)}, new ${median(newRefresh).toFixed(2)}; refreshLog + fold: old page ${before.toFixed(2)}, new ${perAction.toFixed(2)} (${(before / perAction).toFixed(1)} times less)`);
    assert.ok(s.incremental >= 8, `the fast path was taken (${s.incremental} times)`);
    assert.ok(median(incr) * 5 < median(wholeFold), `fold: incremental ${median(incr).toFixed(3)} ms is not several times (5, typed in) under whole ${median(wholeFold).toFixed(2)} ms at ${N} entries`);
    assert.ok(perAction * 3 < before, `refreshLog + fold: ${perAction.toFixed(2)} ms is not 3 times (typed in) under the old page's ${before.toFixed(2)} ms at ${N} entries`);
  }
});
