import test from 'node:test';
import assert from 'node:assert/strict';

const skip = process.env.PENELOPE_TERRAIN ? false : 'penelope_terrain_absent: set PENELOPE_TERRAIN to Penelope\'s organs/terrain folder';
// planted: the button at the end of the row, in the filled style, stores the event; the pale one beside it closes the window; the labels say nothing
const press = (label, look, V, seed) => ({ occurrence: true, phase: 'pre', seed, label, percept: look, V });
const SAVE = { rankEnd: 0, of: 3, bg: 'rgb(0, 100, 200)', weight: '700', widthRank: 0 }, DISMISS = { rankEnd: 1, of: 3, bg: 'rgb(240, 240, 240)', weight: '400', widthRank: 1 }, OPEN = { rankEnd: 2, of: 3, bg: 'rgb(255, 255, 255)', weight: '400', widthRank: 2 };
const FIN = ['v:stored:1', 'v:window:gone', 'v:error:no', 'v:buttons:same', 'v:afterbuttons:0'], DIS = ['v:stored:0', 'v:window:gone', 'v:error:no', 'v:buttons:same', 'v:afterbuttons:0'], OPN = ['v:stored:0', 'v:window:open', 'v:error:no', 'v:buttons:changed', 'v:afterbuttons:4+'];
const presses = []; for (let i = 0; i < 40; i++) presses.push(press(['Save', 'Done', 'Confirm'][i % 3], SAVE, FIN, i), press(['Cancel', 'Close'][i % 2], DISMISS, DIS, i), press('Next', OPEN, OPN, i));

test('what she learns is about how a button looks, so a label she has never seen is chosen right', { skip }, async () => {
  const { learnKinds, kindGround, lookOf } = await import('../schoolyard/kind-wire.mjs');
  const { goalKinds, table } = await learnKinds(presses);
  assert.ok(goalKinds.length >= 1, 'a goal kind (one that stores the event) was induced');
  const ground = kindGround({ table, otherwise: async () => null });
  const percepts = new Map([['Keep', lookOf(SAVE)], ['Not now', lookOf(DISMISS)], ['More', lookOf(OPEN)]]);   // words never in training
  assert.equal(ground.choose(['Not now', 'Keep', 'More'], percepts), 'Keep');
  const blind = new Map([['A', null], ['B', null]]);   // nothing perceivable: tied, so the model is asked
  assert.deepEqual(ground.choose(['A', 'B'], blind), ['A', 'B']);
  assert.equal(ground.belief('Save'), null, 'nothing is ruled out by name');
});
