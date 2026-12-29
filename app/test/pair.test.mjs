import test from 'node:test';
import assert from 'node:assert/strict';
import { server } from '../serve.mjs';
import { offerCode, takeCode, readPasted } from '../keys/ins-figure/link.mjs';

test('a pairing code hands the link over once, and the relay never sees it in the clear', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, link = 'eodb-join:2:' + 'A'.repeat(250);
  try {
    const code = await offerCode(link, base);
    assert.equal(code.length, 22);
    assert.deepEqual(readPasted(`${base}/#p=${code}`), { code });
    assert.equal(await takeCode(code, base), link);
    await assert.rejects(takeCode(code, base), /already used/);
    assert.equal((await fetch(`${base}/o`)).status, 401, 'nothing is listed without a pass');
    const listed = await (await fetch(`${base}/o`, { headers: { 'x-relay-pass': 'ab'.repeat(32) } })).json();
    assert.deepEqual(listed, [], 'pairing drops are never listed');
  } finally { server.closeAllConnections(); server.close(); }
});

test('a code goes by several relays: a dead or hanging one stops nothing, and none at all is said', async () => {
  const { startRelay } = await import('../relay.mjs'), http = await import('node:http');
  const a = await startRelay({ port: 0 }), b = await startRelay({ port: 0 }), hang = http.createServer(() => {}), dead = 'http://127.0.0.1:1';
  await new Promise((r) => hang.listen(0, '127.0.0.1', r)); const stuck = `http://127.0.0.1:${hang.address().port}`;
  try {
    const code = await offerCode('the invite', [dead, stuck, a.url, b.url]);
    assert.equal(await takeCode(code, [dead, stuck, b.url]), 'the invite', 'the first two are no help, the fourth is');
    const second = await offerCode('again', [a.url, b.url]);
    assert.equal(await takeCode(second, [a.url, b.url]), 'again');
    await assert.rejects(takeCode(second, [a.url, b.url]), /already used/, 'both copies went with the first collection');
    await assert.rejects(offerCode('x', [dead]), Error);
    await assert.rejects(takeCode(code, [dead]), /No relay could be reached/);
  } finally { await a.close(); await b.close(); hang.closeAllConnections(); hang.close(); }
});
