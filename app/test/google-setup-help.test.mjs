// What a person is told while making their own Google app ID, and what each failure means.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as H from '../google-setup-help.mjs';

test('six steps in order, each with its link and what to do, and the page\'s address ready to copy where Google needs it', () => {
  const s = H.steps({ origin: 'https://app.example' });
  assert.deepEqual(s.map((x) => x.id), ['project', 'api', 'screen', 'scope', 'tester', 'client']);
  for (const x of s) { assert.ok(x.link.startsWith('https://console.cloud.google.com/'), x.id); assert.ok(x.title && x.do && x.open, x.id); }
  assert.equal(s.find((x) => x.id === 'client').copy, 'https://app.example'); assert.equal(s.find((x) => x.id === 'scope').copy, H.DRIVE_SCOPE);
  assert.ok(H.DRIVE_SCOPE.endsWith('drive.appdata') && H.FILE_SCOPE.endsWith('drive.file'), 'only the two narrow permissions are asked for'); assert.ok(!JSON.stringify(s).includes('auth/drive"'), 'never the whole Drive');
  assert.ok(s.find((x) => x.id === 'scope').do.includes('drive.appdata') && s.find((x) => x.id === 'scope').do.includes('drive.file'), 'both are named');
  assert.ok(s.find((x) => x.id === 'tester').do.includes('once a week'), 'the weekly sign-in is said up front');
});

test('a Google error body is read whichever shape it has', () => {
  assert.deepEqual(H.readGoogleError('{"error":{"code":403,"message":"Drive API has not been used","errors":[{"reason":"accessNotConfigured"}],"status":"PERMISSION_DENIED"}}'), { reason: 'accessNotConfigured', message: 'Drive API has not been used' });
  assert.deepEqual(H.readGoogleError({ error: 'invalid_client', error_description: 'The OAuth client was not found.' }), { reason: 'invalid_client', message: 'The OAuth client was not found.' });
  assert.deepEqual(H.readGoogleError('not json'), { reason: '', message: '' }); assert.deepEqual(H.readGoogleError(null), { reason: '', message: '' });
});

test('each failure says what happened and which step to go back to', () => {
  const origin = 'https://app.example', e = (stage, o) => H.explain({ stage, origin, ...o });
  const off = e('drive', { status: 403, body: '{"error":{"message":"Google Drive API has not been used in project 1 before or it is disabled.","errors":[{"reason":"accessNotConfigured"}]}}' });
  assert.equal(off.step, 'api'); assert.ok(off.link.includes('drive.googleapis.com')); assert.match(off.say, /switched off/);
  const scope = e('drive', { status: 403, body: '{"error":{"message":"Insufficient Permission","errors":[{"reason":"insufficientPermissions"}]}}' });
  assert.equal(scope.step, 'scope'); assert.match(scope.say, /drive\.appdata/);
  const denied = e('sign-in', { error: new Error('access_denied') }); assert.equal(denied.step, 'tester'); assert.match(denied.say, /Test users/);
  const client = e('sign-in', { error: new Error('invalid_client') }); assert.equal(client.step, 'client'); assert.match(client.say, /apps\.googleusercontent\.com/);
  const closed = e('sign-in', { error: new Error('The Google window was closed') }); assert.equal(closed.step, 'client'); assert.ok(closed.say.includes(origin) && closed.say.includes('origin_mismatch'), 'it names the exact address to add');
  const withCode = (code, message) => Object.assign(new Error(message), { code });
  assert.equal(e('sign-in', { error: withCode('access_denied', 'access_denied: Access blocked: this app has not been verified') }).step, 'tester', 'Google\'s own words say blocked, and it is still the test-user step');
  assert.equal(e('sign-in', { error: withCode('invalid_client', 'invalid_client: The OAuth client was not found.') }).step, 'client');
  assert.equal(e('sign-in', { error: new Error('The browser blocked the Google window: allow pop-ups and try again') }).step, undefined, 'a blocked window is not a step to redo');
  assert.match(e('drive', { status: 401 }).say, /did not accept/); assert.match(e('drive', { status: 500, body: '{}' }).say, /500/);
  assert.match(e('sign-in', { error: new Error('weird') }).say, /weird/); assert.match(e('sign-in', {}).say, /Try again/);
});
