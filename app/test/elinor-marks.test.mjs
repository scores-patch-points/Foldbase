// elinor/marks.mjs: each mark the courier left is handed once to the command that keeps tests, with what was said, her reply and what was right; one the command refuses is offered again; her reply is not handed on when it quoted an item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportMarks } from '../elinor/marks.mjs';
import { openDesk } from '../elinor/desk.mjs';

test('a mark is handed on once, with its words; a refused one is offered again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-')), calls = [];
  try {
    const desk = openDesk(dir);
    desk.keepMark('m1', { id: 'm1', said: 'Who painted the fence?', reply: 'Nothing in your Foldbase answers that.', right: 'Nobody knows.' });
    desk.keepMark('m2', { id: 'm2', said: 'Who mended the bell?', reply: null, quoted: true });
    desk.keepMark('m1', { id: 'm1', said: 'changed' });   // the same mark again changes nothing
    let ok = false; const run = (cmd, args) => { calls.push([cmd, ...args]); return { status: ok || args.includes('Nobody knows.') ? 0 : 1, stdout: 'Kept mark 1.\n' }; };
    const a = exportMarks({ dir, command: ['keep', 'mark'], run });
    assert.deepEqual(a.map((r) => r.kept).sort(), [false, true]);
    assert.ok(calls.some((c) => c.join('|') === 'keep|mark|--said|Who painted the fence?|--reply|Nothing in your Foldbase answers that.|--right|Nobody knows.'));
    assert.ok(calls.some((c) => c.join('|') === 'keep|mark|--said|Who mended the bell?'));
    ok = true; const b = exportMarks({ dir, command: ['keep', 'mark'], run });
    assert.deepEqual(b.map((r) => [r.said, r.kept]), [['Who mended the bell?', true]]);
    assert.deepEqual(exportMarks({ dir, command: ['keep', 'mark'], run }), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
