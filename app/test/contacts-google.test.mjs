// contacts-google.test.mjs: Google contacts brought in and kept up to date (contacts-google.mjs), read through the stand-in for Google.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pull, plan, fromPeople, peoplePath } from '../contacts-google.mjs';

const person = (id, name, email, phone) => ({ resourceName: `people/${id}`, names: [{ displayName: name }], ...(email ? { emailAddresses: [{ value: email }] } : {}), ...(phone ? { phoneNumbers: [{ value: phone }] } : {}) });
const shown = (c, more = {}) => ({ eid: `e-${c.id}`, pending: true, ...c, ...more });
const kept = (r) => [...r.add, ...r.change].map((c) => shown(c));

test('every page is read, and half a list is never acted on', async () => {
  const pages = { '': { status: 200, body: { connections: [person(1, 'Ana', 'Ana@x.org')], nextPageToken: 'two' } }, two: { status: 200, body: { connections: [person(2, 'Bo', '', '+1 615 555 0100'), { resourceName: 'people/3' }] } } };
  const got = await pull(async (t) => pages[t]);
  assert.deepEqual(got.map((c) => [c.gid, c.name]), [['people/1', 'Ana'], ['people/2', 'Bo']], 'one with nothing in it is left out');
  assert.equal(got[0].emails[0], 'ana@x.org');
  await assert.rejects(pull(async (t) => (t ? { status: 500, body: {} } : pages[''])), /could not be read/);
  await assert.rejects(pull(async () => ({ status: 401, body: {} })), { code: 'signed-out' });
});

test('the only thing asked of Google is a page of the list', () => {
  assert.match(peoplePath(), /^\/v1\/people\/me\/connections\?pageSize=1000&personFields=/);
  assert.match(peoplePath('a b&x=1'), /pageToken=a%20b%26x%3D1$/);
  for (const bad of [5, {}, ['a'], null, 'x'.repeat(3000)]) assert.equal(peoplePath(bad), null);
});

test('added once, changed when Google changes it, removed when Google deletes it', () => {
  const first = [person(1, 'Ana', 'ana@x.org'), person(2, 'Bo', 'bo@x.org')].map(fromPeople), a = plan([], first);
  assert.deepEqual([a.add.length, a.change.length, a.drop.length], [2, 0, 0]);
  assert.equal(a.add[0].id, 'ctg-1', 'the same id on every device, so two devices do not make two');
  const have = kept(a), again = plan(have, first);
  assert.deepEqual([again.add.length, again.change.length, again.drop.length], [0, 0, 0]);
  const later = plan(have, [fromPeople(person(1, 'Ana Ruiz', 'ana@new.org'))]);
  assert.deepEqual(later.change.map((c) => [c.name, c.emails]), [['Ana Ruiz', ['ana@new.org']]]);
  assert.deepEqual(later.drop.map((c) => c.name), ['Bo']);
});

test('one already kept here is joined, not doubled, loses nothing, and stays when Google deletes it', () => {
  const have = [shown({ id: 'ct1', name: 'Ana', emails: ['ana@x.org'], phones: ['615 555 0100'], acct: 'here' })];
  const r = plan(have, [fromPeople(person(9, 'Ana Ruiz', 'ana@work.org', '+1 615 555 0100'))]);
  assert.equal(r.add.length, 0);
  const [c] = r.change; assert.deepEqual([c.id, c.name, c.gid, c.adopted, c.emails], ['ct1', 'Ana', 'people/9', true, ['ana@x.org', 'ana@work.org']]);
  const gone = plan([shown(c)], []);
  assert.equal(gone.drop.length, 0);
  assert.deepEqual(gone.change.map((x) => [x.id, x.gid, x.acct, x.emails.length]), [['ct1', '', 'here', 2]]);
});

test('one already here from a mail account is left alone', () => {
  const r = plan([{ eid: 'e', id: 'm1', name: 'Ana', emails: ['ana@x.org'] }], [fromPeople(person(1, 'Ana', 'ana@x.org'))]);
  assert.deepEqual([r.add.length, r.change.length, r.drop.length], [0, 0, 0]);
});
