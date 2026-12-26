// The bin, the readable actions, and undo. Undo is only ever a new entry: a retraction of what is being undone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deadSet, bin, restore, actions, undo, forever, isItem } from '../history.mjs';

let n = 0, t = 1_000_000;
/** a log entry as the page sees one */
const E = (op, body, extra = {}) => ({ id: `e${++n}`, op, body, ts: (t += (extra.gap ?? 5000)), writer: extra.by || 'me', of: [], ...extra.rest });
const retract = (of, why) => E('retract', why ? { of, why } : { of });
const names = (list) => list.map((x) => x.name);

test('a deletion is a retraction: the item leaves the log and shows in the bin, newest first', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), b = E('file+', { hash: 'h1', name: 'contract.pdf', size: 9 }), keep = E('doc+', { id: 'd2', title: 'Keep', kind: 'doc' });
  const L = [a, b, keep, retract(a.id), retract(b.id)];
  assert.deepEqual(names(bin(L)), ['contract.pdf', 'Pet'], 'the later deletion first');
  assert.equal(bin(L)[0].kind, 'file');
  assert.equal(bin(L)[1].kind, 'note');
  assert.equal(bin(L).find((x) => x.name === 'Keep'), undefined);
});

test('restoring appends a retraction of the deletion, and the item leaves the bin', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), del = retract(a.id), L = [a, del];
  const r = restore(bin(L)[0]);
  assert.deepEqual(r, { op: 'retract', body: { of: del.id, why: 'restore' } });
  const after = [...L, E(r.op, r.body)];
  assert.deepEqual(bin(after), []);
  assert.equal(deadSet(after).has(a.id), false, 'the item counts again');
  assert.equal(deadSet(after).has(del.id), true);
});

test('deleting again after a restore puts it back in the bin (a restore is only an action, and can be undone)', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), del = retract(a.id), res = retract(del.id, 'restore');
  const again = [a, del, res, retract(res.id)];
  assert.deepEqual(names(bin(again)), ['Pet']);
});

test('an item deleted for good has a tombstone: it is not in the bin and cannot be restored', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), del = retract(a.id), L = [a, del, E('tomb+', { of: a.id, kind: 'note' })];
  assert.deepEqual(bin(L), []);
  assert.equal(deadSet([...L, retract(del.id)]).has(a.id), true, 'retracting the deletion cannot bring a tombstoned item back');
});

test('an older version that was replaced is not a deletion', () => {
  const old = E('file+', { hash: 'h1', name: 'a.pdf' }), now = E('file+', { hash: 'h2', name: 'a.pdf' });
  assert.deepEqual(names(bin([old, now, retract(old.id)], { isSuperseded: (id) => id === old.id })), []);
});

test('only what a person makes goes in the bin; the paragraphs and cells under an item do not', () => {
  const blk = E('blk+', { doc: 'd1', id: 'b1', x: 'hello' });
  assert.equal(isItem(blk), false);
  assert.deepEqual(bin([blk, retract(blk.id)]), []);
});

test('actions are in words, newest first, and say who', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), r = E('tb=', { id: 't1', name: 'People' }, { by: 'alice' });
  const list = actions([a, r]);
  assert.deepEqual(list.map((x) => `${x.verb} ${x.what}`), ['Renamed table “People”', 'Created note “Pet”']);
  assert.equal(list[0].by, 'alice');
});

test('a deletion, its undo and the undo of that are each an action, in words', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), del = retract(a.id), res = retract(del.id, 'undo'), again = retract(res.id, 'undo');
  assert.deepEqual(actions([a, del, res, again]).map((x) => `${x.verb} ${x.what}`), ['Undid a deletion', 'Undid note “Pet”', 'Deleted note “Pet”', 'Created note “Pet”']);
});

test('undoing an action appends a retraction of it; the action then reads as undone, and the undo can itself be undone', () => {
  const a = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), L = [a];
  const plan = undo(actions(L)[0], L);
  assert.deepEqual(plan, [{ op: 'retract', body: { of: a.id, why: 'undo' } }]);
  const after = [...L, E(plan[0].op, plan[0].body)];
  const list = actions(after), created = list.find((x) => x.what.includes('Pet') && x.verb === 'Created'), undid = list[0];
  assert.equal(created.state, 'undone');
  assert.equal(created.undoable, false, 'already undone: there is nothing left to undo');
  assert.equal(undid.undoable, true, 'but the undo itself can be undone');
  const redo = undo(undid, after);
  assert.deepEqual(redo, [{ op: 'retract', body: { of: undid.id, why: 'undo' } }]);
  assert.equal(deadSet([...after, E(redo[0].op, redo[0].body)]).has(a.id), false, 'undoing the undo brings the first action back: it counts again');
});

