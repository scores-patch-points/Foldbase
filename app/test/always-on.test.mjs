// only a registered, reachable server may receive
import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../always-on.js');
const { reachable, registered } = globalThis.EODB_ALWAYS_ON;

test('a public https server can be registered; a computer’s own or local-network address cannot', () => {
  for (const u of ['https://foldbase-inbox.someone.workers.dev', 'https://forms.example.org', 'https://203.0.113.9']) assert.equal(reachable(u, 'app.example.org'), true, u);
  for (const u of ['http://forms.example.org', 'http://localhost:8861', 'https://127.0.0.1', 'https://192.168.1.4', 'https://10.0.0.2', 'https://172.20.0.1', 'https://mybox.local', 'https://mybox', 'not a url']) assert.equal(reachable(u, 'app.example.org'), false, u);
});

test('trying it out on one computer may use a server on that computer', () => {
  assert.equal(reachable('http://localhost:8866', 'localhost'), true);
  assert.equal(reachable('http://forms.example.org', 'localhost'), false);
});

test('a server the person stopped receiving on is not registered', () => {
  assert.equal(registered({ server: 'https://forms.example.org' }, 'x.org'), true);
  assert.equal(registered({ server: 'https://forms.example.org', alwaysOn: false }, 'x.org'), false);
  assert.equal(registered(null, 'x.org'), false);
});
