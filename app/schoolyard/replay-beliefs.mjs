// replay-beliefs.mjs (replay-PREREG.md): the same seen outcomes, held as memory and as belief.
import fs from 'node:fs';
const { judge } = await import('/private/tmp/claude-501/s/716082822614/scratchpad/pen/organs/beliefs.mjs');
const TRUE_BOX = { name: ['Add title', 'Event name', 'What\'s happening?', 'Subject'], place: ['Add location', 'Where', 'Venue'], guest: ['Add guests', 'Invite people', 'Attendees'] };
const views = {
  LAST: (h) => (h.length ? h.at(-1).right : null),
  MAJORITY: (h) => { const y = h.filter((x) => x.right).length, n = h.length - y; return y === n ? null : y > n; },
  BELIEF: (h) => { if (!h.length) return null; const s = judge(h.map((x) => ({ source: `page${x.seed}`, polarity: x.right ? 'affirm' : 'deny' }))).state; return s === 'held' ? true : s === 'refused' ? false : null; },
};
const streams = [];
for (const file of ['seeing-results.jsonl', 'seeing-results-2.jsonl']) {
  const rows = fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  for (const arm of ['off', 'seeing']) streams.push(rows.filter((r) => r.arm === arm).flatMap((r) => Object.entries(r.used || {}).filter(([p]) => r.seen?.[p] !== undefined).map(([part, box]) => ({ part, box, right: r.seen[part], seed: r.seed }))));
}
const next = {}, end = {};
for (const lessons of streams) {
  const by = new Map();
  for (const l of lessons) {
    const k = `${l.part}|${l.box}`, h = by.get(k) ?? [];
    for (const [name, f] of Object.entries(views)) { const says = f(h); const t = (next[name] ??= { right: 0, wrong: 0, none: 0 }); t[says === null ? 'none' : says === l.right ? 'right' : 'wrong'] += 1; }
    by.set(k, [...h, l]);
  }
  for (const [k, h] of by) {
    const [part, box] = k.split('|'), truth = TRUE_BOX[part].includes(box.split('|')[0]);
    for (const [name, f] of Object.entries(views)) { const says = f(h); const t = (end[name] ??= { true: 0, false: 0, none: 0, falselyRuledOut: 0 }); t[says === null ? 'none' : says === truth ? 'true' : 'false'] += 1; if (truth && says === false) t.falselyRuledOut += 1; }
  }
}
console.log(`lessons: ${streams.map((s) => s.length).join(' + ')}`);
const bad = streams.flat().filter((l) => TRUE_BOX[l.part].includes(l.box.split('|')[0]) && !l.right).length, good = streams.flat().filter((l) => TRUE_BOX[l.part].includes(l.box.split('|')[0])).length;
console.log(`right box blamed (false lessons): ${bad} of ${good} lessons about a right box`);
for (const [n, t] of Object.entries(next)) console.log(`next outcome  ${n.padEnd(9)} right ${t.right}  wrong ${t.wrong}  no view ${t.none}`);
for (const [n, t] of Object.entries(end)) console.log(`final claims  ${n.padEnd(9)} true ${t.true}  false ${t.false}  no view ${t.none}  right box ruled out ${t.falselyRuledOut}`);