test('undoing an edit brings back the earlier value (the later entry stops counting)', () => {
  const first = E('tb=', { id: 't1', name: 'People' }), second = E('tb=', { id: 't1', name: 'Staff' });
  const plan = undo(actions([first, second])[0], [first, second]);
  assert.deepEqual(plan, [{ op: 'retract', body: { of: second.id, why: 'undo' } }]);
  assert.equal(deadSet([first, second, E(plan[0].op, plan[0].body)]).has(first.id), false);
});

test('typing is many entries but one action, and undo takes back all of them', () => {
  const doc = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' });
  const typing = [E('blk+', { doc: 'd1', id: 'b1', x: 'H' }, { gap: 1000 }), E('blk=', { doc: 'd1', id: 'b1', x: 'Ha' }, { gap: 1000 }), E('blk=', { doc: 'd1', id: 'b1', x: 'Har' }, { gap: 1000 })];
  const L = [doc, ...typing], list = actions(L);
  assert.equal(list.length, 2);
  assert.equal(list[0].entries.length, 3);
  assert.deepEqual(undo(list[0], L).map((p) => p.body.of), typing.map((e) => e.id));
});

test('typing after a pause, or by someone else, is a new action', () => {
  const a = E('blk+', { doc: 'd1', id: 'b1', x: 'a' }), later = E('blk=', { doc: 'd1', id: 'b1', x: 'ab' }, { gap: 5 * 60 * 1000 }), other = E('blk=', { doc: 'd1', id: 'b1', x: 'abc' }, { gap: 1000, by: 'bob' });
  assert.equal(actions([a, later, other]).length, 3);
});

test('machinery is not an action', () => {
  const L = [E('read', { hash: 'h' }), E('mail+', { id: 'm' }), E('pim-acct=', { id: 'a' }), E('voice-t=', { doc: 'd1', hash: 'h' }), E('doc+', { id: 'd1', title: 'x', kind: 'note' })];
  assert.equal(actions(L).length, 1);
});

test('a tombstone is an action that cannot be undone, and what it deleted reads as gone for good', () => {
  const a = E('file+', { hash: 'h', name: 'a.pdf' }), del = retract(a.id), tomb = E('tomb+', { of: a.id, kind: 'file' });
  const list = actions([a, del, tomb]);
  assert.equal(list[0].verb, 'Deleted forever');
  assert.equal(list[0].undoable, false);
  assert.equal(list.find((x) => x.verb === 'Created').state, 'forever');
  assert.deepEqual(undo(list[0], [a, del, tomb]).map((p) => p.body.of), [tomb.id], 'asking anyway can only retract the tombstone entry, which changes nothing');
  assert.equal(deadSet([a, del, tomb, retract(tomb.id)]).has(a.id), true);
});

test('delete forever: a file is destroyed, a note keeps its words in the log and says so, a voice note takes its recording with it', () => {
  const file = E('file+', { hash: 'h', name: 'a.pdf', size: 3 }), note = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), voice = E('voice+', { doc: 'd1', hash: 'v', secs: 2 });
  const L = [file, note, voice, retract(file.id), retract(note.id)], items = bin(L);
  const f = forever(items.find((x) => x.kind === 'file'), L), nt = forever(items.find((x) => x.kind === 'note'), L);
  assert.deepEqual(f, { tombstones: [{ op: 'tomb+', body: { of: file.id, kind: 'file' } }], holdsBytes: true, textRemains: false });
  assert.deepEqual(nt.tombstones.map((x) => [x.body.of, x.body.kind]), [[note.id, 'note'], [voice.id, 'voice note']]);
  assert.equal(nt.holdsBytes, true);
  assert.equal(nt.textRemains, true);
});

test('a tombstone carries what was deleted, not what it held', () => {
  const file = E('file+', { hash: 'secret-hash', name: 'private-name.pdf', size: 3 }), L = [file, retract(file.id)];
  const body = JSON.stringify(forever(bin(L)[0], L).tombstones);
  assert.equal(body.includes('secret-hash'), false);
  assert.equal(body.includes('private-name'), false);
});

