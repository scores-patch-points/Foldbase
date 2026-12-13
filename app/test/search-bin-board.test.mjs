// Search says what it found and how to get out; sections carry their counts;
// the bin names its contract: what stays, what brings one back, what ends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const page = fs.readFileSync(app + '/index.html', 'utf8');

test('a filtered board says what it is showing, with a count and one Clear', () => {
  assert.ok(page.includes('function kclear()') && page.includes("U.kq='';U.klab=null;U.karch=false;render();"), 'one Clear resets the query, the label and the archive');
  assert.ok(page.includes('of \'+all.length+\' note') && page.includes('role="status"'), 'the count reads against the whole board, where a reader expects it');
  assert.ok(page.includes('matching “\'+esc(U.kq)+\'”') && page.includes('Clear search'), 'nothing found names the query and offers the way out');
  assert.ok(page.includes("document.getElementById(\\'kboard\\').innerHTML=kgrid()"), 'typing redraws the board in place, the query and the count with it');
});

test('board sections carry their counts', () => {
  assert.ok(page.includes("'<div class=\"gt\">'+t+' · '+l.length+'</div>'"), 'PINNED · 3, not just PINNED');
});

test('the bin names its contract, counts its items, and keeps destruction red', () => {
  assert.ok(page.includes('Deleted items stay here until you delete them forever. Restore brings one back where it was.'), 'stays, comes back, ends: one line, above everything');
  assert.ok(page.includes("L.length+' item'") && page.includes('role="status"'), 'the bin says how many it holds');
  assert.ok(page.includes("style=\"color:var(--bad)\"") && page.includes('askForever('), 'delete-forever is the one red thing on the row; Restore stays the light action');
  assert.ok(page.includes('This cannot be undone.') && page.includes('Delete forever</button>'), 'the point of no return still says so, explicitly');
});
