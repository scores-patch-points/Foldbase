// `npx -p github:scores-patch-points/Foldbase foldbase-mcp` installs only what package.json lists under "files". A module or data file left off that list
// works from a clone and fails for everyone else, so the list is held to what the command really loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { importsOf } from '../../extension/package.mjs';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const listed = (f) => pkg.files.some((entry) => (entry.endsWith('/') ? f.startsWith(entry) : f === entry));
// read at run time, not imported
const DATA = ['app/vendor/pharos/cells.json', 'app/vendor/node-names.json', 'app/vendor/forms/survey.core.min.js', 'app/vendor/forms/survey-js-ui.min.js', 'app/vendor/forms/survey-core.min.css'];

function reached(entry) {
  const seen = new Set(), todo = [entry];
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    for (const spec of importsOf(fs.readFileSync(path.join(repo, f), 'utf8'))) {
      if (spec.startsWith('node:')) continue;
      assert.ok(spec.startsWith('.'), `${f} imports "${spec}": the command has no dependencies`);
      todo.push(path.posix.join(path.posix.dirname(f), spec));
    }
  }
  return [...seen];
}

test('every command the package names is there, and everything it loads is in the package', () => {
  for (const command of ['foldbase-mcp', 'foldbase']) assert.ok(pkg.bin[command], `package.json names ${command}`);
  for (const command of Object.keys(pkg.bin)) {
    const entry = pkg.bin[command];
    assert.ok(entry, `package.json names ${command}`);
    assert.ok(fs.readFileSync(path.join(repo, entry), 'utf8').startsWith('#!/usr/bin/env node\n'));
    assert.ok(fs.statSync(path.join(repo, entry)).mode & 0o111, `${entry} is executable`);
    for (const f of [...reached(entry), ...DATA]) { assert.ok(fs.existsSync(path.join(repo, f)), f); assert.ok(listed(f), `${f} is loaded by ${command} but not in package.json "files"`); }
  }
  assert.ok(!pkg.dependencies && !pkg.devDependencies, 'no dependencies');
  assert.equal(pkg.bin['foldbase-setup'], 'app/setup/wizard.mjs', 'the command a bare npx runs is unchanged');
});

test('the text the app hands out starts that command, and so does the README', () => {
  const page = {};
  vm.runInNewContext(fs.readFileSync(path.join(repo, 'app', 'assistant-ui.js'), 'utf8'), { window: page });
  const text = page.assistantSetupText('eodb-join:3:abc', false), server = JSON.parse(text.apps).mcpServers.foldbase;
  assert.deepEqual([server.command, server.args[server.args.length - 1], server.env], ['npx', 'foldbase-mcp', { FOLDBASE_LINK: 'eodb-join:3:abc' }]);
  assert.ok(pkg.bin[server.args.at(-1)]);
  assert.equal(text.code, `claude mcp add foldbase -e FOLDBASE_LINK=eodb-join:3:abc -- npx ${server.args.join(' ')}`);
  const write = page.assistantSetupText('eodb-join:2:abc', true);
  assert.equal(JSON.parse(write.apps).mcpServers.foldbase.env.FOLDBASE_WRITE, '1');
  assert.ok(write.code.includes('-e FOLDBASE_WRITE=1 -- npx'));
  const readme = fs.readFileSync(path.join(repo, 'README.md'), 'utf8');
  assert.ok(readme.includes(`npx ${server.args.join(' ')}`));
});

test('the README\'s way to run your own inbox server gives it the token it asks for', () => {
  const readme = fs.readFileSync(path.join(repo, 'README.md'), 'utf8');
  const asked = 'INBOX_OPERATOR_TOKEN';
  assert.ok(fs.readFileSync(path.join(repo, 'app', 'inbox', 'server.mjs'), 'utf8').includes(`process.env.${asked}`), 'what the server reads');
  const line = readme.split('\n').find((l) => l.includes('node app/inbox/server.mjs'));
  assert.ok(line && line.includes(`${asked}=`) && line.includes('FOLDBASE_INBOX_TOKEN'), line);
});
