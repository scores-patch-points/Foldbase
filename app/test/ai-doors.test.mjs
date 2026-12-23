// The rule that stored data does not go to an AI off the person's devices (app/ai-doors.mjs). Staged: off until release signers are named.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onDevice, mayCall, refuseOffDevice } from '../ai-doors.mjs';
import { Session } from '../connect/session.mjs';
import { callTool } from '../connect/tools.mjs';
import { addFile } from '../connect/data.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doors-')); let s;
after(() => { s?.space?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('only this computer counts as on the device', () => {
  for (const u of ['http://127.0.0.1:11434', 'http://localhost:8080/v1', 'http://[::1]:1/x']) assert.ok(onDevice(u), u);
  for (const u of ['https://api.anthropic.com', 'http://192.168.1.4:11434', 'http://127.0.0.1.evil.example', 'http://localhost.evil.example', '/oc', 'nonsense']) assert.ok(!onDevice(u), u);
  assert.ok(!onDevice('/oc', 'https://foldbase.org/'));
});
test('staged: nothing is refused until the switch is on', () => {
  assert.ok(mayCall('https://api.anthropic.com'));
  assert.throws(() => refuseOffDevice('https://api.anthropic.com', { on: true }), /not sent off your devices/);
  refuseOffDevice('http://127.0.0.1:11434', { on: true });
});
test('with no lease written, a gated assistant gets no free text and no files', async () => {
  s = new Session({ dir, write: true, syncMs: 3_600_000 }); await s._open({ name: 'n', isNew: true });
  await addFile(s.space, { name: 'ada-medical.txt', bytes: new TextEncoder().encode('Ada has a condition') });
  s.o.gated = true;
  const seen = JSON.stringify(await callTool(s, 'space_overview'));
  assert.ok(seen.includes('gated') && !/Ada|medical|condition/.test(seen), seen);
  for (const tool of ['search', 'list_files']) await assert.rejects(callTool(s, tool, { query: 'Ada' }));
});
