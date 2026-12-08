// What the app owes someone who opens it in Tor Browser, as far as it can be checked without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the page names no script or stylesheet on another site', () => {
  assert.deepEqual(page.match(/<(script[^>]+src|link[^>]+href)="(https?:)?\/\/[^"]+"/g), null);   // regex-ok: tags in the page
});

test('a canvas that hands back made-up pixels is told apart from a real one', () => {
  const from = page.indexOf('function canReadCanvas('), source = page.slice(from, page.indexOf('\nconst CANVAS_HIDDEN', from));
  const ask = (pixel) => vm.runInNewContext(`${source}\ncanReadCanvas()`, { Math, document: { createElement: () => ({ getContext: () => ({ fillRect() {}, getImageData: () => ({ data: Array.from({ length: 16 }, () => pixel).flat() }) }) }) } });
  assert.equal(ask([0x33, 0x66, 0x99, 255]), true);
  assert.equal(ask([0x34, 0x65, 0x99, 254]), true, 'a browser that only jitters colours slightly still saves');
  assert.equal(ask([255, 255, 255, 255]), false);
});
