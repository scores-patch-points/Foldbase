// mini/build.mjs <out> <project>: the files of a person's mini site. Only the form page and what it loads.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out, project] = process.argv.slice(2);
if (!out || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project || '')) { console.error('usage: node build.mjs <out> <project>'); process.exit(1); }   // regex-ok: a project id

const files = new Set(), queue = ['form-page.mjs', 'form-page.css', 'vendor/forms/survey-core.min.css', 'vendor/forms/survey.core.min.js', 'vendor/forms/survey-js-ui.min.js'];
while (queue.length) {
  const f = queue.pop();
  if (files.has(f)) continue;
  files.add(f);
  if (!f.endsWith('.mjs') && !(f.startsWith('vendor/pharos/') && f.endsWith('.js'))) continue;
  for (const m of fs.readFileSync(path.join(app, f), 'utf8').matchAll(/(?:^|[;\n])\s*(?:import|export)\b[^'"\n;]*?['"](\.{1,2}\/[^'"]+)['"]|\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {   // regex-ok: module paths
    queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1] || m[2])));
  }
}
const site = path.join(out, 'public');
fs.rmSync(out, { recursive: true, force: true });
for (const f of files) { fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true }); fs.copyFileSync(path.join(app, f), path.join(site, f)); }
// served at /f/<code> too, so every address in the page starts at the root
const html = fs.readFileSync(path.join(app, 'form.html'), 'utf8').replace('<html lang="en">', '<html lang="en" data-mini>').replaceAll('"./', '"/');
fs.writeFileSync(path.join(site, 'form.html'), html);
fs.writeFileSync(path.join(site, 'index.html'), html);
fs.writeFileSync(path.join(site, 'site.json'), JSON.stringify({ project }));
const listed = ['/form.html', '/site.json', ...[...files].sort().map((f) => `/${f}`)];
const version = 'mini-' + crypto.createHash('sha256').update(html + [...files].sort().map((f) => fs.readFileSync(path.join(site, f))).join('')).digest('hex').slice(0, 12);
fs.writeFileSync(path.join(site, 'sw.js'), fs.readFileSync(path.join(app, 'mini/sw.js'), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(listed)));
// anyone may fetch a record they know the code of; nobody may list them, and only the project's owner (who the rules do not bind) writes
fs.writeFileSync(path.join(out, 'firestore.rules'), `rules_version = '2';
service cloud.firestore { match /databases/{db}/documents { match /links/{id} { allow get: if true; allow list, write: if false; } } }
`);
fs.writeFileSync(path.join(out, 'firebase.json'), JSON.stringify({
  hosting: { public: 'public', rewrites: [{ source: '/f/**', destination: '/form.html' }], headers: [
    { source: '/site.json', headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }] },
    { source: '**', headers: [{ key: 'Cache-Control', value: 'no-cache' }, { key: 'Referrer-Policy', value: 'no-referrer' }] },
  ] },
  firestore: { rules: 'firestore.rules' },
}, null, 2));
console.log(`${files.size} files in ${out}`);
