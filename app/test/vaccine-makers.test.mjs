// Real vaccines, checked. What is attacked: the version arithmetic, the fixture with a vuln, the clean audit,
// and the starter the root vouches. No network in this file: the wire is tested by the CLI, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as V from '../commons-vaccine.mjs';
import { observationsOf } from '../commons-security.mjs';
import { DEPS, starterBundle, osvBundle, fetchOSV, cmpVer, affectedBy } from '../vaccine-makers.mjs';
import { fires } from '../commons-immune.mjs';

I.usePure();
const maker = I.generateKey();
const trusted = new Set([maker.pub]);

test('the manifest names exactly what the app holds, with the provenance written down', () => {
  assert.equal(DEPS.length, 5);
  for (const d of DEPS) assert.ok(d.name && d.version && d.via, JSON.stringify(d));
  assert.ok(DEPS.some((d) => d.name === '@noble/post-quantum' && d.version === '0.8.0'));
});

test('version arithmetic: inside a fixed range is affected, the fix itself is not', () => {
  assert.equal(cmpVer('2.4.0', '2.5.0'), -1);
  assert.equal(cmpVer('2.5.0', '2.5.0'), 0);
  const ev = [{ introduced: '2.0.0' }, { fixed: '2.5.0' }];
  assert.equal(affectedBy('2.4.0', ev), true);
  assert.equal(affectedBy('2.5.0', ev), false, 'the fix is not affected');
  assert.equal(affectedBy('1.9.9', ev), false, 'before introduced is not affected');
  assert.equal(affectedBy('2.5.0', [{ introduced: '0' }, { last_affected: '2.5.0' }]), true);
  assert.equal(affectedBy('2.5.1', [{ introduced: '0' }, { last_affected: '2.5.0' }]), false);
  assert.equal(affectedBy('9.9.9', []), false);
});

test('the starter is the bench-proven repertoire, and it proves itself under the maker key', () => {
  const b = starterBundle({ maker, issued: '2026-12-11' });
  assert.equal(b.batch, 'innate-1');
  assert.equal(b.receptors.length, 4);
  const c = V.verifyCustody(b, { trusted });
  assert.equal(c.ok, true, c.why.join('; '));
  const p = V.purity(b, [{ kind: 'entry', subject: 'own', address: 'self', facts: { authorized: true } }]);
  assert.equal(p.pure, true);
});

const vulnAt = (version, events) => ({
  name: '@noble/curves', version,
  vulns: [{ id: 'GHSA-test-1', summary: 'test record', events }],
});

test('a record that touches the installed version becomes a receptor that fires on it', () => {
  const b = osvBundle({ maker, issued: '2026-12-11', results: [vulnAt('2.4.0', [{ introduced: '2.0.0' }, { fixed: '2.5.0' }])] });
  assert.equal(V.verifyCustody(b, { trusted }).ok, true);
  const r = b.receptors[0];
  assert.deepEqual(r.all[1], { fact: 'version', in: ['2.4.0'] });
  assert.equal(fires(r, { kind: 'dep', subject: '@noble/curves@2.4.0', address: 'self', facts: { name: '@noble/curves', version: '2.4.0' } }), true);
  assert.equal(fires(r, { kind: 'dep', subject: '@noble/curves@2.5.0', address: 'self', facts: { name: '@noble/curves', version: '2.5.0' } }), false, 'the fixed version does not fire');
  assert.equal(b.exemplars.length, 1);
  assert.equal(b.exemplars[0].osv, 'GHSA-test-1', 'the record id lives in the exemplar, not the receptor');
  assert.equal(b.exemplars[0].installedAffected, true);
});

test('a record that does not touch the installed version is recorded but silent', () => {
  const b = osvBundle({ maker, issued: '2026-12-11', results: [vulnAt('2.5.0', [{ introduced: '2.0.0' }, { fixed: '2.4.0' }])] });
  assert.deepEqual(b.receptors[0].all[1], { fact: 'version', in: [] });
  assert.match(b.note, /0 touching/);
  assert.equal(b.exemplars[0].installedAffected, false);
});

test('the clean audit: zero records is a bundle that cannot fire, and says it cannot', () => {
  const b = osvBundle({ maker, issued: '2026-12-11', results: [{ name: '@noble/curves', version: '2.4.0', vulns: [] }] });
  assert.match(b.note, /0 records/);
  assert.deepEqual(b.receptors[0].all[1], { fact: 'version', in: [] });
  assert.equal(V.verifyCustody(b, { trusted }).ok, true);
});

test('dep observations flow through the same scoring shape as everything else', () => {
  const objects = observationsOf({ entries: [], uncounted: [], conflicts: [], deps: [{ name: '@noble/curves', version: '2.4.0' }] });
  assert.equal(objects.length, 1);
  assert.equal(objects[0].kind, 'dep');
  assert.equal(objects[0].subject, '@noble/curves@2.4.0');
});

