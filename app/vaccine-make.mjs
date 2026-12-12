// vaccine-make.mjs: become a giver. Generates (or loads) a maker key, builds the bundles it can honestly vouch,
// and writes them as text to carry by file, DM or relay.
//
//   node app/vaccine-make.mjs --key ./maker.key --out ./vaccines            # starter + live OSV audit
//   node app/vaccine-make.mjs --key ./maker.key --starter --out ./vaccines  # starter only (no network)
//
// The key file holds the seed hex (0600). The .pub printed alongside is what instances pin in `vaccineMakers`.
// Custody starts here: the first handoff is maker -> whoever carries the file, signed with this same key.
import fs from 'node:fs';
import path from 'node:path';
import * as I from './vendor/pharos/identity-pure.mjs';
import { starterBundle, osvBundle, fetchOSV, kevBundle, fetchKEV, feodoBundle, fetchFeodo, dropBundle, fetchDROP } from './vaccine-makers.mjs';
import { bundleToJSON, digestOf } from './commons-vaccine.mjs';

I.usePure();

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
const keyFile = flag('--key') === true ? './maker.key' : (flag('--key') || './maker.key');
const outDir = flag('--out') === true ? './vaccines' : (flag('--out') || './vaccines');
const wantOsv = !args.includes('--starter') || args.includes('--osv');
const wantKev = args.includes('--kev');
const wantFeodo = args.includes('--feodo');
const wantDrop = args.includes('--drop');
const supersedes = flag('--supersedes') === true ? null : flag('--supersedes');
const products = (flag('--products') === true ? 'chromium,firefox,webkit,node.js,openssl,vite' : (flag('--products') || 'chromium,firefox,webkit,node.js,openssl,vite')).split(',').map((x) => x.trim()).filter(Boolean);
const wantStarter = !args.includes('--osv') || args.includes('--starter');

let maker;
if (fs.existsSync(keyFile)) {
  maker = I.keyFromSeed(fs.readFileSync(keyFile, 'utf8').trim());
  console.log('maker: ' + maker.pub);
} else {
  const k = I.generateKey();
  fs.writeFileSync(keyFile, k.priv.slice(0, 64) + '\n', { mode: 0o600 });
  maker = k;
  console.log('new maker key: ' + keyFile + ' (seed, mode 0600)');
  console.log('maker: ' + maker.pub);
}
fs.mkdirSync(outDir, { recursive: true });

if (wantStarter) {
  const b = starterBundle({ maker, ...(supersedes ? { supersedes } : {}) });
  const p = path.join(outDir, 'starter-' + b.batch + '.json');
  fs.writeFileSync(p, bundleToJSON(b) + '\n');
  console.log('starter: ' + p + ' digest ' + digestOf(b).slice(0, 16) + '...');
}
if (wantOsv) {
  const audit = await fetchOSV();
  console.log('osv: ' + audit.url + ' at ' + audit.at + ': ' + audit.results.map((r) => r.name + '@' + r.version + '=' + r.vulns.length).join(', '));
  const b = osvBundle({ maker, issued: audit.at, results: audit.results, ...(supersedes ? { supersedes } : {}) });
  const p = path.join(outDir, b.batch + '.json');
  fs.writeFileSync(p, bundleToJSON(b) + '\n');
  console.log('audit: ' + p + ' digest ' + digestOf(b).slice(0, 16) + '...');
}
if (wantKev) {
  const audit = await fetchKEV({ tokens: products });
  console.log('kev: ' + audit.url + ' at ' + audit.at + ': ' + audit.records.length + ' records for ' + products.join(','));
  const b = kevBundle({ maker, issued: audit.at, tokens: products, records: audit.records, ...(supersedes ? { supersedes } : {}) });
  const p = path.join(outDir, b.batch + '.json');
  fs.writeFileSync(p, bundleToJSON(b) + '\n');
  console.log('kev: ' + p + ' digest ' + digestOf(b).slice(0, 16) + '...');
}
if (wantFeodo) {
  const audit = await fetchFeodo();
  console.log('feodo: ' + audit.url + ' at ' + audit.at + ': ' + audit.ips.length + ' listed addresses');
  const b = feodoBundle({ maker, issued: audit.at, ips: audit.ips, ...(supersedes ? { supersedes } : {}) });
  const p = path.join(outDir, b.batch + '.json');
  fs.writeFileSync(p, bundleToJSON(b) + '\n');
  console.log('feodo: ' + p + ' digest ' + digestOf(b).slice(0, 16) + '...');
}
if (wantDrop) {
  const audit = await fetchDROP();
  console.log('drop: ' + audit.url + ' at ' + audit.at + ': ' + audit.nets.length + ' hostile nets');
  const b = dropBundle({ maker, issued: audit.at, nets: audit.nets, ...(supersedes ? { supersedes } : {}) });
  const p = path.join(outDir, b.batch + '.json');
  fs.writeFileSync(p, bundleToJSON(b) + '\n');
  console.log('drop: ' + p + ' digest ' + digestOf(b).slice(0, 16) + '...');
}
console.log('pin this maker pub in vaccineMakers, or trust the space root that vouches the starter.');
