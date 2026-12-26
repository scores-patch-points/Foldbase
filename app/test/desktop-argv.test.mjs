// the desktop app loads app/serve.mjs inside Electron, where argv[1] may be a switch (--inspect=0), not a file: "am I the program run?" must not throw then
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('the server the desktop app loads starts when argv[1] is a switch', () => {
  const code = `import(${JSON.stringify(new URL('../serve.mjs', import.meta.url).href)}).then(() => { console.log('loaded'); process.exit(0); }, (e) => { console.log('broke ' + (e.code || e.message)); process.exit(0); })`;
  const out = execFileSync(process.execPath, ['-e', code, '--', '--inspect=0'], { encoding: 'utf8', env: { ...process.env, EODB_NO_BRIDGES: '1' }, timeout: 120000 });
  assert.equal(out.trim().split('\n').pop(), 'loaded');
});

test('every "am I the program run?" check asks whether argv[1] is a file before its real path', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(mjs|cjs|js)$/.test(e.name) ? [path.join(d, e.name)] : []));   // regex-ok: file names
  const bad = [...walk(app), ...walk(path.join(app, '..', 'extension'))].filter((f) => fs.readFileSync(f, 'utf8').split('\n').some((l) => l.includes('realpathSync(') && l.includes('argv[1]') && !l.includes('existsSync(process.argv[1])')));
  assert.deepEqual(bad.map((f) => path.relative(app, f)), []);
});
