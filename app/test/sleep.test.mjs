// sleep.mjs: the consolidation pass. From the experience log it induces lessons (a concept's control,
// once it was seen twice or on two sites), keeps the strongest control for a concept, writes the
// losers back as rejected, and rejects everywhere a control that never worked. Counts, not weights:
// every confirmation adds one, and nothing is deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { experiences, induce, sleep } from '../schoolyard/sleep.mjs';
import { loadHints } from '../../desktop/drive-agent.cjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sleep-')), 'log.jsonl');
const line = (o) => JSON.stringify(o) + '\n';

test('one sighting is not a lesson; two, or two sites, is', () => {
  const once = experiences([{ goal: 'a.example :: File upload', concept: 'file-upload', control: { text: 'Upload file' } }]);
  assert.deepEqual(induce(once), []);
  const twice = experiences([
    { goal: 'a.example :: File upload', concept: 'file-upload', control: { text: 'Upload file' } },
    { goal: 'b.example :: File upload', concept: 'file-upload', control: { text: 'Upload file' } },
  ]);
  const [l] = induce(twice);
  assert.equal(l.kind, 'lesson'); assert.equal(l.concept, 'file-upload'); assert.deepEqual(l.control, { text: 'Upload file' }); assert.deepEqual(l.sites.sort(), ['a.example', 'b.example']);
});

test('a concept leads with its strongest control, and one that also worked is not rejected', () => {
  const exp = experiences([
    { goal: 'a :: File upload', concept: 'file-upload', control: { text: 'Upload file' } },
    { goal: 'a :: File upload', concept: 'file-upload', control: { text: 'Upload file' } },
    { goal: 'a :: File upload', concept: 'file-upload', control: { text: 'Upload folder' } },
  ]);
  const out = induce(exp);
  assert.deepEqual(out.map((x) => [x.kind, x.control.text]), [['lesson', 'Upload file']]);
});

test('a control rejected twice with nothing to show for it is rejected for the concept everywhere', () => {
  const exp = experiences([
    { goal: 'a :: open chat', concept: 'open-chat', control: { text: 'Work' }, rejected: true },
    { goal: 'b :: open chat', concept: 'open-chat', control: { text: 'Work' }, rejected: true },
  ]);
  assert.deepEqual(induce(exp).map((x) => [x.kind, x.control.text]), [['reject', 'Work']]);
});

test('sleep writes its lessons into the same log, and the agent reads them as concept hints', () => {
  const f = file();
  fs.writeFileSync(f, line({ goal: 'a.example :: File upload', concept: 'file-upload', control: { text: 'Upload file' } }) + line({ goal: 'b.example :: File upload', concept: 'file-upload', control: { text: 'Upload file' } }));
  const r = sleep(f);
  assert.equal(r.lessons.length, 1);
  const hints = loadHints(f, fs);
  assert.deepEqual(hints.get('file-upload'), { text: 'Upload file' }, 'the lesson is the concept level of what it learned');
  const again = sleep(f);
  assert.equal(again.lessons.length, 1, 'a second sleep finds it again - strength counts, nothing is lost');
  assert.equal(again.lessons[0].strength, r.lessons[0].strength, 'sleeping twice does not make a lesson stronger: only experience does');
});

test('a sleep with nothing new to sleep on writes nothing; new experience of one concept writes that concept only, and what the agent knows is the same either way', () => {
  const f = file(), up = (s, t = 'Upload file') => line({ goal: `${s} :: File upload`, concept: 'file-upload', control: { text: t } }), no = (s) => line({ goal: `${s} :: open chat`, concept: 'open-chat', control: { text: 'Work' }, rejected: true });
  fs.writeFileSync(f, up('a') + up('b') + no('a') + no('b'));
  const first = sleep(f), size = fs.statSync(f).size, knew = JSON.stringify([...loadHints(f, fs)]); assert.equal(first.wrote, 2);
  for (let i = 0; i < 20; i++) assert.equal(sleep(f).wrote, 0); assert.equal(fs.statSync(f).size, size); assert.equal(JSON.stringify([...loadHints(f, fs)]), knew);
  fs.appendFileSync(f, up('c')); const next = sleep(f); assert.equal(next.wrote, 1); assert.equal(next.lessons[0].strength, 6);
  fs.appendFileSync(f, up('a', 'Завантажити файл').repeat(4)); const turned = sleep(f); assert.equal(turned.lessons[0].control.text, 'Завантажити файл', 'a stronger control still takes the lead'); assert.equal(turned.wrote, 1); assert.equal(sleep(f).wrote, 0);
});
