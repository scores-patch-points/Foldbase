// Which site a file came from, and the letter shown for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { originOf, monogram } from '../origin.mjs';

test('a saved web page names itself', () => {
  assert.equal(originOf({ html: '<head><link rel="canonical" href="https://www.nashville.gov/news/1"></head>' }), 'nashville.gov');
  assert.equal(originOf({ html: '<meta property="og:url" content="https://wpln.org/post/x">' }), 'wpln.org');
  assert.equal(originOf({ html: '<!-- saved from url=(0030)https://example.org/a -->' }), 'example.org');
});
test('a page printed to PDF repeats its address on header or footer lines', () => {
  const text = 'Title\nbody\nhttps://mail.fastmail.com/mail/u/0/?view=pt 1/3\nmore\nhttps://mail.fastmail.com/mail/u/0/?view=pt 2/3\nsee https://other.example/x';
  assert.equal(originOf({ text }), 'mail.fastmail.com');
});
test('mail gives the sender domain; a link inside a sentence is not the source when there is a sender', () => {
  assert.equal(originOf({ text: 'Kupin, Jacob <Jacob.Kupin@nashville.gov>\nTo: someone\nread http://x.test/a' }), 'nashville.gov');
});
test('a file with no such mark has no site, and numbers or bare names are not sites', () => {
  assert.equal(originOf({ text: 'just words about https and http://127.0.0.1/x and http://localhost/y' }), '');
  assert.equal(originOf({}), '');
});
test('the letter and colour are steady for a domain', () => {
  assert.equal(monogram('nashville.gov').letter, 'N'); assert.equal(monogram('mail.fastmail.com').letter, 'M');
  assert.equal(monogram('wpln.org').hue, monogram('wpln.org').hue);
});
