// Two tabs, or two linked devices, open the same Foldbase and each makes a note: the ids must differ, or the two notes become one and their words mix.
// Runs the page's own uid line and its count-from-the-log line (index.html) in two separate contexts, as two pages would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };
const UID = line('const uid=');
const COUNT = line(' const ids=[...JSON.stringify(LOG');

/** one page opened on `log`: counts on from it, as index.html does on opening */
function pageOn(log) {
  const cx = vm.createContext({ crypto: globalThis.crypto, LOG: log.map((body) => ({ body })) });
  vm.runInContext(`let CNT=0;${COUNT}\n${UID}`, cx);
  return (p) => vm.runInContext(`uid(${JSON.stringify(p)})`, cx);
}

test('two pages opened on the same log make different ids for the same kind of thing', () => {
  const log = [{ id: 'w1', name: 'My database' }, { id: 'd101', ws: 'w1' }, { doc: 'd101', id: 'b102' }];
  const a = pageOn(log), b = pageOn(log);
  for (const p of ['d', 'b', 't', 'f', 'r', 'c', 'm']) { const x = a(p), y = b(p); assert.notEqual(x, y, `two tabs both made ${x}`); assert.ok(x.startsWith(p) && y.startsWith(p)); }
});

test('ids made at the same moment by many pages are all different, and the old count still goes on from the log', () => {
  const log = [{ id: 'd450' }], seen = new Set();
  for (let i = 0; i < 50; i++) { const u = pageOn(log); for (let j = 0; j < 20; j++) seen.add(u('d')); }
  assert.equal(seen.size, 1000);
  assert.ok([...seen].every((x) => /^d4(5[1-9]|[6-7]\d)x[0-9a-f]{10}$/.test(x)), 'counted on from the highest id in the log, with a random tail');   // regex-ok: our own id format
});

test('an id the page makes now is not read back as a count, so it cannot push the counter past whole numbers', () => {
  const u = pageOn([]); const made = [u('d'), u('b')];
  const next = pageOn(made.map((id) => ({ id })));
  assert.match(next('d'), /^d101x/);   // regex-ok: our own id format
});
