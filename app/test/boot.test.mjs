// The boot watchdog: if the module script never runs (a half-updated deploy, a cached mix of files),
// the spinner must not spin forever. A zero-dependency classic script says so and offers a clean reload;
// the first boot screen marks progress so a slow-but-healthy boot never trips it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('a boot that never starts says so instead of spinning: watchdog, progress mark, reload', () => {
  assert.ok(page.includes('window.__EODB_BOOTED'), 'a progress mark exists');
  assert.ok(page.includes('function bootScreen(h){window.__EODB_BOOTED=true;'), 'the first boot screen marks progress');
  assert.ok(page.includes('Still preparing…'), 'the watchdog names the stuck state plainly');
  assert.ok(page.includes('mix of old and new files'), 'it says what usually causes it');
  assert.ok(page.includes('onclick="location.reload()"'), 'and offers the way out with no app code');
  assert.ok(page.includes('30000'), 'it waits long enough for a slow first open');
});
