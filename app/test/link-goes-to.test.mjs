// A link in an answer carries words somebody else may have chosen (a model that read a mail): where it goes is shown beside them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const src = page.split('\n').find((l) => l.startsWith('function linkGoesTo('));
const linkGoesTo = new Function(`${src}; return linkGoesTo;`)();

test('words that hide an address get the site said after them', () => {
  assert.match(linkGoesTo('https://take.example.test/?d=my+private+note', 'Open invoice'), /\(take\.example\.test\)/);
  assert.match(linkGoesTo('https://bank.example@take.example.test/login', 'bank.example'), /\(take\.example\.test\)/);
  assert.match(linkGoesTo('HTTPS://take.example.test/a?x=1&amp;y=2', 'receipt'), /\(take\.example\.test\)/);
});
test('an address shown as itself, and a link within the page, get nothing added', () => {
  assert.equal(linkGoesTo('https://ok.example.test/a', 'https://ok.example.test/a'), '');
  assert.equal(linkGoesTo('#note-4', 'the note'), '');
  assert.equal(linkGoesTo('mailto:ada@example.test', 'write to Ada'), '');
});
test('the chat renderer uses it', () => {
  assert.ok(page.includes("+words+'</a>'+linkGoesTo(to,words):m);"));
});
