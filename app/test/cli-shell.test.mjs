// The command line as a person types it: options, mistakes, shred by the id the commands show, and serve --webdav without --write.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'connect', 'cli.mjs');
const MCP = path.join(path.dirname(CLI), 'mcp.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-shell-')), kids = [];
after(() => { for (const k of kids) k.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
const ENV = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp };
const trace = (s) => /^\s+at .*(file:|node:)/m.test(s);
function cli(args, env = {}, file = CLI) {
  return new Promise((done) => {
    const c = spawn(process.execPath, [file, ...args], { cwd: tmp, env: { ...ENV, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(c);
    let out = '', err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), 60000);
    c.on('close', (code) => { clearTimeout(t); done({ code, out, err, json: (() => { try { return JSON.parse(out); } catch { return null; } })() }); });
  });
}
const plain = (r, words) => { assert.notEqual(r.code, 0, r.out); assert.ok(r.err.startsWith('foldbase: ') && !trace(r.err), r.err); if (words) assert.match(r.err, words); };
const D = (name) => ({ FOLDBASE_DIR: path.join(tmp, name) });

test('help: -h as well, and the serve lines sit under serve', async () => {
  const help = (await cli(['help'])).out;
  assert.equal((await cli(['-h'])).out, help);
  assert.ok(help.indexOf('--webdav also serves') < help.indexOf('foldbase safety'), 'the --webdav words are under serve');
  assert.match(help, /needs --write/);
});

test('a mistyped option, or one with no value, is refused', async () => {
  plain(await cli(['create', '--nmae', 'Typo', '--write'], D('typo')), /no option --nmae/);
  assert.ok(!fs.existsSync(path.join(tmp, 'typo')), 'and nothing was made');
  plain(await cli(['create', '--name', '--write'], D('typo')), /--name needs a value/);
  const r = await cli(['--dir'], {}, MCP); assert.notEqual(r.code, 0); assert.match(r.err, /--dir needs a folder/);
  for (const name of ['Rename', 'rewrite', 'Unhelp', 'xxport']) {   // a value whose tail is an option's name is still a value
    const made = await cli(['create', '--name', name, '--write'], D('v-' + name)); assert.equal(made.code, 0, `${name}: ${made.err}`);
  }
});

test('with no space, the words name the shell\'s own commands', async () => {
  const r = await cli(['devices'], D('none'));
  plain(r, /foldbase create/); assert.ok(!/create_space|join_space/.test(r.err), r.err);
});

test('repack --prune, either way round', async () => {
  assert.equal((await cli(['create', '--write'], D('rp'))).code, 0);
  for (const args of [['repack', '--prune', '--write'], ['repack', '--write', '--prune']]) { const r = await cli(args, D('rp')); assert.equal(r.code, 0, r.err); }
});

test('shred takes the id add-file shows (or the name); one that matches nothing is refused', async () => {
  assert.equal((await cli(['create', '--write'], D('sh'))).code, 0);
  const file = path.join(tmp, 'plan.txt'); fs.writeFileSync(file, 'dig here');
  const files = async () => (await cli(['call', 'list_files'], D('sh'))).json.total;
  plain(await cli(['shred', 'nothash', '--write'], D('sh')), /no file "nothash"/);
  const id = (await cli(['add-file', file, '--write'], D('sh'))).json.id;
  assert.equal(await files(), 1);
  const r = await cli(['shred', id, '--write'], D('sh')); assert.equal(r.code, 0, r.err);
  assert.equal(await files(), 0, 'the file is gone');
  await cli(['add-file', file, '--write'], D('sh'));
  assert.equal((await cli(['shred', 'plan.txt', '--write'], D('sh'))).code, 0); assert.equal(await files(), 0, 'by its name too');
  const big = path.join(tmp, 'Notes.md'); fs.writeFileSync(big, 'keep me');
  await cli(['add-file', big, '--write'], D('sh'));
  plain(await cli(['shred', 'notes.md', '--write'], D('sh')), /exact name/);
  assert.equal(await files(), 1, 'a name that differs in case shreds nothing: it cannot be undone');
});

test('ordinary mistakes are said in plain words, without a stack', async () => {
  assert.equal((await cli(['create', '--write'], D('pl'))).code, 0);
  plain(await cli(['add-file', path.join(tmp, 'none.txt'), '--write'], D('pl')), /no file/);
  plain(await cli(['add-file', tmp, '--write'], D('pl')), /folder/);
  plain(await cli(['create', '--write'], { FOLDBASE_DIR: '/dev/null/x' }), /cannot make the folder/);
  plain(await cli(['join', 'eodb-join:1:abc'], D('jn')));
  plain(await cli(['serve', '--port', 'abc', '--no-update'], D('pl')), /--port/);
  const busy = net.createServer(); await new Promise((r) => busy.listen(0, '127.0.0.1', r));
  try { plain(await cli(['serve', '--port', String(busy.address().port), '--no-update'], D('pl')), /already in use/); } finally { busy.close(); }
  const pw = { FOLDBASE_DIR: path.join(tmp, 'pw'), FOLDBASE_PASSPHRASE: 'made-up-words' };
  assert.equal((await cli(['create', '--write'], pw)).code, 0);
  plain(await cli(['status'], { ...pw, FOLDBASE_PASSPHRASE: 'wrong' }), /passphrase/);
});

test('serve --webdav without --write: the volume reads, and a save or a delete changes nothing', async () => {
  const d = D('dav'), file = path.join(tmp, 'keep.txt'); fs.writeFileSync(file, 'kept');
  await cli(['create', '--write'], d); await cli(['add-file', file, '--write'], d);
  const c = spawn(process.execPath, [CLI, 'serve', '--port', '0', '--webdav', '--no-update'], { cwd: tmp, env: { ...ENV, ...d }, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(c);
  let out = ''; c.stdout.on('data', (x) => { out += x; });
  const t0 = Date.now(); while (!/"webdav": "([^"]+)"/.test(out) && Date.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100));
  const base = /"webdav": "([^"]+)"/.exec(out)?.[1]; assert.ok(base, out);
  assert.equal((await fetch(base + 'keep.txt')).status, 200);
  assert.equal((await fetch(base + 'new.txt', { method: 'PUT', body: 'x' })).status, 403);
  assert.equal((await fetch(base + 'keep.txt', { method: 'DELETE' })).status, 403);
  c.kill('SIGINT'); await new Promise((r) => c.on('close', r));
  const names = (await cli(['call', 'list_files'], d)).json.files.map((f) => f.name);
  assert.deepEqual(names, ['keep.txt']);
});

test('a fault in the program keeps its stack, even when Node gave it a code', async () => {
  const { plainly } = await import('../cli-start.mjs');
  let fault; try { path.join(1); } catch (e) { fault = e; }
  assert.equal(fault.code, 'ERR_INVALID_ARG_TYPE');
  assert.equal(plainly(fault, {}), null, 'null: the handler prints the stack');
  assert.match(plainly(Object.assign(new Error('x'), { code: 'ENOENT', syscall: 'open', path: '/no' }), {}), /no file or folder/);
});
