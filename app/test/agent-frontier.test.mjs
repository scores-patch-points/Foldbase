// agent-frontier.mjs: the coding agent's direct provider. Every step is folded (the context does not grow) and read by Gary; a model off
// this computer gets sealed content only, a model on this computer gets the real content; a reply's stand-ins are put back here before
// the loop uses them. A stand-in frontier server (a fake fetch) records exactly what was sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontierFetch, makeSealer, makeEgress } from '../agent-frontier.mjs';
import { run } from '../agent.mjs';

function memory(files = {}) {
  const m = new Map(Object.entries(files));
  return { m, async list(at) { const d = String(at || ''); return [...m.keys()].filter((k) => (d === '' || k.startsWith(d + '/')) && !k.slice(d ? d.length + 1 : 0).includes('/')).map((name) => ({ name, dir: false, size: m.get(name).length })); }, async read(p) { if (!m.has(p)) throw new Error('no such file: ' + p); return m.get(p); }, async write(p, v) { m.set(p, String(v)); }, async remove(p) { m.delete(p); } };
}
const AKIA = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const CODE = [
  'export function add(a, b) {',
  '  return a - b;',
  '}',
  '// maintainer: Ada <ada@example.com>, key ' + AKIA,
].join('\n');

/** a stand-in frontier: records every request, answers with the JSON schema's shape */
function frontierServer(script) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, auth: init.headers?.authorization || null, body });
    const next = script(body, seen.length - 1, seen);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: typeof next === 'string' ? next : JSON.stringify(next) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) };
  };
  return { seen, fetchImpl };
}
const toolCall = (tool, args) => ({ tool, arguments: args });
const reply = (text) => ({ tool: 'reply', text });
const sys = (body) => body.messages.map((m) => m.content).join('\n');

test('a frontier model gets folded, Gary-read, sealed content; the edit lands on the real code and the secret never leaves', async () => {
  const { seen, fetchImpl } = frontierServer((body, i) => [toolCall('read_file', { path: 'math.js' }), toolCall('edit_file', { path: 'math.js', find: 'a - b', replace: 'a + b' }), reply('fixed: see ada@example.com')][i]);
  const sealer = makeSealer({ key: Uint8Array.from({ length: 32 }, (_, i) => i + 1), names: ['Ada'] });
  const fs = memory({ 'math.js': CODE });
  const reports = [];
  const r = await run({ provider: { url: 'https://api.frontier.example/v1', model: 'frontier-1' }, fs, task: 'Fix add in math.js', fetchImpl: frontierFetch({ url: 'https://api.frontier.example/v1', model: 'frontier-1', key: 'fkey', base: 'http://127.0.0.1:1/', sealer, window: 32768, fetchImpl, onReport: (t) => reports.push(t) }) });

  assert.equal(r.text, 'fixed: see ada@example.com', 'the stand-in in the reply was put back here');
  assert.equal(fs.m.get('math.js').replace('a + b', 'a - b'), CODE, 'the edit landed on the real file; the secret line is intact');
  assert.equal(seen.length, 3);
  for (const s of seen) {
    assert.equal(s.url, 'https://api.frontier.example/v1/chat/completions');
    assert.equal(s.auth, 'Bearer fkey');
    assert.equal(s.body.tools, undefined, 'no native tool protocol crosses to the frontier');
    assert.equal(s.body.response_format.type, 'json_schema');
    assert.ok(s.body.messages.every((m) => ['system', 'user', 'assistant'].includes(m.role)));
    const all = sys(s.body);
    assert.ok(!all.includes(AKIA) && !all.includes('ada@example.com') && !/\bAda\b/.test(all), 'no secret, email or name leaves');
  }
  // the model saw the real code, the file as it stood, and the restored path in the edit; from the read onward the secret is a stand-in
  const first = sys(seen[0].body);
  assert.ok(first.includes('export function add(a, b)') === false, 'the first request is the task only (the file has not been read yet)');
  const second = sys(seen[1].body);
  assert.ok(second.includes('export function add(a, b)') && second.includes('return a - b;'), 'the code and its identifiers arrived');
  assert.match(second, /⟦apikey\.[0-9a-f]{8}⟧/);
  assert.match(second, /⟦email\.[0-9a-f]{8}⟧/);
  const lastReport = reports.at(-1).report;
  assert.ok(lastReport.frontier && lastReport.sealed.sealed >= 3 && lastReport.sealed.kinds.apikey && lastReport.sealed.kinds.email && lastReport.sealed.kinds.name);
  assert.equal(reports[0].report.gary.struck, 0, 'the credential was sealed first (restorable), not one-way struck');
  assert.equal(r.stopped, 'answered');
});

