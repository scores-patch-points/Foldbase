// Circuit isolation: Foldbase signs in to Tor's SOCKS port with its own credential, so its streams never share a circuit with Tor Browser or anything else on the same daemon.
// Falsifiers: credentials are sent on every handshake (a standin records them); two installs use different credentials; a server that will not sign Foldbase in is refused (fail closed, no downgrade to shared circuits).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { socksConnect, newSocksPass, SOCKS_USER, torChoice } from '../tor.mjs';
import { socksStandin } from './socks-standin.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-tor-iso-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

test('1. every handshake carries a non-empty Foldbase sign-in, recorded by the stand-in', async () => {
  const s = await socksStandin(); try {
    await socksConnect({ host: '127.0.0.1', port: s.port }, 'example.test', 80, { user: 'foldbase', pass: 'abc123', timeoutMs: 5000 }).then((sock) => sock.destroy()).catch(() => {});
    assert.ok(s.auths.length >= 1, 'the stand-in saw a sign-in');
    assert.equal(s.auths[0].user, 'foldbase');
    assert.equal(s.auths[0].pass, 'abc123');
  } finally { await s.close(); }
});

test('2. two installs sign in differently: no shared credential, no shared circuit', () => {
  const d1 = path.join(temp, 'a'), d2 = path.join(temp, 'b');
  const c1 = torChoice(['--tor'], d1), c2 = torChoice(['--tor'], d2);
  assert.ok(c1.pass && c2.pass && c1.pass !== c2.pass, 'each tor.json mints its own secret');
  assert.equal(c1.user, SOCKS_USER); assert.equal(c2.user, SOCKS_USER);
  const c1b = torChoice([], d1);
  assert.equal(c1b.pass, c1.pass, 'stable across restarts: same isolation domain');
});

test('3. a server that will not sign Foldbase in is refused: no downgrade to shared circuits', async () => {
  const server = net.createServer((client) => {
    client.once('data', (d) => {
      client.write(Buffer.from([5, 0]));   // no-auth only, even though auth was offered: a downgrade
      client.once('data', () => client.destroy());
    });
    client.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    await assert.rejects(socksConnect({ host: '127.0.0.1', port }, 'example.test', 80, { user: 'foldbase', pass: 'x', timeoutMs: 3000 }), /will not sign Foldbase in alone/, 'fail closed, nothing sent where it would share a circuit');
  } finally { await new Promise((r) => server.close(r)); }
});

test('4. no credential, no connection: the handshake is refused before a byte of destination', async () => {
  const s = await socksStandin(); try {
    await assert.rejects(socksConnect({ host: '127.0.0.1', port: s.port }, 'example.test', 80, { user: '', pass: '', timeoutMs: 3000 }), /no SOCKS sign-in/, 'unsigned handshakes are not made');
    assert.equal(s.asked.length, 0, 'and the destination was never sent');
  } finally { await s.close(); }
});
