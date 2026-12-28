// agent-egress.mjs: the sealed content a frontier model is sent. Code keeps its identifiers, keywords and short numbers (no reduction in
// coding ability); secrets, addresses and owner-named values become stable stand-ins and are put back here only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEgress, SEALED_KINDS, phoneLike } from '../agent-egress.mjs';

const K = (n) => Uint8Array.from({ length: 32 }, (_, i) => (n + i) & 255);
const AKIA = 'AKIA' + 'ABCDEFGHIJKLMNOP';

test('code identifiers, keywords, short numbers and URLs stay; a secret, an email, a phone, a name and a home path are sealed', () => {
  const e = makeEgress({ key: K(1), names: ['Ada'], roots: ['/Users/ada'] });
  const code = [
    'export function formatPrice(cents, taxRate = 0.08) {',
    '  const total = Math.round(cents * (1 + taxRate));',
    '  return "$" + (total / 100).toFixed(2); // line 42, Ada <ada@example.com>',
    '}',
    'const AWS = "' + AKIA + '";',
    'const url = "https://example.com/docs/v1";',
    '// /Users/ada/shop/src/money.js',
    '// call +1 415 555 0134',
  ].join('\n');
  const sealed = e.sealText(code);
  const s = e.stats();
  for (const keep of ['export function formatPrice', 'cents', 'taxRate', 'Math.round', 'total', 'toFixed', 'line 42', 'https://example.com/docs/v1', '/src/money.js', 'shop'])
    assert.ok(sealed.includes(keep), `kept: ${keep}`);
  for (const gone of ['ada@example.com', AKIA, 'Ada', '/Users/ada', '415 555 0134']) assert.ok(!sealed.includes(gone), `gone: ${gone}`);
  assert.match(sealed, /⟦name\.[0-9a-f]{8}⟧/);
  assert.match(sealed, /⟦email\.[0-9a-f]{8}⟧/);
  assert.match(sealed, /⟦apikey\.[0-9a-f]{8}⟧/);
  assert.match(sealed, /⟦path\.[0-9a-f]{8}⟧/);
  assert.match(sealed, /⟦number\.[0-9a-f]{8}⟧/);
  assert.equal(e.restoreText(sealed), code, 'the way back is exact, byte for byte');
  assert.equal(e.sealText(code), sealed, 'the same value is the same stand-in every time');
  assert.equal(s.sealed, 5);
  assert.deepEqual(Object.keys(s.kinds).sort(), ['apikey', 'email', 'name', 'number', 'path']);
});

test('a short number is left alone; a phone-like one is sealed', () => {
  assert.equal(phoneLike('42'), false);
  assert.equal(phoneLike('0.08'), false);
  assert.equal(phoneLike('415 555 0134'), true);
  assert.equal(phoneLike('+44 20 7946 0958'), true);
  const e = makeEgress({ key: K(2) });
  const out = e.sealText('arr[12] = 3.14; // 7 items; call 415-555-0134; ticket 123456789');
  assert.ok(out.includes('arr[12] = 3.14; // 7 items'));
  assert.ok(out.includes('⟦number.'));
  assert.ok(!out.includes('415-555-0134'));
});

test('the same text sealed under another key is different; another egress cannot put this one back', () => {
  const text = 'mail ada@example.com';
  const a = makeEgress({ key: K(1) }), b = makeEgress({ key: K(2) }), c = makeEgress({ key: K(1) });
  const sa = a.sealText(text), sb = b.sealText(text), sc = c.sealText(text);
  assert.notEqual(sa, sb);
  assert.equal(sa, sc, 'two runs made with the same key agree (a deterministic test of the mapping)');
  assert.equal(b.restoreText(sa), sa, 'a stand-in from another run is not restored here');
  assert.equal(a.restoreText(sb), sb);
  assert.equal(a.restoreText(sa), text);
});

test('a model may write a stand-in in another bracket style, or upper-case hex, and it is still put back', () => {
  const e = makeEgress({ key: K(3) });
  const sealed = e.sealText('write to ada@example.com');
  const m = /⟦(email)\.([0-9a-f]{8})⟧/.exec(sealed);
  assert.ok(m);
  for (const form of [`[[email.${m[2]}]]`, `【email.${m[2]}】`, `⟦email.${m[2].toUpperCase()}⟧`]) assert.equal(e.restoreText(`go ${form} now`), 'go ada@example.com now', form);
  assert.equal(e.restoreText('an ⟦email.00000000⟧ that was never made'), 'an ⟦email.00000000⟧ that was never made');
});

test('the sealed text is read again: a shape that survived is refused, and a key must be 32 bytes', () => {
  assert.throws(() => makeEgress({}), /32 bytes/, 'no key: no seal');
  assert.throws(() => makeEgress({ key: new Uint8Array(16) }), /32 bytes/);
  const e = makeEgress({ key: K(4) });
  for (const bad of ['Authorization: Bearer ' + 'a'.repeat(24), 'sk-' + 'a'.repeat(24), 'card 4242 4242 4242 4242', 'ssn 123-45-6789', '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----']) {
    const out = e.sealText(bad);
    assert.ok(!out.includes('Bearer aaaa') && !out.includes('sk-aaaa') && !out.includes('4242') && !out.includes('123-45') && !out.includes('BEGIN PRIVATE KEY'), bad);
    assert.ok(out.includes('⟦'), bad);
  }
  assert.deepEqual(SEALED_KINDS.includes('number'), false, 'numbers are handled by phoneLike, never sealed whole');
});

test('what follows a stand-in is not mistaken for a secret', () => {
  const e = makeEgress({ key: K(5) });
  const plain = `password: hunter2hunter2 and then more words\nSERVICE_API_KEY=${AKIA}\nowner=someone`;
  const sealed = e.sealText(plain);
  assert.ok(sealed.includes(' and then more words') && sealed.includes('\nowner=someone'), sealed);
  assert.ok(!sealed.includes('hunter2') && !sealed.includes(AKIA));
  assert.equal(e.restoreText(sealed), plain);
});

test('sealing what is already sealed changes nothing, so one restore brings the value back', () => {
  const e = makeEgress({ key: K(6) });
  for (const plain of [`API_KEY=${AKIA}`, `SERVICE_TOKEN=${AKIA}\nnext line`, `password: ${AKIA} and more`]) {
    const once = e.sealText(plain);
    assert.equal(e.sealText(once), once, plain);
    assert.equal(e.restoreText(e.sealText(once)), plain, plain);
  }
});

test('a stand-in inside a key does not let the rest of the key out', () => {
  const e = makeEgress({ key: K(7) });
  const sealed = e.sealText('-----BEGIN PRIVATE KEY-----\nfirstpart ⟦email.1234abcd⟧ secondpart\n-----END PRIVATE KEY-----');
  assert.ok(!sealed.includes('firstpart') && !sealed.includes('secondpart') && sealed.includes('⟦email.1234abcd⟧'), sealed);
});
