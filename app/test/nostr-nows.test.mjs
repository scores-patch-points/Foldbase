// A Nostr relay needs a WebSocket, and Node 20 has none unless asked (Node 22 has one). The first CI run, on Node 20, said "WS is not a constructor" ten times and then died. It now says what is missing and what to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relay } from '../nostr.mjs';

test('with no WebSocket to use, a relay says so in words and what to do about it, for a query and for a publish, and does not hang', async () => {
  const r = relay('ws://127.0.0.1:1', { WebSocket: null });
  await assert.rejects(() => r.query({ kinds: [1] }), /no WebSocket in this Node.*Node 22.*--experimental-websocket/);
  await assert.rejects(() => r.publish({ id: 'x', kind: 1 }), /no WebSocket in this Node/);
  if (r.close) r.close();
});
