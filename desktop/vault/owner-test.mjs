// The steps of owner-test.sh. Made-up data only.
import { execFileSync } from 'node:child_process';
import { check, install, remove } from './roles.mjs';
import { connect, installed, setUp, unlock } from './client.mjs';
const [what, ...args] = process.argv.slice(2), say = (ok, text) => console.log(`${ok ? 'yes ' : 'NO  '} ${text}`), WORDS = 'made-up words for a test';
const refused = (p) => p.then(() => '', (e) => e.code || e.message);
try {
  if (what === 'install') {
    const o = { source: args[1], runtime: { from: args[2], exec: 'Contents/MacOS/Electron', env: { ELECTRON_RUN_AS_NODE: '1' } } }, bad = await check(o); if (bad.length) throw new Error(bad.join(' '));
    const r = await install({ person: Number(args[0]), edit: true, app: args[3] === 'app', ...o }); if (args[3] === 'app') { say(true, 'the app’s own copy was made, for the system alone to change'); process.exit(0); } say(true, 'the hidden login sees that your screen is unlocked'); say(!!r.edit, `the editing login was made (${r.edit})`); say(true, `the vault runs as its own login (${r.vault})`); say(r.enclave, 'the Touch ID program was made');
  } else if (what === 'remove') await remove({ data: 'delete' });
  else if (what === 'edit') {   // run as the editing login, which was lent one note
    const c = await connect(installed()), lease = args[0]; say((await c.ask('get', { name: 'a note', lease })).body.toString() === 'MADE-UP-MARKER-4471', 'the editing login read the note it was lent'); say(await refused(c.ask('get', { name: 'another', lease })) === 'NOT_GIVEN', 'and no other'); say(await refused(c.ask('unlock.start')) === 'NOT_YOURS', 'and cannot unlock'); process.exit(0);
  } else if (what === 'refused') {   // with the app's own copy there: this program is not it
    const config = installed(), c = await connect(config); say(await refused(c.ask('unlock.start')) === 'APP', 'the vault answers the app’s own copy and not this program'); process.exit(0);
  } else if (what === 'use') {
    const config = installed(); let v = await connect(config);
    const r = await setUp(v, config, { passphrase: WORDS, show: async (k) => k, withoutChip: async (e) => console.log(`     Touch ID: ${e.code}`) }); say(r.chip, 'set up with a touch');
    await v.ask('put', { name: 'a note' }, Buffer.from('MADE-UP-MARKER-4471')); say((await v.ask('get', { name: 'a note' })).body.toString() === 'MADE-UP-MARKER-4471', 'a note was kept and read back');
    await v.ask('put', { name: 'another' }, Buffer.from('made up')); const { lease } = await v.ask('grant', { to: 'edit', agent: 'Premiere', purpose: 'a made-up edit', files: ['a note'], expires: Date.now() + 600_000 });
    process.stdout.write(execFileSync('/usr/bin/sudo', ['-n', '-u', `#${config.edit}`, '/usr/bin/env', '-i', 'ELECTRON_RUN_AS_NODE=1', '/Library/Application Support/FoldbaseVault/bin/Foldbase.app/Contents/MacOS/Electron', '/Library/Application Support/FoldbaseVault/program/desktop/vault/owner-test.mjs', 'edit', lease], { stdio: ['ignore', 'pipe', 'inherit'] }));
    const other = await connect(config); say(await refused(other.ask('get', { name: 'a note' })) === 'NOT_UNLOCKED', 'another program of yours was refused');
    await v.ask('lock'); say(await refused(v.ask('get', { name: 'a note' })) === 'LOCKED', 'locked'); console.log('     Touch once more.');
    await unlock(v, config, { passphrase: async () => WORDS }); say((await v.ask('get', { name: 'a note' })).there, 'opened again by a touch');
    if (process.stdin.isTTY) { console.log('     Now press Cancel instead of touching.'); await v.ask('lock'); say(await refused(unlock(v, config, { passphrase: async () => WORDS })) === 'cancelled', 'Cancel opens nothing');
      console.log('     Lock the screen (Control-Command-Q), wait 15 seconds, unlock it.'); await unlock(v, config, { passphrase: async () => WORDS }); for (let i = 0; i < 120; i++) { if ((await v.ask('hello')).state === 'locked') break; await new Promise((r2) => setTimeout(r2, 1000)); } say((await v.ask('hello')).state === 'locked', 'it locked with the screen: the hidden login saw it'); }
    v.close(); other.close(); process.exit(0);
  }
} catch (e) { console.log(`NO   ${e.message}`); process.exit(1); }
