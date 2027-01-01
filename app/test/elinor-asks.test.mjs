// A question is known by what it was heard as: a person's own notes are asked in any language, and a telling asks them nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asks } from '../elinor/chat/gate.mjs';

test('what was heard as a question asks, with or without marks for its language', () => {
  assert.equal(asks({ language: 'spa', said: [{ act: 'question' }] }), true);
  assert.equal(asks({ language: 'deu', said: [{ act: 'statement', asserted: true }, { act: 'question' }] }), true);
  assert.equal(asks({ language: 'spa', said: [{ act: 'statement', asserted: true }] }), false);
  assert.equal(asks({ language: 'und', said: [] }), false);
});
