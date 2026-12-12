// immune-demo.mjs: one small organism, run end to end. Not a test (the tests assert); this prints the two clocks doing their jobs, so the behaviour can be
// looked at. Deterministic: no clock, no randomness, no network. Run: node app/immune-demo.mjs
import { makeImmune, compose, effectiveN, contradiction, verifyContradiction, retention, marginalRetention } from './commons-immune.mjs';

const say = (s = '') => console.log(s);
const rule = (t) => say('\n== ' + t + ' ' + '='.repeat(Math.max(0, 62 - t.length)));
const show = (o) => say('   ' + Object.entries(o).map(([k, v]) => k + '=' + JSON.stringify(v)).join('  '));

const servedInvalid = { id: 'served-invalid', kind: 'shelf', all: [{ fact: 'verified', eq: false }, { fact: 'served', gte: 1 }] };
const slowRead = { id: 'slow-read', kind: 'shelf', all: [{ fact: 'ms', gte: 900 }] };
const invented = compose('invalid-and-frequent', { id: 'not-verified', all: [{ fact: 'verified', eq: false }] }, { id: 'at-least-three', all: [{ fact: 'served', gte: 3 }] });
const m = makeImmune({ receptors: [servedInvalid, slowRead, invented], self: new Set(['own-segment', 'op-self']) });
const bad = (subject = 'seg-9', facts = { verified: false, served: 2 }) => ({ kind: 'shelf', subject, address: 'relay-a', facts });

rule('1. startle: one bad observation, the object only, it expires');
show(m.startle(bad(), 100));
show(m.startle(bad(), 104));

rule('2. habituation: the same benign thing, three times, goes quiet');
for (let i = 0; i < 3; i++) m.learn('served-invalid', 'seg-9', 'benign');
show(m.startle(bad(), 110));
show(m.startle({ kind: 'shelf', subject: 'seg-9', address: 'relay-a', facts: { ms: 1200 } }, 110));
say('   (a different receptor still fires: habituation is per receptor, not per subject)');

rule('3. sensitization: a confirmed harm lowers the line');
m.learn('served-invalid', 'seg-9', 'harm'); m.learn('served-invalid', 'seg-9', 'harm');
show(m.startle(bad('seg-10'), 120));

rule('4. tolerance: never against self');
show(m.startle(bad('own-segment'), 130));

rule('5. a response nobody wrote: two typed receptors compose into a third');
show(m.startle(bad('seg-11', { verified: false, served: 3 }), 140));

rule('6. the clone army is one voice; independence is what confirms');
const report = (subject, address, claim = 'harm') => ({ receptor: 'served-invalid', kind: 'shelf', subject, address, witness: address + '/d', claim });
const clones = Array.from({ length: 10 }, (_, i) => ({ ...report('seg-12', 'op-clone'), witness: 'clone-' + i }));
show(effectiveN(clones));
show(m.immune(clones)[0]);
const real = [report('seg-12', 'op-a'), report('seg-12', 'op-b'), report('seg-12', 'op-c')];
show(effectiveN(real));
show(m.immune(real)[0]);
say('   remembered: ' + JSON.stringify(m.memory()) + '  (the next startle may quarantine, not merely suspect)');
show(m.startle(bad('seg-13'), 150));

rule('7. lagging is not malicious: a difference is repaired, not quarantined');
show(m.immune([report('seg-14', 'op-a', 'difference'), report('seg-14', 'op-b', 'difference')])[0]);

rule('8. an NK cell: a contradiction anyone can check, with no root');
const a = { id: 'e-aa', writer: 'w1', seq: 7, verify: () => true }, b = { id: 'e-bb', writer: 'w1', seq: 7, verify: () => true };
const p = contradiction(a, b);
show(p);
show({ verified_by_a_stranger: verifyContradiction(p, (id) => ({ 'e-aa': a, 'e-bb': b }[id] || null)) });
show({ a_changed_proof: verifyContradiction({ ...p, seq: 8 }, (id) => ({ 'e-aa': a, 'e-bb': b }[id] || null)) });

rule('9. the incentive, as arithmetic: holding more loses');
for (const retained of [100, 1000, 10000]) show({ retained, ...retention({ served: 100, retained }) });
say('   marginal value of one more held record: ' + marginalRetention() + '  (negative by construction)');
