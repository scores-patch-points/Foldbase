// The VPN gate: which addresses are let in, what is refused, and that a mistake in the list is an error and never a quiet hole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAddress, parseAllow, allows, clientAddress } from '../gate.mjs';

test('addresses of both kinds are read, and what is not an address is not', () => {
  assert.deepEqual(parseAddress('100.64.1.2'), { v: 4, n: 0x64400102n }); assert.equal(parseAddress('::1').v, 6); assert.equal(parseAddress('[fd7a:115c:a1e0::1]').v, 6);
  assert.deepEqual(parseAddress('::ffff:100.64.1.2'), { v: 4, n: 0x64400102n }, 'an IPv4 address written the IPv6 way is the IPv4 address');
  for (const bad of ['', 'a.b.c.d', '256.1.1.1', '1.2.3', '1.2.3.4.5', 'fd7a::1::2', 'zz::1', '1:2:3:4:5:6:7:8:9', null, undefined]) assert.equal(parseAddress(bad), null, String(bad));
});

test('a list names ranges; an address is in it or not, whichever way it is written', () => {
  const tailscale = parseAllow('100.64.0.0/10, fd7a:115c:a1e0::/48');
  for (const ok of ['100.64.0.1', '100.100.100.100', '100.127.255.254', 'fd7a:115c:a1e0:ab12::5', '::ffff:100.100.1.1']) assert.equal(allows(tailscale, ok), true, ok);
  for (const no of ['100.63.255.255', '100.128.0.1', '8.8.8.8', '10.0.0.1', 'fd7a:115c:a1e1::1', '2001:db8::1', 'not an address', '']) assert.equal(allows(tailscale, no), false, no);
  assert.equal(allows(parseAllow('10.1.2.3'), '10.1.2.3'), true, 'a single address is a range of one'); assert.equal(allows(parseAllow('10.1.2.3'), '10.1.2.4'), false);
  assert.equal(allows(parseAllow('0.0.0.0/0'), '203.0.113.9'), true); assert.equal(allows(parseAllow('0.0.0.0/0'), '::1'), false, 'a range of one kind does not let in the other');
  assert.equal(allows([], '203.0.113.9'), true, 'no list means no gate'); assert.equal(allows(parseAllow(''), '203.0.113.9'), true); assert.equal(allows(parseAllow('  '), 'x'), true);
});

test('a mistake in the list is an error, so a typo cannot quietly leave the gate open or shut', () => {
  for (const bad of ['100.64.0.0/33', '100.64.0.0/', '100.64.0.0/-1', '100.64.0.0/1.5', 'tailscale', '100.64.0.0/10/9', 'fd7a::/129', '1.2.3.4/abc']) assert.throws(() => parseAllow(bad), /is not an address or a range/, bad);
  assert.throws(() => parseAllow('100.64.0.0/10, oops'), /oops/);
});

test('the address a request came from: its own connection, or a platform header, or the one a trusted proxy added last', () => {
  const r = (headers, addr) => ({ headers, socket: { remoteAddress: addr } });
  assert.equal(clientAddress(r({}, '100.64.1.1')), '100.64.1.1');
  assert.equal(clientAddress(r({ 'x-forwarded-for': '6.6.6.6, 100.64.1.1' }, '172.16.0.2')), '172.16.0.2', 'a forwarded header is not believed unless asked');
  assert.equal(clientAddress(r({ 'x-forwarded-for': '6.6.6.6, 100.64.1.1' }, '172.16.0.2'), { trustProxy: true }), '100.64.1.1', 'the rightmost is the one the proxy added; the left is whatever the sender wrote');
  assert.equal(clientAddress(r({ 'cf-connecting-ip': '100.64.9.9' }, '172.16.0.2'), { header: 'cf-connecting-ip' }), '100.64.9.9');
  assert.equal(clientAddress({ headers: new Headers({ 'cf-connecting-ip': '100.64.9.9' }) }, { header: 'cf-connecting-ip' }), '100.64.9.9', 'a Worker\'s Headers object works too');
  assert.equal(allows(parseAllow('100.64.0.0/10'), clientAddress(r({ 'x-forwarded-for': '100.64.1.1' }, '203.0.113.5'))), false, 'a stranger who writes a forwarded header is still refused');
});
