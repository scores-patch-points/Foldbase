// The app ships with no example data: no demo space, and the earlier examples stay gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');

test('the page ships no demo, and the earlier example data stays gone', () => {
  assert.ok(!fs.existsSync(path.join(app, 'demo')), 'no demo data ships with the app');
  const page = fs.readFileSync(path.join(app, 'index.html'), 'utf8').toLowerCase();
  for (const w of ['titanic', 'enterdemo', 'isdemo', 'demobar']) assert.ok(!page.includes(w), `the page still mentions ${w}`);
  const word = 'nash' + 'ville';   // spelled in two parts so this file does not trip its own check
  for (const f of [path.join(app, 'index.html'), path.join(here, 'engine.test.mjs')])
    assert.ok(!fs.readFileSync(f, 'utf8').toLowerCase().includes(word), `${path.basename(f)} still names the old example`);
});
