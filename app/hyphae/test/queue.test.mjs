// queue.mjs on a clock of its own. What would show it wrong: parts done one after another while devices stand idle; a job lost, or longer than 30 s standing, when a device goes; a part that is done `once` done twice; more
// than two notes a job; a device spoken to that has no part in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeQueue } from '../queue.mjs';

/** what a device's own disk holds: it outlives the device's program (work-keep.mjs is the real one) */
function memoryDisk() {
  const books = new Map(), asked = new Map(), data = new Map(), copy = (x) => JSON.parse(JSON.stringify(x)); let full = false; const w = (f) => (...a) => { if (full) throw new Error('the disk is full'); f(...a); };
  return { books, asked_: asked, data_: data, fill: (on = true) => { full = on; }, book: w((role, b) => books.set(b.id, copy({ ...b, role }))), part: w((id, i, part) => { const b = books.get(id); if (b) b.parts[i] = copy({ input: b.parts[i].input, ...part }); }), drop: (id) => books.delete(id),
    asked: w((id, a) => asked.set(id, copy({ id, ...a }))), answer: w((id, parts) => { const a = asked.get(id); if (a) a.answer = copy(parts); }), release: (id) => asked.delete(id), data: w((h, b) => data.set(h, b)), undata: (h) => data.delete(h),
    all: () => ({ books: [...books.values()].map(copy), asked: [...asked.values()].map(copy), data: new Map(data) }) };
}
function world({ lose = 0, seed = 7, sig = null, past = undefined, disks = false } = {}) {
  let t = 0, n = seed; const rnd = () => { n = (n * 1103515245 + 12345) % 2147483648; return n / 2147483648; };
  const at = [], devices = new Map(), dead = new Set(), cut = new Set(), notes = [], sent = [], ran = [];
  const later = (ms, f) => at.push([t + ms, f]), wait = (ms, signal) => new Promise((ok, no) => { later(ms, ok); signal?.addEventListener('abort', () => no(new Error('called off'))); });
  const kept = new Map(), how = new Map(), life = new Map();
  const add = (name, { rooms = 1, slow = 1, fails = false, hangs = false, cannot = false } = {}) => {
    how.set(name, { rooms, slow, fails, hangs, cannot }); if (disks && !kept.has(name)) kept.set(name, memoryDisk()); const born = (life.get(name) || 0) + 1; life.set(name, born); const alive = () => life.get(name) === born && !dead.has(name);
    const kind = { name: 'work', v: 1, ...(sig ? { sig } : {}), async run(x, { saved, save, signal, data, give }) {
      if (x.file) { const b = await data(x.file); return { n: x.n, by: name, sum: b.reduce((a, c) => (a * 31 + c) % 65521, 7) }; }
      ran.push([name, x.n, saved?.at || 0, t]); if (fails === true || fails-- > 0) throw new Error('broken here'); if (hangs) return new Promise(() => {});
      for (let i = saved?.at || 0; i < x.steps; i++) { await wait(1000 * slow, signal); if (!alive()) return new Promise(() => {}); if (!x.nosave) save({ at: i + 1 }); } ran.push([name, x.n, 'end', t]); if (x.make) give('made', file(x.make, x.n + 2)); return { n: x.n, by: name }; } };
    const q = makeQueue({ me: name, past: past && name === 'a' ? past : new Map(), now: () => t, disk: kept.get(name) || null, kinds: cannot ? [] : [kind], room: () => rooms, note: (x) => notes.push(x), peers: () => [...devices.keys()],
      send: (to, m) => { if (!alive()) return; sent.push([name, to, m.t]); if (rnd() < lose) return; const copy = JSON.parse(JSON.stringify(m)); later(40, () => { if (!dead.has(to) && !dead.has(name) && !cut.has(`${name}>${to}`)) devices.get(to)?.hear(name, copy); }); } });
    devices.set(name, q); return q;
  };
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  async function run(ms) { const end = t + ms; while (t < end) { t += 20; const due = at.filter(([x]) => x <= t); for (const x of due) at.splice(at.indexOf(x), 1); for (const [, f] of due) { f(); await flush(); } if (t % 3000 === 0) for (const [d, q] of devices) if (!dead.has(d)) { q.tick(); await flush(); } } }
  /** its program ends, as when the power goes, and later is started again with what its disk holds */
  const crash = (name) => { dead.add(name); life.set(name, life.get(name) + 0.5); }, back = (name) => { dead.delete(name); life.set(name, Math.floor(life.get(name))); return add(name, how.get(name)); };
  const cutOff = (a, on = true) => { for (const b of devices.keys()) if (b !== a) for (const k of [`${a}>${b}`, `${b}>${a}`]) on ? cut.add(k) : cut.delete(k); };
  return { add, run, dead, crash, back, kept, cutOff, notes, sent, ran, now: () => t, devices };
}
const parts = (n, steps = 5) => Array.from({ length: n }, (_, i) => ({ n: i, steps })), settled = (p) => { const s = { v: null, at: null }; p.then((v) => { s.v = v; }, (e) => { s.e = e; }); return s; };
const right = (v, n) => { assert.ok(v, 'it is not finished'); assert.deepEqual(v.map((x) => [x.state, x.out?.n]), Array.from({ length: n }, (_, i) => ['done', i])); };

