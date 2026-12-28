// The rule that stored data does not go to an AI off the person's devices (app/ai-doors.mjs): on now, for everyone.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onDevice, mayCall, refuseOffDevice } from '../ai-doors.mjs';
import { ollama } from '../infer.mjs';
import { Session } from '../connect/session.mjs';
import { callTool } from '../connect/tools.mjs';
import { addFile } from '../connect/data.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doors-')); let s;
after(() => { s?.space?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('only this computer counts as on the device', () => {
  for (const u of ['http://127.0.0.1:11434', 'http://localhost:8080/v1', 'http://[::1]:1/x']) assert.ok(onDevice(u), u);
  for (const u of ['https://api.anthropic.com', 'http://192.168.1.4:11434', 'http://127.0.0.1.evil.example', 'http://localhost.evil.example', '/oc', 'nonsense']) assert.ok(!onDevice(u), u);
  assert.ok(!onDevice('/oc', 'https://foldbase.org/'));
});
test('the rule needs no switch: a model elsewhere is refused, and so is one Ollama only passes on', async () => {
  assert.ok(!mayCall('https://api.anthropic.com')); assert.throws(() => refuseOffDevice('https://api.anthropic.com'), /not sent off your devices/);
  refuseOffDevice('http://127.0.0.1:11434', { model: 'gemma2:2b' }); assert.throws(() => refuseOffDevice('http://127.0.0.1:11434', { model: 'gpt-oss:120b-cloud' }), /not on this computer/);
  assert.throws(() => ollama({ url: 'http://192.168.1.4:11434' }), /not on this computer/);
  // the one exception: the coding agent's frontier door. It is allowed only at an encrypted address, and agent-frontier.mjs refuses an
  // off-device address with no sealer and seals the folded prompt before it leaves (agent-frontier.test.mjs). Everything else stays shut.
  refuseOffDevice('https://api.anthropic.com', { sealed: true });
  assert.throws(() => refuseOffDevice('http://api.anthropic.com', { sealed: true }), /not sent off your devices/);
  assert.throws(() => refuseOffDevice('http://127.0.0.1:11434', { sealed: true, model: 'x:cloud' }), /not on this computer/);
  assert.throws(() => refuseOffDevice('https://api.anthropic.com'), /not sent off your devices/);
  const asked = [], o = ollama({ fetch: async (u) => { asked.push(u); return { ok: true, json: async () => (u.endsWith('/api/tags') ? { models: [{ name: 'here:1b' }, { name: 'far:1b', remote_host: 'https://ollama.example' }, { name: 'x:cloud' }] } : { capabilities: ['completion'] }) }; } });
  assert.deepEqual(await o.models(), ['here:1b']); asked.length = 0; await assert.rejects(o.generate({ model: 'x:cloud', prompt: 'Ada' })); assert.equal(asked.length, 0);
});
test('the page asks every model through these doors and writes each question down first', () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const body = (name) => page.slice(page.indexOf(`async function ${name}(`), page.indexOf('\nasync function ', page.indexOf(`async function ${name}(`) + 10));
  for (const [f, sends] of [['askModel', 'fetch('], ['askAgent', 'window.Agent.run(']]) { const b = body(f); assert.ok(b.indexOf('refuseOffDevice') > 0 && b.indexOf('refuseOffDevice') < b.indexOf('aiNoted(') && b.indexOf('aiNoted(') < b.indexOf(sends), f); }
  assert.ok(page.includes('recordAsks(r=>aiNoted(r.door,r.agent))')); assert.ok(page.includes("aiNoted('opencode','OpenCode');return O.chat("));
  const agent = body('askAgent');
  assert.ok(agent.includes('window.AgentFrontier.frontierFetch(') && agent.includes('sealed:frontier'), 'the agent path goes through the frontier door, which seals an off-device prompt');
  assert.ok(agent.indexOf('AgentFrontier.frontierFetch(') < agent.indexOf('window.Agent.run('));
});
test('a model asked by an automation, a mail summary or a node: written down first, and not asked if it cannot be', async (t) => {
  const { noted, openaiCompatible } = await import('../infer.mjs'), { runAutomation } = await import('../automation.mjs');
  t.after(() => recordAsks((r) => ASKED.push(r)));
  let sent = 0; const f = async () => { sent++; return { ok: true, json: async () => ({ message: { content: 'x' }, choices: [{ message: { content: 'x' } }] }) }; };
  const ways = [() => ollama({ fetch: f }).generate({ model: 'm:1', prompt: 'Ada' }), () => openaiCompatible({ fetch: f }).generate({ model: 'm:1', prompt: 'Ada' }), () => noted('automation', 'm:1')];
  ASKED.length = 0; for (const w of ways) await w(); assert.equal(ASKED.length, 3); assert.equal(sent, 2); assert.ok(!JSON.stringify(ASKED).includes('Ada'));
  for (const bad of [null, () => { throw new Error('disk full'); }]) { recordAsks(bad); for (const w of ways) await assert.rejects(w, (e) => e.code === 'NO_RECORD'); }
  assert.equal(sent, 2);
  const run = await runAutomation({ nodes: [{ id: 'n', type: 'model', fields: { prompt: 'Ada' } }], edges: [] }, { askModel: async () => { sent++; return 'x'; } }); assert.equal(sent, 2, JSON.stringify(run));
});
test('with no lease written, a gated assistant gets no free text and no files', async () => {
  s = new Session({ dir, passphrase: 'p', write: true, syncMs: 3_600_000 }); await s._open({ isNew: true });
  await addFile(s.space, { name: 'ada-medical.txt', bytes: new TextEncoder().encode('Ada has a condition') });
  s.o.gated = true;
  const seen = JSON.stringify(await callTool(s, 'space_overview'));
  assert.ok(seen.includes('gated') && !/Ada|medical|condition/.test(seen), seen);
  for (const tool of ['search', 'list_files']) await assert.rejects(callTool(s, tool, { query: 'Ada' }));
});
test('the page hands each row to the record on this computer once, waits when it is locked, and never from another address', async () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), from = page.indexOf('let AI_TELL=0;'), src = page.slice(from, page.indexOf('async function journalTick()', from));
  const make = (hostname, status) => { const kept = new Map([['foldbase-ai-rows', JSON.stringify([{ id: 'q', door: 'chat' }])]]), sent = []; const aiTell = new Function('FRAMED', 'window', 'location', 'acctEngine', 'EODB_AI_LOG', 'AI_ROWS', 'localStorage', 'fetch', `${src};return aiTell;`)(null, {}, { hostname }, () => ({ view: () => [] }), () => [{ id: 'l', door: 'agent' }], 'foldbase-ai-rows', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }, async (u, o) => { sent.push(JSON.parse(o.body).rows.map((r) => r.id)); return { ok: status === 200, status }; }); return { aiTell, sent }; };
  const here = make('127.0.0.1', 200); await here.aiTell(); await here.aiTell(); assert.deepEqual(here.sent, [['l', 'q']]);
  const shut = make('localhost', 503); await shut.aiTell(); await shut.aiTell(); assert.equal(shut.sent.length, 1);
  const away = make('foldbase.org', 200); await away.aiTell(); assert.equal(away.sent.length, 0);
});
