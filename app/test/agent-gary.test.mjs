// agent-gary.test.mjs — Gary's door for the agent path: a credential is struck and a code path is not; a JSON ask in our own words is refused;
// a call with nothing in view is refused; the flags are findings, never a rewrite of the model's reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAgentDoor, SEVERITY } from '../agent-gary.mjs';

const door = makeAgentDoor();
const user = (content) => ({ role: 'user', content });

test('a credential is struck before anything is sent; a file path and code are left as they are', () => {
  const key = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  const d = door.hand([user(`Read /Users/ana/project/app.py and use ${key} to call the API`)], { material: 1, window: 8192, own: '' });
  assert.equal(d.struck, 1);
  assert.equal(d.messages[0].content.includes(key), false);
  assert.match(d.messages[0].content, /\[credential\]/);
  assert.ok(d.messages[0].content.includes('/Users/ana/project/app.py'), 'a path is not an address to strike in code');
  assert.equal(d.refused.length, 0);
  assert.ok(d.findings.some((f) => f.rule === 'no-credential' && f.severity === SEVERITY.STRIKE));
});

test('a JSON ask in the words this program wrote is refused; the same words in a user message are not checked', () => {
  const bad = door.hand([{ role: 'system', content: 'Answer with one JSON object and nothing else.' }, user('hi')], { material: 1, window: 8192, own: 'Answer with one JSON object and nothing else.' });
  assert.deepEqual(bad.refused.map((f) => f.rule), ['no-json-ask']);
  const good = door.hand([{ role: 'system', content: 'Answer with one JSON object and nothing else.' }, user('hi')], { material: 1, window: 8192, own: 'The first field of the reply chooses a tool.' });
  assert.equal(good.refused.length, 0, 'the client\'s own instructions are not this program\'s JSON ask');
  const told = door.hand([user('please reply with json')], { material: 1, window: 8192, own: '' });
  assert.equal(told.refused.length, 0);
});

test('nothing in view refuses; no material count is a gap, not a refusal; a prohibition, a repeat, a last turn that is not the user and an over-window prompt are flags', () => {
  assert.deepEqual(door.hand([user('hi')], { material: 0, window: 8192 }).refused.map((f) => f.rule), ['no-oracle-mode']);
  assert.deepEqual(door.hand([user('hi')], { window: 8192 }).refused, []);
  assert.ok(door.hand([user('hi')], { window: 8192 }).gaps.some((g) => g.type === 'no_material_view'));
  const flagged = door.hand([{ role: 'system', content: 'Do not mention the source.' }, user('a line that is long enough to count as carried'), user('a line that is long enough to count as carried'), { role: 'assistant', content: 'x' }], { material: 1, window: 50, maxTokens: 50, own: 'Do not mention the source.' });
  const rules = flagged.findings.map((f) => f.rule);
  assert.ok(rules.includes('information-not-prohibition'));
  assert.ok(rules.includes('nothing-twice'));
  assert.ok(rules.includes('question-last'));
  assert.ok(rules.includes('fits-the-window'));
  assert.equal(flagged.refused.length, 0, 'flags are not refusals');
  assert.ok(door.hand([user('hi')], { material: 1 }).gaps.some((g) => g.type === 'no_window'));
});

test('the door keeps only counts and rule names, never the prompt text', () => {
  door.drain();
  door.hand([user('a private sentence that must not be kept in the door log')], { material: 1, window: 8192, own: '' });
  const kept = JSON.stringify(door.decisions());
  assert.equal(kept.includes('private sentence'), false);
  assert.ok(kept.includes('no_window') || kept.includes('agent'));
});
