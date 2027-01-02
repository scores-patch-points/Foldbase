// term-commands.mjs: the commands that install and run things around a Foldbase, ready to be put at a prompt (terminal-ui.js). They are written once, in installs.mjs; `pick` takes them from there and
// makes them work from a shell that has just been opened, and `node app/installs.mjs --write` writes what it picked to term-list.mjs: the page needs the list, not everything installs.mjs reads. EACH RUNS IN A BOX (term-box.sh). NOTHING HERE RUNS ANYTHING: a command is typed for the person, who reads it and presses Enter.
import { LIST } from './term-list.mjs';

export const HOME = '~/Foldbase', BOX = '~/FoldbaseBox';
/** it runs in the box (term-box.sh): a folder of its own that it cannot see or write out of. Where there is no box, or the system cannot hold one, nothing runs. `~` in there is the box's own */
export const boxed = (cmd) => `sh ${BOX}/term-box.sh '${cmd.replaceAll("'", "'\\''")}'`;
/** what somebody wrote in several lines, as one: each goes on only when the one before worked */
export const oneLine = (text) => String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' && ');   // regex-ok: line ends
const bare = (c) => c.replace(/\s{2,}#\s.*$/, '').trim();   // regex-ok: a shell comment after two spaces or more, as installs.mjs writes them
/** what has to be asked before it: a passphrase is typed unseen, and is not in the command */
const asked = (c) => (c.includes('"$PW"') ? `printf 'Passphrase: '; stty -echo; read -r PW; stty echo; echo; ${c}` : c).replace('https://host', 'https://RELAY');
const here = (c) => `cd ${HOME} && ${c}`;
const starts = (c) => /^(node|npm|npx|pip|python3|cd desktop)\b/.test(c) && !/<[^>]+>|\.\.\.|\/path\/to|;/.test(c);   // regex-ok: programs, and places that the person still has to fill in

/** first what everything else needs. Each says what it does, in as few words as it can */
const get = (what) => `sh ${BOX}/term-box.sh get ${what}`;
const FIRST = [
  { name: 'Make the box', note: `What you install stays in ${BOX}, away from your files. On a Mac it is one .phr file`, cmd: `mkdir -p -m 700 ${BOX} && curl -fsSLo ${BOX}/term-box.sh https://foldbase.org/term-box.sh && sh ${BOX}/term-box.sh make` },
  { name: 'Get Node', note: 'Into the box', cmd: get('node') },
  { name: 'Get Foldbase', note: 'Into the box, or bring it up to date', cmd: get('foldbase') },
];
const STORE = [
  { name: 'Store large files here', note: 'This computer as your storage. Put in a password', cmd: boxed(here('MAILBOX_TOKEN=PASSWORD node app/mailbox/mailbox.mjs --datadir ~/foldbase-store --big ~/foldbase-store/big --port 8790 --cors')) },
  { name: 'Get rclone', note: 'For OneDrive, Box, SFTP and others', cmd: get('rclone') },
  { name: 'Get the AWS tool', note: 'For AWS and everything that speaks S3', cmd: get('aws') },
];
const THE_BOX = [
  { name: 'Go into it', note: 'A shell that sees only the box. Type exit to leave', cmd: `sh ${BOX}/term-box.sh` },
  { name: 'What is in it?', note: 'Changes nothing', cmd: boxed('du -sh ~/* 2>/dev/null; node --version') },
  { name: 'Remove it all', note: 'Everything installed, and every file stored in it', cmd: `sh ${BOX}/term-box.sh remove` },
];
const WINDOW = /install-mac|cd desktop\b/;   // regex-ok: two commands of ours. They make a program with windows of its own, which the box does not let out: they are in app/INSTALL.md, for a terminal of your own
const pip = (c) => c.replace(/^pip install /, 'python3 -m venv ~/python && ~/python/bin/pip install ');   // regex-ok: a command. The system's own Python is out of reach
export function pick(apps) {
  const made = [];
  for (const a of apps) for (const [what, lines] of [['Install', a.install], ['Run', a.run]]) {
    const cmd = (lines || []).map(bare).filter((c) => !WINDOW.test(c)).find(starts); if (cmd && !made.some((m) => m.was === cmd)) made.push({ was: cmd, name: `${a.label.split(' (')[0]}`, note: what, cmd: boxed(/^(npx|pip)\b/.test(cmd) ? pip(cmd) : asked(here(cmd))) });   // regex-ok: programs that need no folder
  }
  return made.map(({ was, ...m }) => m);
}
/** [{ group, list: [{ name, note, cmd }] }] */
export const commands = (made = LIST) => [{ group: 'First', list: FIRST }, { group: 'Storage', list: STORE }, { group: 'Foldbase', list: made }, { group: 'The box', list: THE_BOX }];
