// What counts as latest, for every kind Foldbase writes (hyphae/latest.mjs over hyphae/kinds.mjs and kinds.mjs). MEASURED, 10 Dec 2026, by deriving it from each kind's address: of 86 kinds, 72 have one address per
// referent (their history is read as descent) and 14 give every entry an address of its own (all). None is underivable. This file pins that split so that a kind that changes its address changes its rule on purpose.
// Why it matters: with the rule known, a reader can fold BACKWARD on one referent and stop on proof, instead of replaying the whole log forward (index.html fold() does the second on every render), and a sync can
// fetch the schema first and the data newest first (hyphae/PHAROS.md, "Fold backward, schema first").
// The operation's name is NOT a safe guide: `=` is meant to replace and `+` to add, but 41 `+` kinds are addressed by the id of what they create (so they are `descent`: one referent, written once, re-creation is a
// conflict) and one `=` kind is addressed afresh every time. The second is the finding below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindTable, HYPHAE_KINDS } from '../hyphae/kinds.mjs';
import { latestRules } from '../hyphae/latest.mjs';
import { APP_KINDS } from '../kinds.mjs';

const rules = latestRules(kindTable(HYPHAE_KINDS, APP_KINDS));
const withRule = (r) => [...rules].filter(([, x]) => x.rule === r).map(([op]) => op);

test('1. every one of the 126 kinds has a rule (101 derived as descent, one more since podcast places, 21 derived as all; the founder\'s rule and the Resealer\'s lock card declared descent; the writer\'s head declared `at`), and none is a gap', () => {
  assert.equal(rules.size, 126);
  assert.deepEqual([...rules].filter(([, x]) => x.gap).map(([op, x]) => `${op}: ${x.why}`), []);
  assert.equal(withRule('descent').length, 104); assert.equal(withRule('all').length, 21);
  assert.deepEqual(withRule('at'), ['head='], '`at` is never derived: it needs a declaration. One kind declares it, the Witness\'s head (hyphae/kinds.mjs), and the reader that honours it is witness.mjs `headsOf`: the greatest number, wherever the log places it');
  assert.equal(rules.get('head=').how, 'declared');
});

test('2. the kinds that give every entry an address of its own are these 21', () => {
  assert.deepEqual(withRule('all').sort(), ['app+', 'auto+', 'auto-event+', 'auto-node+', 'cal+', 'ct+', 'file+', 'fork-hold+', 'fork-judge+', 'fork-merge+', 'fork-rebase+', 'mail-st+', 'own=', 'step+', 'pim-cred+', 'pim-key+', 'read', 'rows+', 'share+', 'shc=', 'voice+'].sort());
});

test('3. the replacements that a reader needs the latest of (cell=, and the settings, names and marks) are all descent', () => {
  for (const op of ['cell=', 'fld=', 'doc=', 'blk=', 'ws=', 'tb=', 'form=', 'cmt=', 'space=', 'keep=', 'dev=', 'ice=', 'rule=']) assert.equal(rules.get(op)?.rule, 'descent', op);
});

test('typed gap: shc= replaces a sheet cell but has no referent in its address, so the history of one cell cannot be read without folding the whole log', { todo: 'its address is `sheet:<doc>:<fresh>`; the cell (sheet, row, column) is only in the body, and index.html fold() lets the last one win by replaying everything. A backward reader needs the cell in the address (a change of address changes where old entries are looked for, so it needs a migration), or a declared `at` rule' }, () => {
  const replaces = [...rules.keys()].filter((op) => op.endsWith('=') && op !== 'own=').filter((op) => rules.get(op).rule === 'all');
  assert.deepEqual(replaces, [], 'a replacement with a fresh address for every entry: ' + replaces.join(', '));
});
