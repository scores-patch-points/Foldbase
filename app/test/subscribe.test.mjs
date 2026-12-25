// Following a calendar by its address: what to add and what to withdraw when the feed is read again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { planFeed, SUB_MAX } from '../subscribe.mjs';

const ev = (uid, day, title = 'Meeting') => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;VALUE=DATE:${day}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\n`;
const ics = (...evs) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${evs.join('')}END:VCALENDAR\r\n`;
const source = { id: 'c1', name: 'Holidays' };
const idOf = (s) => 'e' + createHash('sha256').update(s).digest('hex').slice(0, 14);
// what the page holds after an earlier read: the planned bodies, each with the entry id they were saved under
const saved = (plan) => plan.add.map((b, i) => ({ ...b, eid: 'entry' + i }));

test('a first read adds every event, tagged with its calendar', () => {
  const plan = planFeed({ text: ics(ev('a', '20261225', 'Christmas'), ev('b', '20270101', 'New Year')), source, held: [], idOf });
  assert.equal(plan.add.length, 2);
  assert.equal(plan.count, 2);
  assert.deepEqual(plan.retract, []);
  assert.equal(plan.add[0].src, 'c1');
  assert.equal(plan.add[0].cal, 'Holidays');
  assert.equal(plan.add[0].title, 'Christmas');
});

test('reading the same feed again adds and withdraws nothing', () => {
  const text = ics(ev('a', '20261225'), ev('b', '20270101'));
  const held = saved(planFeed({ text, source, held: [], idOf }));
  const again = planFeed({ text, source, held, idOf });
  assert.deepEqual(again.add, []);
  assert.deepEqual(again.retract, []);
});

test('a changed event is added again, and an event the feed dropped is withdrawn', () => {
  const held = saved(planFeed({ text: ics(ev('a', '20261225', 'Christmas'), ev('b', '20270101', 'New Year')), source, held: [], idOf }));
  const plan = planFeed({ text: ics(ev('a', '20261225', 'Christmas Day')), source, held, idOf });
  assert.deepEqual(plan.add.map((b) => b.title), ['Christmas Day']);
  assert.deepEqual(plan.retract, [held[1].eid]);
});

test('an event moved to another day is a new event and the old one is withdrawn', () => {
  const held = saved(planFeed({ text: ics(ev('a', '20261225')), source, held: [], idOf }));
  const plan = planFeed({ text: ics(ev('a', '20261226')), source, held, idOf });
  assert.equal(plan.add.length, 1);
  assert.deepEqual(plan.retract, [held[0].eid]);
});

test('at most SUB_MAX events of one calendar are kept', () => {
  const many = Array.from({ length: SUB_MAX + 20 }, (_, i) => ev('u' + i, '20261225'));
  assert.equal(planFeed({ text: ics(...many), source, held: [], idOf }).add.length, SUB_MAX);
});

test('text that is not a calendar plans nothing', () => {
  const plan = planFeed({ text: '<html>not a calendar</html>', source, held: [], idOf });
  assert.deepEqual(plan, { add: [], retract: [], count: 0, found: 0 });
});

test('of a calendar with too many events the newest are kept, whatever order it is in, with what repeats; and it says how many there were', () => {
  const day = (i) => new Date(Date.UTC(2015, 0, 1 + i)).toISOString().slice(0, 10).replaceAll('-', ''), n = SUB_MAX + 300;
  const days = Array.from({ length: n }, (_, i) => ev('u' + i, day(i))), yearly = ev('birthday', '19900101').replace('END:VEVENT', 'RRULE:FREQ=YEARLY\r\nEND:VEVENT');
  for (const list of [[yearly, ...days], [...days].reverse().concat(yearly)]) {
    const plan = planFeed({ text: ics(...list), source, held: [], idOf }), uids = new Set(plan.add.map((e) => e.uid));
    assert.deepEqual([plan.count, plan.found, plan.add.length], [SUB_MAX, n + 1, SUB_MAX]);
    assert.ok(uids.has('birthday') && uids.has('u' + (n - 1)) && !uids.has('u0'), 'the birthday and the latest day are in, the oldest day is not');
  }
});
