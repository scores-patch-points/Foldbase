#!/usr/bin/env node
// The command. See USE.md. It reads the words typed, calls session.mjs or find.mjs, and prints.
// Leaves: 0 done (all tests pass, or the thing asked was done), 1 not all done, 2 it could not start.
// Does NOT: decide anything itself, or write to a repo without --write.
import { fix, add, apply, undo, why, again, report } from './session.mjs';
import { find } from './find.mjs';

const HELP = `audrey: mends and writes small JavaScript, checked by your tests. No language model.

  fix <repo> [--test "node --test test/"] [--write]      make failing tests pass
  add <repo> --file src/a.mjs --name fn --example 'fn(1, 2) => 3' --example ... [--write]
                                                         write a function from examples
  find <repo> <words...>                                 where in the code
  why [session] [--all]                                  what the last session expected, tried and saw
  undo [session]                                         take back the last thing written with --write
  replay [session]                                       do a session again and compare

Also: --seed n (1), --runs n (120: the most test runs). Without --write nothing in your repo changes.`;
const FLAGS = { fix: ['test', 'write', 'seed', 'runs'], add: ['test', 'write', 'seed', 'runs', 'file', 'name', 'example'], find: [], why: ['all'], undo: [], replay: [] };

function read(argv) {
  const [verb, ...rest] = argv, opt = { example: [] }, words = [];
  if (!verb || verb === 'help' || verb === '--help') return { verb: 'help' };
  if (!FLAGS[verb]) throw new Error(`I do not know "${verb}". Try: audrey help`);
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) { words.push(rest[i]); continue; }
    const name = rest[i].slice(2);
    if (!FLAGS[verb].includes(name)) throw new Error(`${verb} has no --${name}`);
    if (name === 'write' || name === 'all') { opt[name] = true; continue; }
    if (rest[i + 1] === undefined) throw new Error(`--${name} needs a value`);
    const v = rest[++i];
    if (name === 'example') opt.example.push(v);
    else if (name === 'seed' || name === 'runs') { if (!/^\d+$/.test(v)) throw new Error(`--${name} needs a whole number`); opt[name] = Number(v); }
    else opt[name] = v;
  }
  return { verb, words, opt };
}

async function main(argv) {
  const { verb, words, opt } = read(argv);
  if (verb === 'help') { console.log(HELP); return 0; }
  if (verb === 'fix' || verb === 'add') {
    if (words.length !== 1) throw new Error(`${verb} needs one repo folder`);
    const { write, example, ...rest } = opt;
    const s = await (verb === 'fix' ? fix({ repo: words[0], ...rest }) : add({ repo: words[0], example, ...rest }));
    console.log(report(s));
    if (!s.diff && write) console.log('\nNothing was written to your repo: there is no change to write.');
    if (s.diff) {
      console.log('');
      if (!write) console.log(s.writable.ok ? 'Nothing was written to your repo. Run the same line with --write to apply this.' : 'Nothing was written to your repo.');
      else { const w = apply(s); console.log(w.ok ? `Written: ${w.files.join(', ')}. To take it back: audrey undo ${Number(s.id)}` : w.partly ? `Not all written: ${w.why}.` : `Nothing was written to your repo: ${w.why}.`); if (!w.ok) return 1; }
    }
    return s.ok ? 0 : 1;
  }
  if (verb === 'find') {
    if (words.length < 2) throw new Error('find needs a repo folder and some words');
    const r = find(words[0], words.slice(1));
    for (const h of r.hits) console.log(`${h.file}:${h.line}  ${h.name ?? ''}\n    ${h.text}\n    ${h.why.join(', ')}${h.usedIn?.length ? `; also in ${h.usedIn.join(', ')}` : ''}`);
    if (!r.hits.length) console.log('Nothing in the repo answers to those words.');
    if (r.unseen.length) console.log(`Nowhere in the repo: ${r.unseen.join(', ')}`);
    return r.hits.length ? 0 : 1;
  }
  const id = words[0] ?? null;
  if (verb === 'why') { console.log(why({ id, all: !!opt.all })); return 0; }
  if (verb === 'undo') { const u = undo({ id }); console.log(u.ok ? `Undone (session ${u.id}): ${u.files.join(', ')} in ${u.repo} as before.` : `Not undone: ${u.why}.`); return u.ok ? 0 : 1; }
  const r = await again({ id });
  console.log(r.same ? `The same ${r.edits} edit(s), in the same order.` : `Not the same: they part at edit ${r.firstDifference + 1} of ${r.edits}. (If that session was written to the repo, the repo is no longer what it was.)`);
  return r.same ? 0 : 1;
}
try { process.exitCode = await main(process.argv.slice(2)); } catch (e) { console.error(`I could not start: ${e.message}`); process.exitCode = 2; }
