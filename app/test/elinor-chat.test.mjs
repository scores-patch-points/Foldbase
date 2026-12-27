// AI Chat's words are carried to Elinor's own chat door and her lines come back as one reply.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { makeElinorChat, replyOf, readerRoute } from '../elinor-chat.mjs';

const inst = { home: '/x', env: { HL_DOOR: 'http://127.0.0.1:1' } };
const res = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
function fake({ die = false } = {}) {
  const runs = [], said = [];
  const spawn = (bin, args) => { runs.push(args[0]); const c = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; if (args[0] === 'start.mjs') setImmediate(() => c.emit('exit', 0)); return c; };
  const get = async (url, o) => {
    if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' });
    if (url.endsWith('/say')) { if (die) throw new TypeError('terminated'); said.push(JSON.parse(o.body)); return res('{"looking":"x"}\n{"note":"You told me."}\n'); }
    return res('page');
  };
  return { runs, said, chat: makeElinorChat({ find: () => inst, spawn, get }) };
}

test('a message goes to her door and her words come back', async () => {
  const f = fake();
  assert.deepEqual(await f.chat.say('Ines lent a ladder.'), { handled: true, text: 'You told me.' });
  assert.equal(f.said[0].text, 'Ines lent a ladder.');
  assert.deepEqual(f.runs, ['chat.mjs']);
  f.chat.close();
});
test('a door that goes down is said, and started again by the next message', async () => {
  const f = fake({ die: true });
  assert.match((await f.chat.say('a')).text, /stopped/);
  await f.chat.say('b');
  assert.equal(f.runs.length, 2);
  f.chat.close();
});
test('notes sent to be read are not passed on, and no Elinor means no reader', async () => {
  const f = fake(), got = [], say = (r, code, body) => got.push([code, body]);
  const req = (method, body) => Object.assign((async function* () { yield body; })(), { method, headers: { 'content-type': 'application/json' } });
  await readerRoute(req('POST', '{"message":"a note","attached":true}'), {}, new URL('http://x/reader/api/chat'), f.chat, say);
  assert.equal(f.said.length, 0);
  await readerRoute(req('GET', ''), {}, new URL('http://x/reader/api/state'), makeElinorChat({ find: () => ({ gap: 'none', why: 'it is not on this computer' }) }), say);
  assert.equal(got[1][0], 404);
  f.chat.close();
});
test('the kinds of line her page shows are all said', () => {
  const t = replyOf([{ begin: 1 }, { text: 'Once.', para: true }, { text: 'Then.' }, { offer: { sends: 'x' } }, { answer: { text: 'A lamp.', from: 'Wiktionary' } }]);
  assert.match(t, /^Once\. Then\./); assert.match(t, /From: Wiktionary/); assert.match(t, /not in this chat yet/);
});
