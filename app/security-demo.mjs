// security-demo.mjs: the suite doing its jobs, end to end, against a real engine instance.
// A maker signs a vaccine, a courier carries it, an instance checks custody and purity and
// installs it; the diagnostic shows the whole health of the instance in one object.
// Run: node app/security-demo.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from './engine.mjs';
import * as B from './vendor/pharos/browser-store.mjs';
import * as I from './vendor/pharos/identity-pure.mjs';
import * as V from './commons-vaccine.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, 'vendor', 'pharos', 'cells.json'), 'utf8'));
I.usePure();

const say = (s = '') => console.log(s);
const rule = (t) => say('\n== ' + t + ' ' + '='.repeat(Math.max(0, 64 - t.length)));
const show = (o) => say('   ' + JSON.stringify(o));

const maker = I.generateKey(), courier = I.generateKey();
rule('1. the maker signs a vaccine');
const bundle = V.makeVaccine({
  maker, batch: 'demo-1', issued: '2026-12-11', note: 'served-invalid receptor',
  receptors: [{ id: 'served-invalid', kind: 'shelf', all: [{ fact: 'verified', eq: false }, { fact: 'served', gte: 1 }] }],
});
show({ batch: bundle.batch, digest: V.digestOf(bundle).slice(0, 16) + '...', maker: maker.pub.slice(0, 16) + '...' });

rule('2. the courier carries it: maker -> courier, as text');
const h1 = V.handoff(bundle, { from: maker, to: courier.pub, at: 't1' });
const text = V.bundleToJSON(h1);
say('   ' + text.length + ' bytes of JSON; the digest does not move: ' + (V.digestOf(V.bundleFromJSON(text)) === V.digestOf(bundle)));

rule('3. the instance opens with the maker pinned, and the suite is already there');
const sp = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, vaccineMakers: [maker.pub] });
show({ tools: sp.securityTools().length + ' tools', makers: sp.security.makers() });

rule('4. audit before installing: custody, purity, withdrawal');
const carried = V.handoff(V.bundleFromJSON(text), { from: courier, to: 'this-instance', at: 't2' });
show(sp.security.audit(carried).custody);
show(sp.security.audit(carried).purity);

rule('5. vaccinate: both gates pass, the receptor is installed');
show(await sp.vaccinate(carried));

rule('6. the diagnostic: one object, the whole health');
const o = sp.oversight();
show({ silent: o.silent, repertoire: o.repertoire, vaccines: o.vaccines.map((v) => v.batch), makers: o.makers.length, posture: o.posture });

rule('7. quarantine and release: local, reversible, about the object only');
show(await sp.security.quarantine('seg-9', 'held for a look'));
show({ held: sp.oversight().quarantine.length });
show(await sp.security.release('seg-9'));

rule('8. the engine tools answer through the suite');
show(sp.security.verify());
show({ witness: !!sp.security.witness(), repair: sp.security.repair() });
sp.close();
say('\ndone: the log was never written by any of this.');