test('fetchOSV asks the real endpoint shape, and a stub proves the parsing without the wire', async () => {
  const stub = async (url, opts) => {
    assert.equal(url, 'https://api.osv.dev/v1/query');
    const body = JSON.parse(opts.body);
    return { json: async () => ({ vulns: body.package.name === '@noble/curves' ? [{ id: 'GHSA-x', summary: 's', affected: [{ ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '99.0.0' }] }] }] }] : [] }) };
  };
  const audit = await fetchOSV({ copies: [{ name: '@noble/curves', version: '2.4.0' }, { name: '@noble/hashes', version: '2.4.0' }], fetchImpl: stub });
  assert.equal(audit.results.length, 2);
  assert.equal(audit.results[0].vulns.length, 1);
  assert.deepEqual(audit.results[0].vulns[0].events, [{ introduced: '0' }, { fixed: '99.0.0' }]);
  assert.equal(audit.results[1].vulns.length, 0);
});

test('KEV CSV parses through quotes, and matching is by token', async () => {
  const m = await import('../vaccine-makers.mjs');
  const text = 'cveID,vendorProject,product,vulnerabilityName,dateAdded,shortDescription,requiredAction,dueDate,knownRansomwareCampaignUse,forensicTriage,notes,cwes\nCVE-2026-140097,Vite,Vite,"Vite Improper Encoding",2026-12-11,"desc, with comma","Do the thing",2027-01-01,Unknown,xx,yy,CWE-1\nCVE-2021-21315,"Npm package","System Information Library for Node.JS","Command Injection",2022-01-18,"desc","Act",2022-02-08,Unknown,xx,yy,CWE-2\n';
  const rows = m.parseCSV(text);
  assert.equal(rows.length, 3, 'header plus two rows');
  assert.equal(rows[1][2], 'Vite', 'quoted product survives');
  assert.equal(rows[1][5], 'desc, with comma', 'comma inside quotes survives');
  const hits = m.matchKEV(rows, ['vite', 'chromium']);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].cve, 'CVE-2026-140097');
  assert.deepEqual(hits[0].tokens, ['vite']);
  assert.equal(hits[0].ransomware, false);
});

test('a KEV bundle fires on presence of the product and carries the CVE as exemplar', async () => {
  const V = await import('../commons-vaccine.mjs');
  const m = await import('../vaccine-makers.mjs');
  const records = [{ cve: 'CVE-2026-140097', vendor: 'Vite', product: 'Vite', name: 'Improper Encoding', added: '2026-12-11', action: 'Apply mitigations', due: '2027-01-01', ransomware: false, tokens: ['vite'] }];
  const b = m.kevBundle({ maker, issued: '2026-12-11', tokens: ['vite', 'firefox'], records });
  assert.equal(V.verifyCustody(b, { trusted }).ok, true);
  assert.equal(b.receptors.length, 2);
  const { fires } = await import('../commons-immune.mjs');
  const sw = (name) => ({ kind: 'sw', subject: name + '@1', address: 'self', facts: { name, version: '1' } });
  assert.equal(fires(b.receptors[0], sw('vite')), true);
  assert.equal(fires(b.receptors[0], sw('firefox')), false);
  assert.equal(fires(b.receptors[1], sw('firefox')), false, 'a token with no records cannot fire');
  assert.equal(b.exemplars[0].due, '2027-01-01');
  assert.match(b.note, /Presence-based/);
});

test('Feodo and DROP fetch through stubs, and the bundles fire on listed hosts only', async () => {
  const V = await import('../commons-vaccine.mjs');
  const m = await import('../vaccine-makers.mjs');
  const feodo = await m.fetchFeodo({ fetchImpl: async () => ({ ok: true, text: async () => '# comment\n1.2.3.4\n5.6.7.8\n' }) });
  assert.deepEqual(feodo.ips, ['1.2.3.4', '5.6.7.8']);
  const drop = await m.fetchDROP({ fetchImpl: async () => ({ ok: true, text: async () => '; comment\n1.10.16.0/20 ; SBL1\n9.9.9.9/32 ; SBL2\n' }) });
  assert.deepEqual(drop.nets, [{ cidr: '1.10.16.0/20', ref: 'SBL1' }, { cidr: '9.9.9.9/32', ref: 'SBL2' }]);
  const fb = m.feodoBundle({ maker, issued: '2026-12-11', ips: feodo.ips });
  const db = m.dropBundle({ maker, issued: '2026-12-11', nets: drop.nets });
  assert.equal(V.verifyCustody(fb, { trusted }).ok, true);
  assert.equal(V.verifyCustody(db, { trusted }).ok, true);
  const { fires } = await import('../commons-immune.mjs');
  const route = (host) => ({ kind: 'route', subject: host, address: 'self', facts: { host } });
  assert.equal(fires(fb.receptors[0], route('1.2.3.4')), true);
  assert.equal(fires(fb.receptors[0], route('9.9.9.9')), false);
  assert.equal(fires(db.receptors[0], route('1.10.16.99')), true);
  assert.equal(fires(db.receptors[0], route('1.10.32.1')), false);
});
