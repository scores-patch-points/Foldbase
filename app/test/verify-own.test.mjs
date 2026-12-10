// A device checks its own pieces again (engine.mjs `deliver`: "trust, but check"). The checking must never take for damage what is only a place that holds things for a while: a phone beside this one, or a
// connected browser, answers "not here" for a piece it has already passed on. If it did, every few minutes the device would send all it had again. (The first version of the check did, and test 12 of nearby.test.mjs
// found it: that is the case this guards.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { air, found, join, settle, rows, addRow } from './air.mjs';

test('a phone beside this one forgets pieces it has passed on, and that is not damage: nothing is sent again however long the two are together', async (t) => {
  const realNow = Date.now.bind(Date); let skew = 0; Date.now = () => realNow() + skew; t.after(() => { Date.now = realNow; });
  const w = air(); t.after(w.close); const a = w.phone(), b = w.phone();
  const { A, link } = await found(a); const { space: G } = await join(w, b, a, link); await settle(G, A);
  for (let i = 1; i <= 4; i++) { addRow(A, `r${i}`, `row ${i}`); await settle(A, G); }
  const before = rows(G).length;
  for (let i = 0; i < 12; i++) { skew += 61_000; await A.syncOnce(); await G.syncOnce(); }   // twelve minutes of passes, one check a minute where the place cannot say
  assert.equal(A.report().repaired, 0, 'nothing of A\'s was found changed'); assert.equal(G.report().repaired, 0, 'nor of the other phone\'s');
  assert.equal(rows(G).length, before); assert.deepEqual(rows(G), rows(A));
});
