// Ask: its conversations are entries like everything else, so deleting one is a retraction (the bin lists it and can bring it back) and the messages never show in the actions
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPS } from '../engine.mjs';
import { bin, restore, deadSet, actions } from '../history.mjs';
import * as Chat from '../vendor/chat/index.mjs';

let n = 0, t = 1_000_000;
const E = (op, body) => ({ id: `e${++n}`, op, body, ts: (t += 5000), writer: 'me', of: [] });
const live = (L) => { const dead = deadSet(L), S = {}; for (const e of L) if (!dead.has(e.id) && e.op !== 'retract') Chat.foldEntry(S, e); return S; };

test('the chat entry kinds are in the engine\'s vocabulary', () => {
  assert.deepEqual(OPS['chat+'], ['chat', 'INS·Figure']); assert.deepEqual(OPS['chatmsg+'], ['chatmsg', 'INS·Figure']); assert.equal(OPS['chat='][0], 'chat-set');
});
test('a conversation read back from the log keeps its messages in order', () => {
  const L = [Chat.chatEntry({ id: 'c101', title: 'pets' }), Chat.msgEntry('c101', 'm102', { role: 'user', text: "what's the name of my pet?" }), Chat.msgEntry('c101', 'm103', { role: 'sys', text: 'Harold [doc:d101]', cites: ['doc:d101'] })].map((e) => E(e.op, e.body));
  assert.deepEqual(live(L).chats[0].msgs.map((m) => m.text), ["what's the name of my pet?", 'Harold [doc:d101]']);
});
test('deleting a conversation is a retraction: in the bin, back on restore, and its messages stay out of the actions', () => {
  const c = E('chat+', { id: 'c1', title: 'pets', projectId: null, parentId: null }), m = E('chatmsg+', { chat: 'c1', id: 'm2', role: 'user', text: 'hi' }), del = E('retract', { of: c.id });
  const L = [c, m, del];
  assert.equal((live(L).chats || []).length, 0, 'a deleted conversation is not folded');
  const b = bin(L); assert.equal(b.length, 1); assert.equal(b[0].kind, 'conversation'); assert.equal(b[0].name, 'pets');
  const r = restore(b[0]), back = [...L, E(r.op, r.body)];
  assert.equal(live(back).chats[0].msgs.length, 1, 'restored with its messages');
  assert.ok(!actions([c, m]).some((a) => /hi/.test(JSON.stringify(a))), 'a message is not an action');
});
