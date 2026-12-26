// The start does not wait for the reader: khora-text.js awaits its priors at the top level, and a silent server held the whole page on 'Preparing...' for the time
// the service worker waits for a file it does not keep (web-desktop-5). The page asks for the reader and carries on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const vendor = fs.readFileSync(new URL('../vendor/khora-text.js', import.meta.url), 'utf8');

test('the reader is not a static import of the page while it awaits at the top level', () => {
  const waits = /^if \(!IS_NODE\) await /m.test(vendor) || /^await /m.test(vendor);   // regex-ok: JavaScript source
  const statically = /^\s*import[^('"]*from\s*['"]\.\/vendor\/khora-text\.js['"]/m.test(page) || page.includes("import * as KhoraText from './vendor/khora-text.js'");   // regex-ok: JavaScript source
  assert.ok(!(waits && statically), 'a top-level await in the reader would hold the start');
  assert.ok(page.includes("import('./vendor/khora-text.js').then((m)=>{window.KhoraText=m;})"), 'the page still loads the reader');
});
