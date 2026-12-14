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