test('what the app retracts on its own account is not a deletion: not in the bin, not an action', () => {
  const ev = E('cal+', { id: 'e1', title: 'Holiday party' }), gone = retract(ev.id, 'feed'), cal = E('calsrc+', { id: 'c1', name: 'Holidays' }), cev = E('cal+', { id: 'e2', title: 'x', src: 'c1' });
  assert.deepEqual(bin([ev, gone]), []);
  assert.equal(deadSet([ev, gone]).has(ev.id), true, 'the event is still gone from the calendar');
  const L = [cal, cev, retract(cev.id, 'cascade'), retract(cal.id)];
  assert.deepEqual(names(bin(L)), ['Holidays'], 'removing a calendar puts the calendar in the bin, not its events');
  assert.equal(actions([ev, gone]).some((a) => a.verb === 'Deleted'), false);
});

test('taking a paragraph out is an edit of the note, grouped with the typing, not a deletion', () => {
  const doc = E('doc+', { id: 'd1', title: 'Pet', kind: 'note' }), p1 = E('blk+', { doc: 'd1', id: 'b1', x: 'a' }, { gap: 1000 }), p2 = E('blk+', { doc: 'd1', id: 'b2', x: 'b' }, { gap: 1000 });
  const L = [doc, p1, p2, retract(p2.id)], list = actions(L);
  assert.equal(list.length, 2);
  assert.equal(`${list[0].verb} ${list[0].what}`, 'Edited a note');
  assert.equal(list[0].entries.length, 3);
  assert.deepEqual(bin(L), [], 'a paragraph is not a bin item');
});

test('one item\'s change log holds only what concerns it, and the undoing of it', () => {
  const L = [
    { id: 'a', op: 'doc+', body: { id: 'd1', title: 'One', kind: 'doc' }, ts: 1, writer: 'w' },
    { id: 'b', op: 'doc+', body: { id: 'd2', title: 'Two', kind: 'doc' }, ts: 2, writer: 'w' },
    { id: 'c', op: 'doc=', body: { id: 'd1', title: 'One again' }, ts: 3, writer: 'w' },
    { id: 'd', op: 'retract', body: { of: 'c' }, ts: 4, writer: 'w' },
  ];
  const got = actions(L, { only: (e) => e.body.id === 'd1' });
  assert.ok(got.length >= 2);
  assert.ok(got.every((a) => a.entries.every((id) => id !== 'b')), 'the other document is not in it');
  assert.ok(got.some((a) => a.entries.includes('d')), 'the undo of its rename is');
});

test('versions: one save is one version, each pause another; other notes and writers are kept apart; a retraction of its entries counts', async () => {
  const { versions, SAVE_GAP_MS } = await import('../history.mjs');
  const at = (ts, op, body, by = 'me', id = `v${ts}`) => ({ id, op, body, ts, writer: by });
  const L = [
    at(1000, 'doc+', { id: 'n1', title: 'Shop', kind: 'note' }), at(1003, 'blk+', { doc: 'n1', id: 'b1', x: 'mil' }),   // the first pause: two entries, one save
    at(1004, 'blk+', { doc: 'n2', id: 'c1', x: 'another note' }),
    at(1700, 'blk=', { doc: 'n1', id: 'b1', x: 'milk' }),   // the next pause
    at(1710, 'blk=', { doc: 'n1', id: 'b1', x: 'milk!' }, 'them'),   // someone else at once: their own version
    at(9000, 'retract', { of: 'v1700' }),
  ];
  const v = versions(L, 'n1');
  assert.deepEqual(v.map((x) => x.entries), [['v1000', 'v1003'], ['v1700'], ['v1710'], ['v9000']]);
  assert.equal(v[0].seq, 2, 'a version is the fold up to its last entry');
  assert.ok(SAVE_GAP_MS < 600, 'under the typing pause, so two pauses are never one version');
});

