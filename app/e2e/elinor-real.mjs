// elinor-real.mjs: AI Chat's own bridge (elinor-chat.mjs) against a real Elinor: a note answered from, deleted, asked again; then ten ordinary messages with notes in the space. Each is timed with the machine's load beside it.
// It talks, so it is only ever run on a throwaway copy of an install (its own log and dictionary door, already running): ELINOR_TEST_HOME=<copy> node app/e2e/elinor-real.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = process.env.ELINOR_TEST_HOME && path.resolve(process.env.ELINOR_TEST_HOME);
if (!home) { console.log('skipped: set ELINOR_TEST_HOME to a throwaway copy of an Elinor install'); process.exit(0); }
const env = JSON.parse(fs.readFileSync(path.join(home, 'run', 'env.json'), 'utf8'));
assert.ok(env.PHAROS_HOME.startsWith(home + '/') && !env.HL_DOOR.endsWith(':11471'), 'this copy still points at the real install');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elinor-real-')); process.env.TMPDIR = tmp; delete process.env.PHAROS; delete process.env.PHAROS_MEMBERS;
const { makeElinorChat } = await import('../elinor-chat.mjs');
const chat = makeElinorChat({ find: () => ({ home, env }), waitMs: 15 * 60_000 });
const load = () => os.loadavg()[0].toFixed(0), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ask(q) {
  const t = Date.now(), r = await chat.say(q);
  console.log(`${((Date.now() - t) / 1000).toFixed(1)} s  load ${load()}  Q: ${q}\n    ${JSON.stringify(r.text).slice(0, 400)}`);
  assert.ok(r.text && r.text.trim(), 'no reply');
  return r;
}
/** ask until she is no longer "still" at it, as a person would, and say how long that was from first asking */
async function answered(q, tries = 45) { const t = Date.now(); let r; for (let i = 0; i < tries; i++) { r = await ask(q); if (!/^(I am still working|I could not finish)/.test(r.text)) break; await sleep(20_000); } console.log(`  = answered after ${((Date.now() - t) / 1000).toFixed(0)} s  load ${load()}`); assert.ok(!/^(I am still working|I could not finish|Elinor (stopped|could not)|That took too long)/.test(r.text), `not answered: ${q}`); return r; }
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
const holding = (dir, word) => files(dir).filter((f) => { try { return fs.readFileSync(f).includes(word); } catch { return false; } });

const LADDER = 'Ines lent the ladder to Calloway.\nThe key to the shed is under the blue pot.', ACCORDION = 'Zorvath keeps the accordion in the attic.';
try {
  chat.newTalk(); chat.attach(LADDER); chat.attach(ACCORDION);
  const t = Date.now(); while (!chat.state().ready) await sleep(2000);
  console.log(`started in ${((Date.now() - t) / 1000).toFixed(0)} s  load ${load()}`);
  await answered('Who keeps the accordion?');
  // the accordion note is deleted: the page starts over and hands what is left
  chat.newTalk(); chat.attach(LADDER);
  let r = await answered('Who keeps the accordion?');
  assert.ok(!/From your space[\s\S]*Zorvath/.test(r.text) && !(r.cites || []).some((c) => c.quote.includes('Zorvath')), 'the deleted note is quoted');
  const left = holding(tmp, 'Zorvath');
  console.log(`files under the desk holding the deleted note's words: ${left.length ? left.map((f) => path.relative(tmp, f)).join(', ') : 'none'}`);
  assert.equal(left.length, 0);
  console.log(`files under her own log holding them: ${holding(path.join(home, 'run', 'hub'), 'Zorvath').map((f) => path.relative(home, f)).join(', ') || 'none'}`);
  // ten ordinary messages in a row: each gets an answer or a plain reason ("still looking in the library" is one)
  for (const q of ['Where is the key to the shed?', 'Good morning.', 'Ines lent the ladder to Calloway.', 'Who did Ines lend the ladder to?', 'What is 7 times 8?', 'What is a ladder?', 'Who built the pyramids?', 'Thank you.', 'Where is the key to the shed?']) await answered(q);
  console.log('ok');
} finally { chat.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(0);
