// hyphae/agent.mjs is one door onto three modules and adds nothing of its own: every name it offers is the very same export (===), so there is one copy of each piece (DRY).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as door from '../hyphae/agent.mjs';
import * as lease from '../keys/def-pattern/agent-lease.mjs';
import * as gate from '../keys/seg-ground/agent-gate.mjs';
import * as seal from '../keys/ins-figure/agent-seal.mjs';

test('every name the door offers is the original module\'s own export, not a copy', () => {
  const sources = [lease, gate, seal];
  assert.ok(Object.keys(door).length >= 18);
  for (const [name, value] of Object.entries(door)) assert.ok(sources.some((m) => m[name] === value), `${name} is not the same export as in its module`);
});
test('and the door leaves out nothing the three modules export that an agent caller needs (the lease, gate and seal verbs)', () => {
  for (const name of ['grant', 'revoke', 'check', 'makeGate', 'gateFs', 'sealed', 'sealBytes', 'openBytes', 'WITHHELD']) assert.ok(name in door, `${name} missing`);
});
