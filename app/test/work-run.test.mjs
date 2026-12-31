// work-run.mjs: what would show it wrong: a command that reads the home folder, writes outside, or reaches the network; keys sent along; a run that never ends; a wrong exit taken for a right one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pack, unpack, place, runClosed, runKind, runKinds, holds, askRun } from '../work-run.mjs';
import { makeQueue } from '../hyphae/queue.mjs';

const ends = []; test.after(() => { for (const d of ends) fs.rmSync(d, { recursive: true, force: true }); });
const temp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'run-'))); ends.push(d); return d; }, why = await holds(), skip = why ? `not on this machine: ${why}` : false;
test('files go as one lump and come out the same; keys, settings and links stay behind, and nothing gets out of the folder', () => {
  const a = temp(), b = temp(); fs.mkdirSync(path.join(a, 'src/.git'), { recursive: true }); for (const [f, t] of [['src/x.mjs', 'x'], ['src/.env', 'KEY'], ['src/server.pem', 'KEY'], ['src/.git/config', 'c'], ['y.txt', 'y']]) fs.writeFileSync(path.join(a, f), t); fs.symlinkSync('/etc/hosts', path.join(a, 'src/link'));
  const p = pack(a, ['src', 'y.txt']); assert.deepEqual(p.names, ['src/x.mjs', 'y.txt']); assert.equal(p.left.length, 4); unpack(p.bytes, b); assert.equal(fs.readFileSync(path.join(b, 'src/x.mjs'), 'utf8'), 'x'); assert.throws(() => pack(a, ['../x']));
});
test('a command is closed in: no home, no neighbour, no network, none of our settings', { skip }, async () => {
  const d = temp(), secret = path.join(os.homedir(), `.foldbase-test-${process.pid}`); fs.writeFileSync(secret, 'SECRET'); ends.push(secret); process.env.EODB_TEST_SECRET = 'SECRET';
  const r = await runClosed(`cat ${secret}; ls ${os.homedir()}; env; echo hi > here; echo hi > ../neighbour-${process.pid}; node -e "fetch('http://1.1.1.1').then(() => console.log('REACHED'), () => console.log('no network'))"`, d);
  assert.ok(!r.out.includes('SECRET'), r.out); assert.ok(!r.out.includes('REACHED')); assert.match(r.out, /no network/); assert.ok(fs.existsSync(path.join(d, 'here'))); assert.ok(!fs.existsSync(path.join(d, `../neighbour-${process.pid}`)));
});
test('an exit is the command\'s own, and one that does not end is ended', { skip }, async () => {
  assert.equal((await runClosed('exit 3', temp())).code, 3); const t = Date.now(), r = await runClosed('sleep 60', temp(), { minutes: 0.02 }); assert.equal(r.code, null); assert.equal(r.late, true); assert.ok(Date.now() - t < 10_000);
});
test('through the queue: one run for each file, each with the files it needs', { skip }, async () => {
  const d = temp(); fs.mkdirSync(path.join(d, 't')); for (const n of [1, 2, 3]) fs.writeFileSync(path.join(d, 't', `${n}.mjs`), `import { x } from '../x.mjs'; console.log(x * ${n}); process.exit(${n === 3 ? 1 : 0})`); fs.writeFileSync(path.join(d, 'x.mjs'), 'export const x = 7;');
  const w = makeQueue({ me: 'a', peers: () => [], send: () => {}, kinds: [runKind], room: () => 2 }), beat = setInterval(() => w.tick(), 100), r = await askRun(w, { command: 'node {}', each: ['t/1.mjs', 't/2.mjs', 't/3.mjs'], lump: pack(d, ['t', 'x.mjs']).bytes }); clearInterval(beat);
  assert.deepEqual(r.map((x) => [x.of, x.code, x.out.trim()]), [['t/1.mjs', 0, '7'], ['t/2.mjs', 0, '14'], ['t/3.mjs', 1, '21']]);
});

test('--out: what a command made or changed comes back; what was sent, links, keys and settings do not', { skip }, async () => {
  const d = temp(), out = temp(); fs.writeFileSync(path.join(d, 'same.txt'), 'same'); fs.writeFileSync(path.join(d, 'changed.txt'), 'before'); fs.writeFileSync(path.join(out, 'changed.txt'), 'mine');
  const w = makeQueue({ me: 'a', peers: () => [], send: () => {}, kinds: runKinds, room: () => 2 }), beat = setInterval(() => w.tick(), 100), go = (command, each = null) => askRun(w, { command, each, bring: true, lump: pack(d, ['same.txt', 'changed.txt']).bytes });
  const [r] = await go('echo after > changed.txt; mkdir -p deep; echo new > deep/n.txt; chmod 755 deep/n.txt; ln -s /etc/hosts link; echo K > .env; echo K > x.pem; exit 3'); assert.equal(r.code, 3, 'a run that failed brings its files too'); assert.equal(r.made, 2);
  assert.deepEqual(place(r.files, out, 1).sort(), ['changed.1.txt', 'deep/n.txt']); assert.equal(fs.readFileSync(path.join(out, 'changed.txt'), 'utf8'), 'mine', 'nothing is written over'); assert.equal(fs.readFileSync(path.join(out, 'changed.1.txt'), 'utf8'), 'after\n'); assert.ok(fs.statSync(path.join(out, 'deep/n.txt')).mode & 0o100);
  assert.deepEqual(place(r.files, out, 1).sort(), ['changed.1.txt', 'deep/n.txt'], 'twice is once'); assert.deepEqual(fs.readdirSync(out).sort(), ['changed.1.txt', 'changed.txt', 'deep']);
  const two = await go('echo {} > one.txt', ['x', 'y']); const o2 = temp(); two.forEach((x, i) => place(x.files, o2, i + 1)); assert.deepEqual(fs.readdirSync(o2).sort(), ['one.2.txt', 'one.txt']);
  const [big] = await go('truncate -s 300m big 2>/dev/null || dd if=/dev/zero of=big bs=1 count=0 seek=300m 2>/dev/null; echo ran'); clearInterval(beat); assert.equal(big.code, 0); assert.match(big.unbrought, /too large/); assert.match(big.out, /ran/);
});
test('files are not put through a link that leads out of the folder', () => {
  const a = temp(), out = temp(), other = temp(); fs.mkdirSync(path.join(a, 'd')); fs.writeFileSync(path.join(a, 'd/x'), 'x'); fs.symlinkSync(other, path.join(out, 'd')); assert.throws(() => place(pack(a, ['d']).bytes, out), /leads out/); assert.deepEqual(fs.readdirSync(other), []);
});
