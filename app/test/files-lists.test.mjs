// files-lists: a server is installed by copying the files named in a list. Each list names everything its program loads, so that no new file is forgotten and the program does not start without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), read = (f) => fs.readFileSync(path.join(app, f), 'utf8');
/** list -> the program it is for. null: a test of its own (helper-node.test.mjs: what a helper loads later belongs to ways it is never started in) */
const LISTS = { 'helper/FILES': null, 'deploy/relay/FILES': 'relay.mjs', 'deploy/mailbox/FILES': 'mailbox/mailbox.mjs', 'deploy/site/FILES': 'site-server.mjs', 'deploy/inbox/FILES': 'inbox/server.mjs', 'carrier/FILES': 'carrier/carrier.mjs', 'find/FILES': 'find/server.mjs' };
/** everything a program loads, now or later: import … from, import '…', import('…'). regex-ok: JavaScript source, not language */
const loads = (first) => { const seen = new Set(), todo = [first]; while (todo.length) { const f = todo.pop(); if (seen.has(f)) continue; seen.add(f); for (const m of read(f).matchAll(/^\s*(?:import|export)\b[^'";]*?from\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/gm)) todo.push(path.posix.join(path.posix.dirname(f), m[1] || m[2] || m[3])); } return [...seen]; };

for (const [list, first] of Object.entries(LISTS)) if (first) test(`${list} names everything ${first} loads, and nothing that is not there`, () => {
  const named = read(list).split('\n').filter(Boolean); assert.deepEqual(loads(first).filter((f) => !named.includes(f)), [], 'not in the list'); assert.deepEqual(named.filter((f) => !fs.existsSync(path.join(app, f))), [], 'not in the repo'); assert.equal(new Set(named).size, named.length);
});
test('every such list in the repo is looked at here', () => {
  const found = []; const walk = (d) => { for (const e of fs.readdirSync(path.join(app, d), { withFileTypes: true })) { if (e.isDirectory() && !['node_modules', 'vendor', 'test'].includes(e.name)) walk(path.posix.join(d, e.name)); else if (e.name === 'FILES') found.push(path.posix.join(d, e.name)); } }; walk('');
  assert.deepEqual(found.filter((f) => !(f in LISTS)), []);
});