test('levels: all of the last hour, the last of each hour for a day, the last of each day before; the same input gives the same list', async () => {
  const { levels, HOUR_MS, DAY_MS } = await import('../history.mjs');
  const now = 100 * DAY_MS, v = (ts) => ({ seq: ts, ts });
  const vs = [
    v(now - 5 * DAY_MS + 1000), v(now - 5 * DAY_MS + 2000),   // one day, two versions: the later stays
    v(now - 2 * DAY_MS),
    v(now - 3 * HOUR_MS - 100), v(now - 3 * HOUR_MS + 100),   // across an hour's end: two hours, one each
    v(now - 3 * HOUR_MS + 200),
    v(now - 50 * 60000), v(now - 10 * 60000), v(now - 1000),   // the last hour: every one
  ].sort((a, b) => a.ts - b.ts);
  const l = levels(vs, now);
  assert.deepEqual(l.hour.map((x) => x.ts), [now - 1000, now - 10 * 60000, now - 50 * 60000]);
  assert.deepEqual(l.day.map((x) => x.ts), [now - 3 * HOUR_MS + 200, now - 3 * HOUR_MS - 100]);
  assert.deepEqual(l.earlier.map((x) => x.ts), [now - 2 * DAY_MS, now - 5 * DAY_MS + 2000]);
  assert.deepEqual(levels(vs, now), l);
});

test('compare: paragraphs kept, taken out and put in, in order', async () => {
  const { compareBlocks } = await import('../history.mjs');
  const p = (...xs) => xs.map((x) => ({ x }));
  assert.deepEqual(compareBlocks(p('a', 'b', 'c'), p('a', 'B', 'c', 'd')), [{ was: 'a', now: 'a' }, { was: null, now: 'B' }, { was: 'b', now: null }, { was: 'c', now: 'c' }, { was: null, now: 'd' }]);
  assert.deepEqual(compareBlocks([], p('x')), [{ was: null, now: 'x' }]);
});

test('versions: a writer\'s wrong clock neither hides the newest save nor joins two saves; a restore is one version however slowly it is written', async () => {
  const { versions, levels, HOUR_MS, DAY_MS } = await import('../history.mjs');
  const at = (ts, op, body, by = 'me', id = `w${ts}${by}`) => ({ id, op, body, ts, writer: by });
  const now = 10 * DAY_MS;
  const L = [
    at(now - 50 * 60000, 'doc+', { id: 'n1', title: 'T' }), at(now - 40 * 60000, 'blk+', { doc: 'n1', id: 'b1', x: 'real 1' }),
    at(now - 3 * HOUR_MS, 'blk=', { doc: 'n1', id: 'b1', x: 'from a slow clock, saved just now' }, 'slow'),
  ];
  const v = versions(L, 'n1');
  assert.ok(v[2].ts >= v[1].ts, 'not earlier than the version before it in the log');
  assert.equal(levels(v, now).hour[0].entries[0], L[2].id, 'the newest save is at the top of the last hour');
  const back = [at(now, 'blk=', { doc: 'n1', id: 'b1', x: 'a' }), at(now - 10000, 'blk=', { doc: 'n1', id: 'b1', x: 'b' }, 'me', 'x2')];
  assert.equal(versions(back, 'n1').length, 2, 'a clock stepped back does not join two saves');
  const slow = [at(1000, 'blk=', { doc: 'n1', id: 'b1', x: 'a', one: 'r1' }), at(5000, 'blk+', { doc: 'n1', id: 'b2', x: 'b', one: 'r1' }), at(5100, 'blk=', { doc: 'n1', id: 'b2', x: 'c' })];
  assert.deepEqual(versions(slow, 'n1').map((x) => x.entries.length), [2, 1], 'one restore, then the next save');
});

test('levels: a version shown for an hour or a day carries the others of it, so none is out of reach; a time ahead of now counts as now', async () => {
  const { levels, HOUR_MS, DAY_MS } = await import('../history.mjs');
  const now = 100 * DAY_MS, v = (ts) => ({ seq: ts, ts });
  const vs = [v(now - 3 * DAY_MS + 1), v(now - 3 * DAY_MS + 2), v(now - 3 * DAY_MS + 3), v(now - 2 * HOUR_MS - 9), v(now - 2 * HOUR_MS - 5), v(now + 5 * DAY_MS)];
  const l = levels(vs, now);
  assert.equal(l.hour[0].seq, now + 5 * DAY_MS, 'a fast clock is in the last hour, not lost');
  assert.deepEqual(l.within.get(now - 3 * DAY_MS + 3).map((x) => x.seq), [now - 3 * DAY_MS + 2, now - 3 * DAY_MS + 1]);
  assert.deepEqual(l.within.get(now - 2 * HOUR_MS - 5).map((x) => x.seq), [now - 2 * HOUR_MS - 9]);
  const shown = [...l.hour, ...l.day, ...l.earlier].length + [...l.within.values()].reduce((n, x) => n + x.length, 0);
  assert.equal(shown, vs.length, 'every version can be reached');
});
