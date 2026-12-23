// The "Beside you" invitation is a device link too: ten minutes to get in, and in until removed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { readInvite } from '../keys/ins-figure/beside.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const RealDate = Date; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [], relays = [];
const open = async (extra = {}) => { const s = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, ...extra }); opened.push(s); return s; };
after(() => { setTimeout(() => process.exit(process.exitCode || 0), 500).unref(); for (const s of opened) s.close(); for (const r of relays) r.close(); globalThis.Date = RealDate; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, spaces, label) => { const t = RealDate.now(); for (;;) { if (what()) return; if (RealDate.now() - t > 15000) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); } };
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);

test('a device added beside another, with a relay both can reach, stays in after the ten minutes', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const A = await open(); say(A, 'before');
  const shown = await A.besideStart({ routes: [`relay:${relay.url}`] });
  let said; const code = new Promise((r) => { said = r; });
  const joining = open({ join: readInvite(shown.code).link, beside: { text: shown.code, shown: said, tries: 40 } });
  await shown.reply(await code);
  let O; joining.then((x) => { O = x; });
  await until(() => O, [A], 'the new device opens');
  await until(() => A.devices().some((d) => d.pub === O.devicePub && d.ready), [A, O], 'the new device is in');
  offset = 11 * 60e3;
  await A.sweepLeases();
  say(O, 'from the device'); say(A, 'from the founder');
  await until(() => counts(A, 'from the device') && counts(O, 'from the founder'), [O, A], 'both ways after the ten minutes');
  assert.equal(O.report().share.removed, false);
  assert.ok(A.devices().some((d) => d.pub === O.devicePub && !d.mirror));
});