test('every device with room works at the same time: 24 parts of 5 s on six devices take far less than one after another', async () => {
  const w = world(), a = w.add('a'); for (const d of 'bcdef') w.add(d); const s = settled(a.put('work@1', parts(24))); await w.run(30_000); right(s.v, 24);
  assert.equal(new Set(w.ran.map((r) => r[0])).size, 6, 'all six did some'); assert.equal(w.notes.length, 2, 'two notes for the whole job');
});
test('a device with more room does more; one with none does nothing', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); w.add('big', { rooms: 4 }); w.add('small'); const s = settled(a.put('work@1', parts(20))); await w.run(40_000); right(s.v, 20);
  const did = (d) => w.ran.filter((r) => r[0] === d && r[2] === 'end').length; assert.equal(did('a'), 0); assert.ok(did('big') >= 3 * did('small'), `${did('big')} and ${did('small')}`);
});
test('THE POINT: pull the plug on a worker half way, and another goes on from where it was, within 30 s', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); w.add('b'); const s = settled(a.put('work@1', parts(1, 20))); await w.run(10_000); w.add('c'); w.dead.add('b'); const cut = w.now(); await w.run(60_000); right(s.v, 1);
  const go = w.ran.find((r) => r[0] === 'c'); assert.ok(go[3] - cut < 30_000, `${go[3] - cut} ms`); assert.ok(go[2] >= 5, `it went on from ${go[2]}`); assert.equal(w.notes.length, 2);
});
test('THE POINT: pull the plug on the device that keeps the job, and the job goes on; the one that asked gets the answer when it is back', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); for (const d of 'bcd') w.add(d); const s = settled(a.put('work@1', parts(12))); await w.run(7000); w.cutOff('a'); await w.run(60_000);
  assert.equal(s.v, null); const kept = [...w.devices].filter(([d]) => d !== 'a').flatMap(([, q]) => q.state().keeping); assert.ok(kept.some((k) => k.done === 12), JSON.stringify(kept)); w.cutOff('a', false); await w.run(20_000); right(s.v, 12); assert.equal(w.notes.length, 2);
  await w.run(20_000); for (const q of w.devices.values()) assert.deepEqual(q.state(), { keeping: [], under: [], doing: [], data: 0 }, 'nothing is left behind');
});
test('keeper and understudy one after the other: the book goes on to a third', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); for (const d of 'bcdef') w.add(d); const s = settled(a.put('work@1', parts(20, 8))); await w.run(4000); w.cutOff('a'); await w.run(16_000);
  const k = [...w.devices].find(([d, q]) => d !== 'a' && q.state().keeping.length)[0]; w.dead.add(k); await w.run(90_000); w.cutOff('a', false); await w.run(20_000); right(s.v, 20);
});
test('three messages in ten lost: slower, never wrong', async () => {
  for (const seed of [1, 2, 3, 4, 5]) { const w = world({ lose: 0.3, seed }), a = w.add('a'); for (const d of 'bcd') w.add(d); const s = settled(a.put('work@1', parts(12))); await w.run(180_000); right(s.v, 12); assert.equal(w.notes.length, 2); }
});
test('a slow device holds nothing up: what it is late with is done elsewhere too, and it is told to stop', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); w.add('b'); w.add('c'); w.add('slow', { slow: 60 }); const s = settled(a.put('work@1', parts(9))); await w.run(45_000); right(s.v, 9); await w.run(6000); assert.deepEqual(w.devices.get('slow').state().doing, []);
});
test('what fails on one device is tried on another; what fails everywhere is said', async () => {
  let w = world(), a = w.add('a', { rooms: 0 }); w.add('bad', { fails: true }); w.add('b'); let s = settled(a.put('work@1', parts(4))); await w.run(60_000); right(s.v, 4);
  w = world(); a = w.add('a', { rooms: 0 }); for (const d of ['x', 'y', 'z']) w.add(d, { fails: true }); s = settled(a.put('work@1', parts(1))); await w.run(60_000); assert.equal(s.v[0].state, 'failed'); assert.match(s.v[0].error, /broken here/);
});
test('ONCE: never begun twice, whatever goes: worker, keeper, or messages; what is not known is said', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) for (const gone of ['a', 'b', 'c', 'cut a', 'cut b']) {
    const w = world({ lose: 0.15, seed }), a = w.add('a'); for (const d of 'bcd') w.add(d); const s = settled(a.put('work@1', parts(10, 3), { once: true })); await w.run(5000);
    if (gone.startsWith('cut ')) w.cutOff(gone.slice(4)); else w.dead.add(gone); await w.run(60_000); w.cutOff(gone.slice(4), false); await w.run(60_000);
    const begun = w.ran.filter((r) => r[2] !== 'end').map((r) => r[1]); assert.equal(new Set(begun).size, begun.length, `${gone}, ${seed}: ${begun}`); if (s.v) assert.ok(s.v.every((p) => ['done', 'not-known', 'failed'].includes(p.state)));
  }
});
test('ONCE, with devices going and coming back one after another: still never begun twice, and the job ends', async () => {
  let ended = 0; for (let seed = 1; seed <= 60; seed++) {
    const w = world({ lose: 0.1, seed }), names = 'abcdef'.split(''), a = w.add('a'); for (const d of names.slice(1)) w.add(d); const s = settled(a.put('work@1', parts(16, 3), { once: true })); let n = seed; const pick = () => { n = (n * 7919 + 13) % 104729; return names[n % 6]; };
    for (let k = 0; k < 6; k++) { await w.run(2000 + (n % 7) * 1500); const d = pick(); w.cutOff(d); await w.run(3000 + (n % 5) * 5000); w.cutOff(d, false); }
    await w.run(90_000); const begun = w.ran.filter((r) => r[2] !== 'end').map((r) => r[1]); assert.equal(new Set(begun).size, begun.length, `${seed}: ${begun}`); if (s.v) ended++; await w.run(30_000); for (const q of w.devices.values()) assert.deepEqual(q.state(), { keeping: [], under: [], doing: [], data: 0 }, `${seed}: nothing is left behind`);
  }
  assert.equal(ended, 60);
});
test('work moves to where it is done sooner: learned by the clock the first time, sent straight there the next', async () => {
  const past = new Map(), times = []; for (let k = 0; k < 3; k++) { const w = world({ sig: (x) => String(x.steps), past }), a = w.add('a', { slow: 8 }); w.add('fast'); await w.run(4000); const from = w.now(); let end = 0; const s = settled(a.put('work@1', [{ n: 0, steps: 10, nosave: true }]).then((v) => { end = w.now(); return v; })); await w.run(100_000); right(s.v, 1); assert.equal(s.v[0].out.by, 'fast'); times.push(end - from); if (k) assert.ok(!w.ran.some((r) => r[0] === 'a'), 'the slow one is not begun on'); }
  assert.ok(times[0] < 40_000, `${times}`); assert.ok(times[1] < 20_000, `${times}`);   // 80 s on the slow one alone
});
test('a slow device is left out when the others will be done before it, and used when it helps', async () => {
  const go = async (n) => { const past = new Map([['work@1|5|a', 5000], ['work@1|5|slow', 40_000]]), w = world({ sig: (x) => String(x.steps), past }), a = w.add('a'); w.add('slow', { slow: 8 }); await w.run(4000); const from = w.now(); let end = 0; const s = settled(a.put('work@1', parts(n)).then((v) => { end = w.now(); return v; })); await w.run(200_000); right(s.v, n); return { used: w.ran.some((r) => r[0] === 'slow'), ms: end - from }; };
  const few = await go(4), many = await go(24); assert.equal(few.used, false); assert.ok(few.ms < 24_000); assert.equal(many.used, true); assert.ok(many.ms < 24 * 5000, `${many.ms}`);
});
test('a wrong time is found out: one thought to be fast, and switched off or slow now, does not hold a part up', async () => {
  const past = new Map([['work@1|5|a', 60_000], ['work@1|5|b', 1000]]), w = world({ sig: (x) => String(x.steps), past }), a = w.add('a'); w.add('b'); await w.run(4000); w.cutOff('b'); const s = settled(a.put('work@1', parts(1))); await w.run(20_000); right(s.v, 1); assert.equal(s.v[0].out.by, 'a');
});
const file = (n, k = 3) => Uint8Array.from({ length: n }, (_, i) => (i * k + (i >> 9)) % 251), sum = (b) => b.reduce((a, c) => (a * 31 + c) % 65521, 7);
test('files go with the job: to those who work on it and the understudy, whole, and are let go afterwards', async () => {
  for (const seed of [7, 104, 204, 208]) {
  const w = world({ lose: 0.1, seed }), a = w.add('a', { rooms: 0 }); for (const d of 'bcd') w.add(d); for (let i = 0; i < 60; i++) w.add(`idle${i}`, { rooms: 0 }); const big = file(900_001), s = settled(a.put('work@1', [0, 1, 2, 3].map((n) => ({ n, file: 'big' })), { data: { big } })); for (let k = 0; k < 20 && !s.v; k++) await w.run(30_000);   // how long depends on what is lost: of 250 runs the slowest took 75 s, of 120 with a quarter lost 144 s, and none stood still
  await w.run(60_000); right(s.v, 4); assert.ok(s.v.every((p) => p.out.sum === sum(big)));
  const got = new Set(w.sent.filter((x) => x[2] === 'piece').map((x) => x[1])); const named = new Set(w.sent.filter((x) => x[2] === 'copy' || x[2] === 'part').map((x) => x[1])); assert.deepEqual([...got].filter((d) => !named.has(d)), [], 'only who works on it or was named understudy'); await w.run(60_000); assert.equal(w.devices.get('a').state().data, 0); assert.ok([...w.devices.values()].every((q) => q.state().data === 0));
  }
});
test('THE POINT: the one that had the files is gone; they are not', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); w.add('b'); const big = file(600_000, 7), s = settled(a.put('work@1', [{ n: 0, steps: 14 }, { n: 1, file: 'big' }, { n: 2, file: 'big' }], { data: { big } })); await w.run(9000); w.cutOff('a'); await w.run(1000); w.add('c'); w.add('d'); w.cutOff('a'); await w.run(70_000);
  const kept = [...w.devices].filter(([d]) => d !== 'a').flatMap(([, q]) => q.state().keeping); assert.ok(kept.some((k) => k.done === 3), JSON.stringify(kept)); w.cutOff('a', false); await w.run(20_000); right(s.v, 3); assert.equal(s.v[2].out.sum, sum(big));
});
test('no flood: with 300 devices idle, a job of 10 parts speaks to few of them, and says little', async () => {
  const w = world(), a = w.add('a'); for (let i = 0; i < 300; i++) w.add(`d${i}`); const s = settled(a.put('work@1', parts(10))); await w.run(20_000); right(s.v, 10);
  assert.ok(new Set(w.sent.map((x) => x[1])).size < 40, `${new Set(w.sent.map((x) => x[1])).size} devices`); assert.ok(w.sent.length < 400, `${w.sent.length} messages`); const n = w.sent.length; await w.run(60_000); assert.equal(w.sent.length, n, 'and nothing once it is over');
});

