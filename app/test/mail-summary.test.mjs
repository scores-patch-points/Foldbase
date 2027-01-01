// mail-summary.mjs: a conversation is summed up by a model on this device; the newest words are kept when there are too many; an answer that is not in the
// shape asked is no answer; and nothing asks for a reply to be written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conversation, reading, sumUp, SYSTEM, SHAPE, T } from '../mail-summary.mjs';

test('the newest messages that fit are read, oldest of them first', () => {
  const parts = [{ from: 'A', words: 'x'.repeat(50) }, { from: 'B', words: 'second' }, { from: 'C', words: 'third' }];
  assert.equal(conversation(parts, 40), 'From B:\nsecond\n\nFrom C:\nthird');
  assert.ok(conversation(parts).startsWith('From A:'));
  assert.equal(conversation([{ from: 'A', words: 'y'.repeat(99) }], 20).length, 20, 'one long message is cut, never dropped');
});

test('only the shape asked for counts: a summary and a list of to-dos', () => {
  assert.deepEqual(reading('{"summary":" Ada asks. ","todos":["Say yes"," Say yes ",3,""]}'), { summary: 'Ada asks.', todos: ['Say yes'] });
  assert.equal(reading('Sure! Here is a reply you could send'), null);
  assert.equal(reading('{"summary":"x"}'), null);
});

test('it asks a model for a summary and to-dos, and never for a reply', async () => {
  const asked = [];
  const got = await sumUp({ generate: async (q) => { asked.push(q); return { text: '{"summary":"Saturday rota.","todos":["Say whether you can take Saturday"]}' }; } }, 'tiny', [{ from: 'Ada', words: 'Can you take Saturday?' }]);
  assert.deepEqual(got.todos, ['Say whether you can take Saturday']);
  assert.ok(SYSTEM.includes('Never write, draft or suggest a reply.'));
  assert.deepEqual(Object.keys(SHAPE.properties), ['summary', 'todos'], 'the shape has no place for a reply');
  assert.equal(asked[0].maxTokens, T.maxTokens);
});

test('the page asks only the model on this device, writes nothing but a to-do the person adds, and shows it on the conversation', () => {
  const page = fs.readFileSync(new URL('../people.js', import.meta.url), 'utf8');
  const part = page.slice(page.indexOf('/* ---- summed up on this device'), page.indexOf('/* ---- writing ---- */'));
  assert.ok(part.includes("import('./infer.mjs')") && part.includes('I.ollama('), 'the local runtime');
  assert.ok(!part.includes('.ask(') && !part.includes("'infer+'") && !part.includes('AgentDoor'), 'no other device is asked: the log would keep the mail');
  assert.equal((part.match(/appendQ\(|act\(/g) || []).length, 2, 'the list and its line: the only writes, both in addTodo');   // regex-ok: counting calls in our own source
  assert.ok(fs.readFileSync(new URL('../mail-talk.js', import.meta.url), 'utf8').includes('summaryCard(t)'), 'on the conversation');
  assert.ok(!part.includes('compose('), 'it never opens a reply');
});
