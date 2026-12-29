// fold-web: foldcode in a browser tab. A stand-in model maker: what leaves is sealed, and what comes back lands on the real values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, compose, perform, zip, providerFor, listModels } from '../fold-web/core.mjs';

const KEY = 'sk-ant-api03-' + 'Q7x'.repeat(30);
const sealKey = new Uint8Array(32).fill(3);
const reply = (j, ok = true) => ({ ok, status: ok ? 200 : 401, json: async () => j });

test('a key is known by its maker, and a wrong one is refused with the maker’s words', async () => {
  assert.deepEqual(['sk-ant-x', 'sk-or-x', 'sk-proj-x', 'hello'].map(providerFor), ['anthropic', 'openrouter', 'openai', null]);
  await assert.rejects(listModels({ provider: 'anthropic', key: KEY, fetchImpl: async () => reply({ error: { message: 'invalid x-api-key' } }, false) }), /invalid x-api-key/);
});

for (const provider of ['anthropic', 'openai']) {
  test(`an ask is done step by step with ${provider}: the secret never leaves and the written file holds it`, async () => {
    const files = { 'config.js': `export const token = "${KEY}";\n`, 'mail.js': 'const to = "ana@example.org";\n' };
    const sent = [];
    const fetchImpl = async (url, init) => {
      sent.push({ url, ...init });
      const prompt = JSON.parse(init.body).messages.at(-1).content;
      const standIn = prompt.match(/⟦apikey\.[0-9a-f]{8}⟧/)[0];   // regex-ok: our own stand-in
      const call = sent.length === 1 ? { name: 'write_file', input: { path: 'copy.js', content: `export const t = "${standIn}";\n` } } : null;
      if (provider === 'anthropic') return reply({ stop_reason: call ? 'tool_use' : 'end_turn', content: call ? [{ type: 'tool_use', ...call }] : [{ type: 'text', text: 'done' }] });
      return reply({ choices: [{ finish_reason: call ? 'tool_calls' : 'stop', message: call ? { tool_calls: [{ function: { name: call.name, arguments: JSON.stringify(call.input) } }] } : { content: 'done' } }] });
    };
    const events = [];
    assert.equal(await run({ files, text: 'copy the token', provider, key: KEY, model: 'm', sealKey, fetchImpl, onEvent: (e) => events.push(e) }), 'done');
    assert.equal(files['copy.js'], `export const t = "${KEY}";\n`);
    for (const s of sent) assert.ok(!s.body.includes(KEY) && !s.body.includes('ana@example.org'), 'nothing secret in the body');
    assert.ok(JSON.parse(sent[1].body).messages.at(-1).content.includes('LATEST RESULTS'));
    assert.equal(sent.length, 2);
    assert.deepEqual(events.map((e) => e.type), ['step', 'say']);
  });
}

test('an answer cut short runs nothing', async () => {
  const files = {};
  const fetchImpl = async () => reply({ stop_reason: 'max_tokens', content: [{ type: 'tool_use', name: 'write_file', input: { path: 'a', content: 'x' } }] });
  await assert.rejects(run({ files, text: 'go', provider: 'anthropic', key: KEY, model: 'm', sealKey, fetchImpl }), /stopped early/);
  assert.deepEqual(files, {});
});

test('a call that leaves the project, names no real stand-in, or matches twice is refused', () => {
  const files = { 'a.js': 'x x' };
  assert.throws(() => perform(files, 'write_file', { path: '../x', content: '' }), /inside the project/);
  assert.throws(() => perform(files, 'write_file', { path: '__proto__', content: '' }), /inside the project/);
  assert.throws(() => perform(files, 'write_file', { path: 'b', content: '⟦secret.00000000⟧' }), /does not exist/);
  assert.throws(() => perform(files, 'edit_file', { path: 'a.js', old: 'x', new: 'y' }), /2 times/);
  assert.throws(() => perform(files, 'run', { path: 'a.js' }), /no such tool/);
  assert.deepEqual(files, { 'a.js': 'x x' });
});

test('a project too large to give whole is surfed: the file the ask names is whole, the rest outlined, the ask last', () => {
  const files = { 'price.js': 'export function shippingCost(total) { return total > 50 ? 0 : 5; }\n' };
  for (let i = 0; i < 40; i++) files[`other${i}.js`] = `export const thing${i} = ${i};\n`.repeat(20);
  const p = compose({ files, ask: 'change shippingCost', room: 2000 });
  assert.ok(p.includes('return total > 50 ? 0 : 5;') && p.length < 8000);
  assert.ok(p.endsWith('THE ASK\nchange shippingCost'));
});

test('the download is a zip another program reads', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-')), 'p.zip');
  fs.writeFileSync(file, zip({ 'index.html': '<h1>é</h1>', 'js/a.js': '1' }));
  try { execFileSync('unzip', ['-t', file]); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  assert.equal(execFileSync('unzip', ['-p', file, 'index.html']).toString(), '<h1>é</h1>');
});