const ID = 'ab'.repeat(12), HELD = { id: ID, hold: true };
const empty = (w) => { for (const [d, k] of w.kept) assert.deepEqual([k.books.size, k.asked_.size, k.data_.size], [0, 0, 0], `${d}: nothing is left on its disk`); for (const q of w.devices.values()) assert.deepEqual(q.state(), { keeping: [], under: [], doing: [], data: 0 }); };
test('NO JOB IS LOST: every device switched off at the same moment, and started again: it goes on from where it was, and the answer is there for who asked', async () => {
  const w = world({ disks: true }), names = ['a', 'b', 'c']; for (const d of names) w.add(d); const big = file(300_000), list = [{ n: 0, steps: 5 }, { n: 1, steps: 40 }, { n: 2, steps: 5 }, { n: 3, file: 'big' }, { n: 4, steps: 5 }, { n: 5, file: 'big' }, { n: 6, steps: 5 }];
  w.devices.get('a').put('work@1', list, { ...HELD, data: { big } }).catch(() => {}); await w.run(16_000); for (const d of names) w.crash(d); await w.run(120_000); for (const d of names) w.back(d);
  const s = settled(w.devices.get('a').answer(ID)); await w.run(90_000); assert.ok(s.v, 'it is over'); right(s.v.parts, 7); const again = w.ran.filter((r) => r[1] === 1 && r[2] !== 'end').at(-1); assert.ok(again[2] > 5, `it went on from ${again[2]}`); assert.equal(s.v.parts[5].out.sum, sum(big));
  w.crash('a'); w.back('a'); assert.equal((await w.devices.get('a').answer(ID)).parts.length, 7, 'the answer outlives a restart too'); w.devices.get('a').release(ID); await w.run(30_000); empty(w);
});
test('NO JOB IS LOST: one device alone, switched off in the middle, again and again', async () => {
  const w = world({ disks: true }); w.add('a').put('work@1', parts(6), HELD).catch(() => {}); for (let k = 0; k < 8; k++) { await w.run(4000 + k * 900); w.crash('a'); await w.run(1000); w.back('a'); }
  const s = settled(w.devices.get('a').answer(ID)); await w.run(60_000); right(s.v?.parts, 6); w.devices.get('a').release(ID); await w.run(10_000); empty(w);
});
test('NO JOB IS LOST: the asker is started again while others end the job; they hold the answer until it has it', async () => {
  const w = world({ disks: true }), a = w.add('a', { rooms: 0 }); w.add('b'); w.add('c'); await w.run(4000); a.put('work@1', parts(8), HELD).catch(() => {}); await w.run(5000); w.crash('a'); await w.run(80_000); w.back('a'); const s = settled(w.devices.get('a').answer(ID)); await w.run(30_000); right(s.v?.parts, 8); w.devices.get('a').release(ID); await w.run(20_000); empty(w);
});
test('NO JOB IS LOST: those who took it over are gone for good, disks and all; who asked does it over', async () => {
  const w = world(), a = w.add('a'); w.add('b'); w.add('c'); await w.run(4000); const s = settled(a.put('work@1', parts(12, 8))); await w.run(4000); w.cutOff('a'); await w.run(14_000); w.cutOff('a', false); await w.run(4000);
  const k = [...w.devices].filter(([d, q]) => d !== 'a' && q.state().keeping.length); assert.ok(k.length, 'another keeps it now'); w.dead.add('b'); w.dead.add('c'); await w.run(200_000); right(s.v, 12);
});
test('a job that cannot be written down is refused at once, not taken and lost; a disk that fails later on does not stop it', async () => {
  const w = world({ disks: true }), a = w.add('a'); w.kept.get('a').fill(); assert.throws(() => a.put('work@1', parts(2), HELD), /full/); assert.deepEqual(a.jobs(), []); w.kept.get('a').fill(false); const s = settled(a.put('work@1', parts(2), HELD)); w.kept.get('a').fill(); await w.run(30_000); right(s.v, 2);
});
test('asked twice under one number is asked once', async () => { const w = world({ disks: true }), a = w.add('a'); const [x, y] = [settled(a.put('work@1', parts(3), HELD)), settled(a.put('work@1', parts(3), HELD))]; await w.run(30_000); right(x.v, 3); right(y.v, 3); assert.equal(w.ran.filter((r) => r[2] === 'end').length, 3); });
test('NO JOB IS HELD UP by one that says it is at work and never ends, timed before or not', async () => {
  for (const past of [undefined, new Map([['work@1|5|bad', 5000], ['work@1|5|b', 5000]])]) for (const n of [1, 4]) { const w = world({ sig: past && ((x) => String(x.steps)), past }), a = w.add('a', { rooms: 0 }); w.add('bad', { hangs: true }); await w.run(4000); const s = settled(a.put('work@1', parts(n))); await w.run(4000); w.add('b'); await w.run(120_000); right(s.v, n); }
  const w = world(), a = w.add('a', { rooms: 0 }); for (const d of ['x', 'y', 'z']) w.add(d, { hangs: true }); await w.run(4000); const s = settled(a.put('work@1', parts(1))); await w.run(1000); await w.run(200_000); w.add('b'); await w.run(400_000); right(s.v, 1);
});
test('NO JOB IS HELD UP: what failed on the only one that can do it is tried there again, though others stand about; and what always fails is said', async () => {
  for (const [fails, state] of [[1, 'done'], [true, 'failed']]) { const w = world(), a = w.add('a', { cannot: true }); w.add('b', { fails }); w.add('phone', { cannot: true }); const s = settled(a.put('work@1', parts(1))); await w.run(150_000); assert.equal(s.v?.[0].state, state); }
});
test('ONCE and switched off: whatever is started again when, never begun twice, and the job ends', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const w = world({ lose: 0.1, seed, disks: true }), names = ['a', 'b', 'c', 'd']; for (const d of names) w.add(d); w.devices.get('a').put('work@1', parts(10, 3), { ...HELD, once: true }).catch(() => {}); let n = seed; const next = (k) => (n = (n * 7919 + 13) % 104729) % k;
    for (let k = 0; k < 5; k++) { await w.run(1000 + next(7) * 1100); const gone = names.filter(() => next(3) === 0); for (const d of gone) w.crash(d); await w.run(500 + next(6) * 5000); for (const d of gone) w.back(d); }
    const s = settled(w.devices.get('a').answer(ID)); await w.run(150_000); assert.ok(s.v, `${seed}: it ends`); const begun = w.ran.filter((r) => r[2] !== 'end').map((r) => r[1]); assert.equal(new Set(begun).size, begun.length, `${seed}: ${begun}`); for (const p of s.v.parts) assert.ok(['done', 'not-known', 'failed'].includes(p.state)); w.devices.get('a').release(ID); await w.run(40_000); empty(w);
  }
});
test('switched off here and there, a tenth of what is said lost: every part is done, and nothing is left behind', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const w = world({ lose: 0.1, seed, disks: true }), names = ['a', 'b', 'c', 'd']; for (const d of names) w.add(d); w.devices.get('a').put('work@1', parts(10), HELD).catch(() => {}); let n = seed; const next = (k) => (n = (n * 7919 + 13) % 104729) % k;
    for (let k = 0; k < 5; k++) { await w.run(1000 + next(7) * 1100); const gone = names.filter(() => next(3) === 0); for (const d of gone) w.crash(d); await w.run(500 + next(6) * 5000); for (const d of gone) w.back(d); }
    const s = settled(w.devices.get('a').answer(ID)); await w.run(150_000); right(s.v?.parts, 10); w.devices.get('a').release(ID); await w.run(40_000); empty(w);
  }
});

