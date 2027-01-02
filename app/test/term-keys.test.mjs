// term-keys: a keydown reaches the shell, whatever password the terminal was given for its server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Terminal } from '../term-ui.mjs';
import { FarTerminal } from '../remote-term.mjs';

test('Enter, Tab, Escape, the arrows and Ctrl-C go to the shell, here and on a far computer', () => {
  for (const t of [new Terminal({ key: 'a-password' }), new Terminal({}), new FarTerminal({ line: {}, user: 'me', key: 'a-password' })]) {
    const sent = []; t.send = (d) => { sent.push(d); return Promise.resolve(true); };
    for (const key of ['Enter', 'Tab', 'Escape', 'ArrowUp', 'a']) assert.equal(t.key({ key }), true, key);
    assert.equal(t.key({ key: 'c', ctrlKey: true }), true); assert.equal(t.key({ key: 'c', metaKey: true }), false, 'the browser\u2019s own');
    assert.deepEqual(sent, ['\r', '\t', '\x1b', '\x1b[A', 'a', '\x03']);
  }
});
