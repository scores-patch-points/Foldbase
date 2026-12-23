// On a space nothing has been saved in yet, every way of making a link must save first and then run on the saved space.
// deviceLink was missing: its inner share() saved and swapped the space, and deviceLink went on using the closed one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const src = page.slice(page.indexOf('function guardUnsaved(){'), page.indexOf('/** true once there is a real space to keep things in'));

test('a sign-in link asked for on an unsaved space is made by the saved space', async () => {
  const names = ['share', 'ownLink', 'deviceLink', 'mirrorLink', 'addRoute', 'besideStart'];
  const engine = (label) => Object.fromEntries([['label', label], ...names.map((n) => [n, async () => `${label}:${n}`])]);
  const world = { ENGINE: engine('unsaved') };
  const guard = new Function('world', `with(world){${src};return guardUnsaved;}`)(world);
  world.WAITING = []; world.keepNow = async () => { world.ENGINE = engine('saved'); return true; };
  for (const n of names) {
    world.ENGINE = engine('unsaved'); guard();
    assert.equal(await world.ENGINE[n](), `saved:${n}`, n);
  }
});
