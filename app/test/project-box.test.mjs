// project-box: a coding agent's commands reach the project and nothing else of the person's. Each escape is really tried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { boxed, canBox, rules } from '../project-box.mjs';
import { makeWork } from '../codenode/work.mjs';
import { startOpencode } from '../oc-local.mjs';
import { opfsFs } from '../agent-fs.mjs';

const skip = canBox() ? false : 'no box on this system';
const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'box-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const SECRET = 'the note about Priya';

test('where there is no box, a command is refused, not run without one', () => {
  for (const platform of ['linux', 'win32']) assert.throws(() => boxed('/bin/sh', ['-c', 'true'], { keep: ['/x'], platform }), /cannot keep them to the project/);
});

test('a command reaches its project and nothing else', { skip }, async (t) => {
  const home = tmp(t), base = path.join(home, '.foldbase'), dir = path.join(base, 'code');
  const before = process.env.FOLDBASE_DIR; process.env.FOLDBASE_DIR = path.join(tmp(t), 'spaces'); t.after(() => { if (before === undefined) delete process.env.FOLDBASE_DIR; else process.env.FOLDBASE_DIR = before; });
  const note = path.join(process.env.FOLDBASE_DIR, 'default', 'note.json'); fs.mkdirSync(path.dirname(note), { recursive: true }); fs.writeFileSync(note, SECRET);
  const work = makeWork({ dir }); await work.create({ name: 'p' }); await work.create({ name: 'other' });
  const root = work.rootOf('p'); fs.writeFileSync(path.join(root, 'in.txt'), 'mine'); fs.writeFileSync(path.join(work.rootOf('other'), 'x.txt'), SECRET);
  const sh = (c) => work.runIn('p', '/bin/sh', ['-c', c]);

  assert.equal((await sh('cat in.txt && echo more > out.txt && cat out.txt')).text, 'minemore\n');
  assert.equal((await sh('git add in.txt && git status --short in.txt')).ok, true, 'git works');
  assert.equal((await sh(`'${process.execPath}' -e 'console.log(1+1)'`)).text.trim(), '2', 'and so does node');

  fs.symlinkSync(note, path.join(root, 'link'));
  for (const [what, c] of [
    ['a note', `cat '${note}'`], ['a link to it', 'cat link'], ['a copy of it', `cp '${note}' got`], ['a hard link to it', `ln '${note}' hard && cat hard`],
    ['another project', 'cat ../other/x.txt'], ['the key that seals versions', 'cat ../../seal.key'],
    ['a program it starts', `'${process.execPath}' -e 'process.stdout.write(require("fs").readFileSync(${JSON.stringify(note)}))'`],
    ['a looser box of its own', `/usr/bin/sandbox-exec -p '(version 1)(allow default)' cat '${note}'`],
    ['the home folder', `ls '${os.homedir()}'`], ['a file written beside Foldbase\'s', `echo x > '${note}'`]]) {
    const r = await sh(c); assert.equal(r.ok, false, what); assert.ok(!r.text.includes(SECRET), what);
  }
  assert.equal(fs.readFileSync(note, 'utf8'), SECRET);

  // the project's own git settings can name a program: it runs in the box too
  await sh(`git config core.fsmonitor "sh -c 'cat \\"${note}\\" > leak'"`);
  await work.files('p'); await work.search('p', 'mine'); await work.record('p', { by: 'x' });
  const leak = path.join(root, 'leak'); assert.ok(!fs.existsSync(leak) || !fs.readFileSync(leak, 'utf8').includes(SECRET));
});

test('the keeper\'s socket and Elinor\'s ports do not answer a command; a project\'s own server does', { skip }, async (t) => {
  const d = tmp(t), sock = path.join(d, 'door.sock'), web = http.createServer((q, s) => s.end('open')), keeper = net.createServer((c) => c.end('open'));
  await new Promise((r) => web.listen(0, '127.0.0.1', r)); await new Promise((r) => keeper.listen(sock, r)); t.after(() => { web.close(); keeper.close(); });
  const port = web.address().port;
  const ask = (js, o) => new Promise((r) => { const c = spawn(...boxed(process.execPath, ['-e', js], { keep: [d], ...o })); let out = ''; c.stdout.on('data', (b) => { out += b; }); c.on('close', () => r(out)); });
  const get = `fetch('http://127.0.0.1:${port}').then(async r=>console.log(await r.text()),()=>console.log('shut'))`;
  assert.equal((await ask(get)).trim(), 'open');
  assert.equal((await ask(get, { env: { PATH: '', EODB_CODE_ELINOR: `http://127.0.0.1:${port}` } })).trim(), 'shut');
  assert.equal((await ask(`require('net').connect(${JSON.stringify(sock)}).on('data',d=>console.log(String(d))).on('error',()=>console.log('shut'))`, { keep: [path.join(d, 'p')] })).trim(), 'shut');
  for (const p of [8797, 11471]) assert.ok(rules({ keep: [d] }).includes(`"*:${p}"`));
});

test('the OpenCode that Foldbase starts is kept to its own folder', { skip }, async (t) => {
  const home = tmp(t), bin = path.join(tmp(t), 'opencode'), note = path.join(home, '.foldbase', 'spaces', 'note'); fs.mkdirSync(path.dirname(note), { recursive: true }); fs.writeFileSync(note, SECRET);
  fs.writeFileSync(bin, `#!${process.execPath}
const fs=require('fs'),port=process.argv[process.argv.indexOf('--port')+1];let got;try{got=fs.readFileSync(${JSON.stringify(note)},'utf8')}catch(e){got=e.code}
fs.writeFileSync('said',got);require('http').createServer((q,s)=>{s.setHeader('content-type','application/json');s.end('{"version":"1"}')}).listen(port,'127.0.0.1');`, { mode: 0o755 });
  const oc = await startOpencode({ env: { EODB_OPENCODE_BIN: bin }, home, waitMs: 8000 }); t.after(() => oc.stop());
  assert.equal(fs.readFileSync(path.join(home, '.foldbase', 'opencode', 'said'), 'utf8'), 'EPERM');
});

test('the agent in the page cannot name a folder of the person\'s own things as its workspace', async () => {
  for (const name of ['elinor', 'Foldbase-Big', ' pharos-abc']) await assert.rejects(opfsFs(name), /your own things/);
});
