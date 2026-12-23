// What is said about whether kept data stays, per browser. The words matter: nothing may say it is safe for good.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kind, says, askToKeep } from '../keeping.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const win = (standalone = false) => ({ matchMedia: () => ({ matches: standalone }) });

test('an iPhone in Safari is told about the seven days, also when the browser agreed to keep it', () => {
  const where = kind({ userAgent: IPHONE }, win());
  assert.deepEqual([where.ios, where.safari, where.installed], [true, true, false]);
  for (const persisted of [true, false, null]) { const s = says({ persisted }, where); assert.equal(s.level, 'may-go'); assert.match(s.text, /7 days/); assert.match(s.text, /Home Screen/); assert.match(s.text, /backup/i); }
});
test('on the Home Screen, and elsewhere, "kept" still says what erases it', () => {
  for (const where of [kind({ userAgent: IPHONE, standalone: true }, win()), kind({ userAgent: CHROME }, win())]) {
    const s = says({ persisted: true }, where); assert.equal(s.level, 'kept'); assert.match(s.text, /Clearing browsing data/); assert.doesNotMatch(s.text, /7 days/);
    assert.equal(says({ persisted: false }, where).level, 'may-go');
  }
});
test('a private window and a browser that cannot save say the data goes', () => {
  assert.equal(says({ temporary: true }).level, 'will-go'); assert.equal(says({ cantSave: true }).level, 'will-go');
});
test('Firefox is asked only when the person presses, since it puts a question to them', async () => {
  let asked = 0; const nav = { userAgent: 'Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/127.0', storage: { persisted: async () => false, persist: async () => { asked++; return true; } } };
  assert.equal(await askToKeep({ nav, win: win() }), false); assert.equal(asked, 0);
  assert.equal(await askToKeep({ pressed: true, nav, win: win() }), true); assert.equal(asked, 1);
  assert.equal(await askToKeep({ nav: {}, win: win() }), null);
});
