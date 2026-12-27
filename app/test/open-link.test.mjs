import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { openedLink } = createRequire(import.meta.url)('../../desktop/open-link.cjs');

test('the desktop app takes a join, a code or a screen key from a foldbase link, and nothing else', () => {
  assert.equal(openedLink('foldbase://link#join=eodb-join:3:abc_-'), 'https://foldbase.org/#join=eodb-join:3:abc_-');
  assert.equal(openedLink('foldbase://link#p=' + 'a'.repeat(22)), 'https://foldbase.org/#p=' + 'a'.repeat(22));
  assert.equal(openedLink('foldbase://link#v=' + '0'.repeat(64)), 'https://foldbase.org/#v=' + '0'.repeat(64));
  assert.equal(openedLink('foldbase://link#i=' + 'aB_-'.repeat(12)), 'https://foldbase.org/#i=' + 'aB_-'.repeat(12));
  for (const no of ['foldbase://link#google=1&code=x', 'foldbase://other#p=' + 'a'.repeat(22), 'https://evil.example/#p=' + 'a'.repeat(22), "foldbase://link#join=eodb-join:3:a');alert(1)//", '']) assert.equal(openedLink(no), null, no);
});
