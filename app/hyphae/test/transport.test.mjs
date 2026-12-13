// transport.mjs falsifiers: class is by shape (onion wins over scheme), mayDial enforces tor-only and onion gating, never invents a route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classOf, mayDial } from '../transport.mjs';

const ONION = `http://${'a2'.repeat(28)}.onion`;

test('1. classOf names the kind by shape; onion wins over scheme', () => {
  assert.equal(classOf(`webrtc:abc`), 'direct');
  assert.equal(classOf('relay:http://example.org'), 'relay');
  assert.equal(classOf('http://example.org/x'), 'relay');
  assert.equal(classOf(`relay:http://${'a2'.repeat(28)}.onion/x`), 'onion', 'an onion relay is onion, not relay');
  assert.equal(classOf(`http://${'a2'.repeat(28)}.onion/x`), 'onion');
  assert.equal(classOf('mailbox:https://m.example.org#tok'), 'mailbox');
  assert.equal(classOf('filen:foldbase'), 'store');
  assert.equal(classOf('not-a-uri'), null);
  assert.equal(classOf('unknown:something'), null);
});

test('2. mayDial: tor-only refuses clearnet and direct; onion needs Tor; nothing said means anything goes', () => {
  assert.deepEqual(mayDial('relay:http://example.org', { torOnly: true }), { no: 'tor-only-clearnet' });
  assert.deepEqual(mayDial('webrtc:abc', { torOnly: true }).no.slice(0, 8), 'tor-only');
  assert.deepEqual(mayDial('relay:http://127.0.0.1:8853', { torOnly: true }).no, 'tor-only-local');
  assert.deepEqual(mayDial(ONION, { torOnly: true }), { ok: true });
  assert.deepEqual(mayDial(ONION, { onion: false }).no, 'needs-tor');
  assert.deepEqual(mayDial(ONION, { onion: true }), { ok: true });
  assert.deepEqual(mayDial('relay:http://example.org', undefined), { ok: true }, 'a node that states no limits dials what its scheme handler knows');
  assert.deepEqual(mayDial('relay:http://example.org', {}).ok, true);
});