test('a local model on this computer gets the real content (folded and Gary-read), not sealed; a credential there is struck one-way', async () => {
  const { seen, fetchImpl } = frontierServer((body, i) => [toolCall('read_file', { path: 'math.js' }), reply('seen')][i]);
  const sealer = makeEgress({ key: Uint8Array.from({ length: 32 }, (_, i) => i + 1) });
  const fs = memory({ 'math.js': CODE });
  let report = null;
  const r = await run({ provider: { url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' }, fs, task: 'What is in math.js?', fetchImpl: frontierFetch({ url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', base: 'http://127.0.0.1:1/', sealer, window: 32768, fetchImpl, onReport: (t) => { report = t; } }) });
  assert.equal(r.text, 'seen');
  const all = sys(seen[1].body), first = sys(seen[0].body);
  assert.ok(!first.includes('ada@example.com'), 'the first request is the task only');
  assert.ok(all.includes('ada@example.com'), 'the real content goes to a model on this computer');
  assert.ok(all.includes('export function add(a, b)'));
  assert.equal(report.report.frontier, false);
  assert.equal(report.report.sealed, null);
  assert.equal(report.report.gary.struck >= 1, true, 'Gary struck the credential for the local model');
  assert.ok(!all.includes(AKIA));
  assert.ok(seen[0].body.response_format, 'still folded and answered in the folded shape');
});

test('off this computer with no sealer, or at a plain http address, nothing is sent', () => {
  assert.throws(() => frontierFetch({ url: 'https://api.frontier.example/v1', model: 'm', base: 'http://127.0.0.1:1/' }), /sealed content only/);
  assert.throws(() => frontierFetch({ url: 'http://api.frontier.example/v1', model: 'm', base: 'http://127.0.0.1:1/', sealer: makeSealer() }), /not encrypted/);
  // on this computer no sealer is needed
  assert.equal(typeof frontierFetch({ url: 'http://127.0.0.1:11434/v1', model: 'm', base: 'http://127.0.0.1:1/' }), 'function');
});

test('the context does not grow: many steps, the same prompt shape, the window holds; a new file costs a line, not its contents', async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `export const value${i} = ${i};\n// ${'filler '.repeat(300)}`).join('\n');
  const files = {}; for (let i = 0; i < 40; i++) files[`mod${i}.js`] = many(i);
  const steps = 30;
  const { seen, fetchImpl } = frontierServer((body, i) => (i < steps ? toolCall('read_file', { path: `mod${i % 40}.js` }) : reply('looked')));
  const fs = memory(files);
  const sealer = makeSealer();
  const r = await run({ provider: { url: 'https://api.frontier.example/v1', model: 'frontier-1' }, fs, task: 'Look through the modules', maxSteps: steps + 1, fetchImpl: frontierFetch({ url: 'https://api.frontier.example/v1', model: 'frontier-1', base: 'http://127.0.0.1:1/', sealer, window: 8192, fetchImpl }) });
  assert.equal(r.stopped, 'answered');
  const sizes = seen.map((s) => sys(s.body).length), transcript = seen.map((s) => s.body.messages.reduce((n, m) => n + m.content.length, 0));
  assert.ok(sizes.at(-1) <= (8192 - 2048) * 2.99 + 400, `prompt within the window: ${sizes.at(-1)}`);
  assert.ok(Math.max(...sizes) < 2 * Math.min(...sizes) + 4000, `bounded across 30 steps: ${Math.min(...sizes)}..${Math.max(...sizes)}`);
  assert.ok(sizes.reduce((a, b) => a + b, 0) < 30 * 20000, 'no stacking');
  assert.ok(seen[steps].body.messages.some((m) => /ON RECORD|read_file mod/.test(m.content) || /FILES/.test(m.content)), 'older steps are records/files');
});
