// agent-fold.mjs: what a model is given for one step of an agent's work. Pure: no space, no model. These hold what the fold is for (the transcript is not
// stacked into the context), what it must never do (cut or alter the person's words or their code without saying), and the shape a reply is held to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldTurn, readTranscript, filesAfter, unnumber, stepKind, answerShape, readReply, withoutRepeats, F } from '../agent-fold.mjs';

const TOOLS = [
  { type: 'function', function: { name: 'read', description: 'Read a file. More words about it.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'which' }, offset: { type: 'integer' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'edit', description: 'Edit a file.', parameters: { type: 'object', properties: { path: { type: 'string' }, oldString: { type: 'string' }, newString: { type: 'string' } }, required: ['path', 'oldString', 'newString'] } } },
  { type: 'function', function: { name: 'shell', description: 'Run a command.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
];
let n = 0;
/** one tool call and its result, as an OpenAI-style client sends them */
const call = (name, args, result) => { const id = `c${++n}`; return [{ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, { role: 'tool', tool_call_id: id, content: result }]; };
const all = (f) => f.messages.map((m) => m.content).join('\n');
const sys = (f) => (f.messages[0].role === 'system' ? f.messages[0].content : '');
const user = (content) => ({ role: 'user', content });

test('a first ask: instructions, the tools named with their arguments, how to answer, and the ask last and verbatim', () => {
  const f = foldTurn({ messages: [{ role: 'system', content: 'You are a coding agent.' }, user('Say  what  is in   notes')], tools: TOOLS, window: 32768 });
  assert.deepEqual(f.messages.map((m) => m.role), ['system', 'user']);
  assert.equal(f.messages.at(-1).content, 'Say  what  is in   notes', 'verbatim, double spaces and all');
  assert.match(sys(f), /You are a coding agent\./);
  assert.match(sys(f), /- read\(path, offset\?\): Read a file\.\n- edit\(path, oldString, newString\)/);
  assert.deepEqual(f.toolNames, ['read', 'edit', 'shell']);
});

test('with no tools it is an ordinary chat: no schema, and only the recent exchange is sent again', () => {
  const messages = [];
  for (let i = 1; i <= 6; i++) messages.push(user(`question number ${i}`), { role: 'assistant', content: `answer number ${i}` });
  messages.push(user('the last question'));
  const f = foldTurn({ messages, window: 8192 });
  assert.equal(f.format, null);
  assert.equal(f.messages.at(-1).content, 'the last question');
  assert.ok(!all(f).includes('answer number 2'), 'an old exchange is not resent');
  assert.match(all(f), /answer number 6/);
  assert.match(sys(f), /question number 1/, 'what the conversation began as is kept as its topic');
});

test('the newest result is given in full where it happened, and that file is not given a second time', () => {
  const body = 'export function add(a, b) {\n  return a - b;\n}';
  const f = foldTurn({ messages: [user('Fix add in math.js'), ...call('read', { path: 'math.js' }, `Read file math.js, lines 1-3\n1: export function add(a, b) {\n2:   return a - b;\n3: }`)], tools: TOOLS, window: 32768 });
  const last = f.messages.at(-1).content;
  assert.ok(last.includes(`Result of read math.js:\n${body}`), 'the file as it is, the line numbers off, its indentation kept');
  assert.ok(last.includes('You were asked: Fix add in math.js'), 'the ask is never out of sight');
  assert.equal(all(f).split('return a - b;').length - 1, 1, 'once');
  assert.equal(f.messages.at(-2).content, '{"tool":"read","arguments":{"path":"math.js"}}', 'the call as a turn, in the shape a reply takes');
});

test('the transcript is not stacked: more steps add no file contents, and nothing passes the window', () => {
  const build = (steps, files) => {
    const messages = [user('Look through the modules')];
    for (let i = 0; i < steps; i++) messages.push(...call('read', { path: `mod${i % files}.js` }, `export const value${i % files} = ${i % files};\n// ${'filler '.repeat(400)}`));
    return foldTurn({ messages, tools: TOOLS, window: 8192 });
  };
  const room = (8192 - 2048) * F.charsPerToken;
  // the same five files read over and over: ten times the transcript, the same prompt
  const few = build(5, 5), often = build(50, 5);
  assert.ok(often.report.received > 8 * few.report.received, 'control: the transcript grew');
  assert.ok(often.report.sent < 1.25 * few.report.sent, `what is sent did not: ${few.report.sent} -> ${often.report.sent}`);
  // a new file every time: each older one costs a line (its name), not its contents, and the window holds
  const many = build(50, 50), more = build(200, 200);
  assert.ok((many.report.sent - few.report.sent) / 45 < 60, `about a line a file: ${few.report.sent} -> ${many.report.sent}`);
  assert.ok(more.report.sent <= room + 400, `and never past the window: ${more.report.sent} of ${room}`);
  assert.match(sys(many), /ON RECORD/);
  assert.match(sys(many), /read mod45\.js/);
  assert.ok(!sys(many).includes('read mod3.js'), 'only the last records are shown (the-fold RECORDS_IN_PROMPT)');
  assert.equal(many.report.recorded, 47, 'every step not still shown as a turn: the last five messages hold three of them');
});

test('a file is as it stands now: a later read or write replaces an earlier one, and an edit is applied', () => {
  const steps = (msgs) => readTranscript(msgs).events.filter((e) => e.type === 'step');
  const held = filesAfter(steps([
    ...call('read', { path: 'a.py' }, '1: def one():\n2:     return 1'),
    ...call('edit', { path: 'a.py', oldString: 'return 1', newString: 'return 2' }, 'Edit applied.'),
    ...call('write', { path: 'b.js', content: 'const b = 1;' }, 'Wrote b.js'),
    ...call('read', { path: 'c.js' }, 'old'), ...call('read', { path: 'c.js' }, 'new'),
    ...call('edit', { path: 'b.js', oldString: 'nothing like it', newString: 'x' }, 'Error: could not find it'),
  ]));
  assert.equal(held.get('a.py').text, 'def one():\n    return 2');
  assert.equal(held.get('c.js').text, 'new');
  assert.equal(held.get('b.js').text, 'const b = 1;', 'an edit that did not match changes nothing held');
  assert.match(held.get('b.js').note, /Read it again/);
});

test('files that do not bear on the task are named, not sent', () => {
  const big = (name) => `export function ${name}() {\n${'  // padding\n'.repeat(300)}}`;
  const messages = [user('Change shipping_cost in shipping.js'), ...call('read', { path: 'unrelated.js' }, big('zebra')), ...call('read', { path: 'shipping.js' }, big('shipping_cost')), ...call('shell', { command: 'ls' }, 'a'), ...call('shell', { command: 'pwd' }, '/w'), ...call('shell', { command: 'date' }, 'today')];
  const f = foldTurn({ messages, tools: TOOLS, window: 8192 });
  assert.ok(f.report.inFull.includes('shipping.js'), 'the named file is in full');
  assert.ok(f.report.named.includes('unrelated.js'), 'the other is only named');
  assert.ok(sys(f).includes('- unrelated.js'));
});

test('a call repeated with the same result is there once, and says how often; a changed result is kept', () => {
  const same = [user('read it'), ...call('read', { path: 'h.txt' }, 'hi'), ...call('read', { path: 'h.txt' }, 'hi'), ...call('read', { path: 'h.txt' }, 'hi')];
  const f = foldTurn({ messages: same, tools: TOOLS, window: 8192 });
  assert.equal(f.report.repeated, 2);
  assert.deepEqual(f.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
  assert.match(f.messages.at(-1).content, /Asked 3 times now/);
  const changed = withoutRepeats(readTranscript([...call('shell', { command: 'test' }, 'fail'), ...call('shell', { command: 'test' }, 'pass')]).events);
  assert.equal(changed.length, 2);
});

test('a result or instructions too large for the window say what is not shown; the ask itself is never cut', () => {
  const f = foldTurn({ messages: [user('run it'), ...call('shell', { command: 'make' }, `START ${'x'.repeat(40_000)} END`)], tools: TOOLS, window: 8192 });
  assert.match(f.messages.at(-1).content, /characters not shown/);
  assert.match(f.messages.at(-1).content, /START/);
  assert.match(f.messages.at(-1).content, /END/);
  const long = foldTurn({ messages: [{ role: 'system', content: `FIRST PARA\n\n${'middle words\n\n'.repeat(3000)}LAST PARA` }, user('hi')], window: 8192 });
  assert.match(sys(long), /FIRST PARA/);
  assert.match(sys(long), /LAST PARA/);
  assert.match(sys(long), /characters of these instructions are left out/);
  assert.equal(long.report.left.length, 1);
  const file = foldTurn({ messages: [user('read'), ...call('read', { path: 'big.js' }, 'y'.repeat(60_000))], tools: TOOLS, window: 8192 });
  assert.match(file.messages.at(-1).content, /too large for this model's window\. Read a part of it/);
  assert.throws(() => foldTurn({ messages: [user('z'.repeat(50_000))], window: 8192 }), (e) => e.code === 'TOO_LONG');
});

test('the shape of a reply: the choice comes first, words last, and tool choice is honoured', () => {
  const s = answerShape(TOOLS);
  assert.deepEqual(s.anyOf.map((b) => b.properties.tool.const), ['read', 'edit', 'shell', 'reply']);
  for (const b of s.anyOf) assert.equal(Object.keys(b.properties)[0], 'tool', 'a runtime writes fields in this order');
  assert.deepEqual(Object.keys(s.anyOf[1].properties.arguments.properties), ['path', 'oldString', 'newString']);
  assert.equal(s.anyOf[0].properties.arguments.properties.path.description, undefined, 'the words about an argument are not part of its shape');
  assert.ok(answerShape(TOOLS, { limit: 100 }).properties.tool.enum.includes('shell'), 'too many tools for one request: one flat shape');
  const ask = [user('x')];
  assert.equal(foldTurn({ messages: ask, tools: TOOLS, toolChoice: 'none' }).format, null);
  assert.ok(!foldTurn({ messages: ask, tools: TOOLS, toolChoice: 'required' }).format.anyOf.some((b) => b.properties.tool.const === 'reply'));
  assert.deepEqual(foldTurn({ messages: ask, tools: TOOLS, toolChoice: { type: 'function', function: { name: 'read' } } }).format.anyOf.map((b) => b.properties.tool.const), ['read']);
});

test('reading a reply: a tool call, words, or whatever else was said', () => {
  const names = ['read', 'shell'];
  assert.deepEqual(readReply('{"tool":"read","arguments":{"path":"a"}}', names), { content: '', call: { name: 'read', arguments: { path: 'a' } } });
  assert.deepEqual(readReply('{"tool":"reply","text":"done"}', names), { content: 'done', call: null });
  assert.deepEqual(readReply('```json\n{"tool":"shell","arguments":{"command":"ls"}}\n```', names).call.name, 'shell');
  assert.deepEqual(readReply('just words', names), { content: 'just words', call: null });
  assert.equal(readReply('{"tool":"rm_rf","arguments":{}}', names).call, null, 'a tool nobody offered is not called');
});

test('steps are told apart by the shape of their arguments, so another agent\'s tool names fold the same way', () => {
  assert.equal(stepKind({ file_path: 'a', old_string: 'x', new_string: 'y' }).kind, 'edit');
  assert.equal(stepKind({ path: 'a', find: 'x', replace: 'y' }).kind, 'edit');
  assert.equal(stepKind({ filePath: 'a', content: 'x' }).kind, 'write');
  assert.equal(stepKind({ pattern: 'x', path: 'src' }).kind, 'search');
  assert.equal(stepKind({ command: 'ls' }).kind, 'run');
  assert.equal(stepKind({ path: 'a', offset: 10 }).kind, 'view');
  assert.equal(unnumber('     1\ta\n     2\tb').body, 'a\nb');
  assert.equal(unnumber('no numbers: here').body, 'no numbers: here');
});

test('what the person said long ago is still there, word for word; past the room, the loss is counted', () => {
  const messages = [{ role: 'user', content: 'Morning.' }, { role: 'assistant', content: 'Noted.' }, { role: 'user', content: 'Wren has the canoe.' }];
  for (let i = 0; i < 400; i++) messages.push({ role: 'assistant', content: 'Noted.' }, { role: 'user', content: `Filler sentence number ${i}.` });
  messages.push({ role: 'assistant', content: 'Noted.' }, { role: 'user', content: 'Who has the canoe?' });
  const all = (r) => r.messages.map((m) => m.content).join('\n');
  assert.ok(all(foldTurn({ messages, window: 32768 })).includes('Wren has the canoe.'));
  const tight = foldTurn({ messages, window: 4096 });
  assert.ok(!all(tight).includes('Wren has the canoe.'));
  assert.match(tight.report.left.join(), /earlier messages/);
});