const makes = (n, size, steps = 5) => parts(n, steps).map((p) => ({ ...p, make: size })), brought = (v, n, size) => { right(v, n); v.forEach((x, i) => { assert.equal(x.files?.length, 1, `part ${i} brings its file`); assert.deepEqual(x.files[0].bytes, file(size, i + 2)); }); };
test('what parts make comes back whole to who asked, and nothing of it stays', async () => {
  const w = world({ disks: true }), a = w.add('a', { rooms: 0 }); for (const d of 'bcd') w.add(d); const s = settled(a.put('work@1', makes(6, 300_000))); await w.run(60_000); brought(s.v, 6, 300_000); await w.run(20_000); empty(w);
});
test('NO FILE IS LOST: whoever made it goes at the moment it is done', async () => {
  for (let ms = 5000; ms <= 5400; ms += 40) { const w = world(), a = w.add('a', { rooms: 0 }); w.add('b'); w.add('c'); const s = settled(a.put('work@1', makes(1, 900_000))); await w.run(ms); w.dead.add(w.ran[0][0]); await w.run(120_000); brought(s.v, 1, 900_000); }
});
test('NO FILE IS LOST: who asked is cut off, and the one that keeps the job goes when all is done', async () => {
  const w = world(), a = w.add('a', { rooms: 0 }); for (const d of 'bcde') w.add(d); const s = settled(a.put('work@1', makes(8, 300_000))); await w.run(7000); w.cutOff('a'); await w.run(60_000);
  const k = [...w.devices].find(([d, q]) => d !== 'a' && q.state().keeping.length)[0]; w.dead.add(k); await w.run(90_000); w.cutOff('a', false); await w.run(40_000); brought(s.v, 8, 300_000);
});
test('NO FILE IS LOST: switched off here and there, a tenth of what is said lost; kept for who asked until released', async () => {
  const w = world({ lose: 0.1, disks: true }); w.add('a'); for (const d of 'bcd') w.add(d); settled(w.devices.get('a').put('work@1', makes(8, 300_000), HELD));
  for (const d of ['b', 'a', 'c', 'a', 'd']) { await w.run(4000 + Math.floor(Math.random() * 4000)); w.crash(d); await w.run(3000); w.back(d); }
  await w.run(200_000); w.crash('a'); w.back('a'); const s = settled(w.devices.get('a').answer(ID).then((x) => x.parts)); await w.run(4000); brought(s.v, 8, 300_000); w.devices.get('a').release(ID); await w.run(60_000); empty(w);
});
test('ONCE, and the files it made are gone with those that held them: never done again, and said', async () => {
  for (let ms = 5000; ms < 6500; ms += 60) { const w = world(), a = w.add('a', { rooms: 0 }); w.add('b'); w.add('c'); const s = settled(a.put('work@1', makes(1, 900_000), { once: true })); await w.run(ms); w.dead.add(w.ran[0][0]); await w.run(120_000); assert.ok(s.v, 'it ends'); assert.equal(w.ran.filter((r) => r[2] === 0).length, 1); if (s.v[0].state === 'done') brought(s.v, 1, 900_000); else assert.equal(s.v[0].state, 'not-known'); }
});
test('more than one job may make is said to have failed, not tried for ever; the rest is there', async () => {
  const w = world(), a = w.add('a'); w.add('b'); const s = settled(a.put('work@1', makes(4, 25 << 20, 1))); await w.run(300_000); assert.ok(s.v); assert.equal(s.v.filter((x) => x.state === 'done').length, 2); assert.match(s.v.find((x) => x.state === 'failed').error, /too large/);
});
test('the screen is told how far a job is, and never what it was asked', async () => {
  const w = world({ disks: true }), a = w.add('a'); w.add('b'); settled(a.put('work@1', parts(6))); await w.run(12_000); const [x] = a.shows(); assert.deepEqual([x.mine, x.what, x.parts, x.done, x.here, x.away], [true, 'work', 6, 2, 1, 1]); assert.equal(w.devices.get('b').shows().length, 1); await w.run(60_000); assert.deepEqual(a.shows(), []);
});
