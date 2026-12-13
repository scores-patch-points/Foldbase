// Remote page driver, falsified with a mock DOM: proves the adapter touches the right DOM APIs with the right arguments,
// so the browser side is one thin injection (real document/window) rather than untested glue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { domPage } from '../remote-page.mjs';

const mockWindow = () => {
  const scrolled = [];
  const keys = [];
  return {
    scrolled,
    keys,
    scrollBy(dx, dy) { scrolled.push([dx, dy]); },
    Event: class { constructor(t, o) { this.type = t; this.bubbles = !!(o && o.bubbles); } },
    KeyboardEvent: class { constructor(t, o) { this.type = t; this.key = o && o.key; this.bubbles = !!(o && o.bubbles); keys.push([t, o && o.key]); } },
  };
};
const mockEl = (over = {}) => Object.assign({ focused: 0, clicked: 0, events: [], focus() { this.focused++; }, click() { this.clicked++; }, dispatchEvent(e) { this.events.push(e); return true; } }, over);

test('1. tap focuses then clicks what is under the point; nothing there — or not clickable — throws', async () => {
  const el = mockEl(); const w = mockWindow();
  const page = domPage({ elementFromPoint: (x, y) => (x === 10 && y === 20 ? el : null), activeElement: null, body: {} }, w);
  assert.equal(await page.tap(10, 20), true);
  assert.equal(el.focused, 1); assert.equal(el.clicked, 1);
  await assert.rejects(() => page.tap(0, 0), /no-element/);
  const dead = domPage({ elementFromPoint: () => ({}), activeElement: null, body: {} }, w);
  await assert.rejects(() => dead.tap(1, 1), /not-clickable/);
});

test('2. scroll passes deltas straight to the viewport', async () => {
  const w = mockWindow();
  await domPage({ elementFromPoint: () => null, activeElement: null, body: {} }, w).scroll(0, -250);
  assert.deepEqual(w.scrolled, [[0, -250]]);
});

test('3. type appends to the focused field and fires input; no field throws', async () => {
  const field = mockEl({ value: 'a' });
  await domPage({ elementFromPoint: () => null, activeElement: field, body: {} }, mockWindow()).type('bc');
  assert.equal(field.value, 'abc');
  assert.equal(field.events.length, 1); assert.equal(field.events[0].type, 'input'); assert.equal(field.events[0].bubbles, true);
  await assert.rejects(() => domPage({ elementFromPoint: () => null, activeElement: mockEl(), body: {} }, mockWindow()).type('x'), /no-field/);
});

test('4. keys: Backspace chops, Enter clicks a button, everything else dispatches keydown/keyup carrying the key', async () => {
  const w = mockWindow();
  const field = mockEl({ value: 'ab' });
  await domPage({ elementFromPoint: () => null, activeElement: field, body: {} }, w).key('Backspace');
  assert.equal(field.value, 'a');
  const btn = mockEl({ tagName: 'BUTTON' });
  await domPage({ elementFromPoint: () => null, activeElement: btn, body: {} }, w).key('Enter');
  assert.equal(btn.clicked, 1);
  const other = mockEl({ value: '' });
  const w2 = mockWindow();
  await domPage({ elementFromPoint: () => null, activeElement: other, body: {} }, w2).key('x');
  assert.deepEqual(w2.keys, [['keydown', 'x'], ['keyup', 'x']]);
  await assert.rejects(() => domPage({ elementFromPoint: () => null, activeElement: null, body: {} }, mockWindow()).key('x'), /no-target/);
});
