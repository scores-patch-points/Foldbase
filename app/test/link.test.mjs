import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJoin, joinLink } from '../engine.mjs';
import * as A from '../vendor/pharos/access.mjs';
import { sealLink, openSealed, readPasted } from '../keys/ins-figure/link.mjs';

const k = 'a'.repeat(64), r = 'b'.repeat(64);
const invite = (over = {}) => `pharos-invite:1:${Buffer.from(JSON.stringify({ log: 'Work', seed: 'c'.repeat(64), pub: 'd'.repeat(64), writer: 'guest.*', scope: ['*'], rights: ['read', 'write'], until: null, ...over })).toString('base64url')}`;
const parts = { space: 'Work', routes: ['relay:https://eodb.prometheoid.workers.dev'], key: k, root: r, invite: invite() };

test('a share link is short and round-trips, invite included', () => {
  const link = joinLink(parts);
  assert.ok(link.startsWith('eodb-join:2:') && link.length < 280, `length ${link.length}`);
  const j = parseJoin(link);
  for (const f of ['space', 'key', 'root']) assert.equal(j[f], parts[f]);
  assert.deepEqual(j.routes, parts.routes);
  assert.deepEqual(A.parseInvite(j.invite), A.parseInvite(parts.invite));
});
test('an invite that is not the usual guest invite keeps the long form', () => {
  assert.ok(joinLink({ ...parts, invite: invite({ writer: 'friends.*' }) }).startsWith('eodb-join:1:'));
});
test('a sealed link opens only with its password', async () => {
  const link = joinLink(parts), token = await sealLink(link, 'correct horse');
  assert.ok(!token.includes(link.slice(12, 40)));
  assert.equal(await openSealed(token, 'correct horse'), link);
  await assert.rejects(openSealed(token, 'wrong horse'), /Wrong password/);
  assert.deepEqual(readPasted(`https://x.test/#pjoin=${token.slice(0, 20)}\n${token.slice(20)}`), { sealed: token });
  assert.deepEqual(readPasted(`https://x.test/#join=${link}`), { join: link });
  assert.equal(readPasted('hello'), null);
});
