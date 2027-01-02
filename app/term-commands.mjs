// term-commands.mjs: the commands that install and run things around a Foldbase, ready to be put at a prompt (terminal-ui.js). They are written once, in installs.mjs; `pick` takes them from there and
// makes them work from a shell that has just been opened, and `node app/installs.mjs --write` writes what it picked to term-list.mjs: the page needs the list, not everything installs.mjs reads. NOTHING HERE RUNS ANYTHING: a command is typed for the person, who reads it and presses Enter.
import { LIST } from './term-list.mjs';

export const HOME = '~/Foldbase', REPO = 'https://github.com/scores-patch-points/Foldbase.git';
/** what somebody wrote in several lines, as one: each goes on only when the one before worked */
export const oneLine = (text) => String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' && ');   // regex-ok: line ends
const bare = (c) => c.replace(/\s{2,}#\s.*$/, '').trim();   // regex-ok: a shell comment after two spaces or more, as installs.mjs writes them
/** what has to be asked before it: a passphrase is typed unseen, and is not in the command */
const asked = (c) => (c.includes('"$PW"') ? `printf 'Passphrase: '; stty -echo; read -r PW; stty echo; echo; ${c}` : c).replace('https://host', 'https://RELAY');
const here = (c) => `cd ${HOME} && ${c}`;
const starts = (c) => /^(node|npm|npx|pip|python3|cd desktop|open ~)\b/.test(c) && !/<[^>]+>|\.\.\.|\/path\/to|;/.test(c);   // regex-ok: programs, and places that the person still has to fill in

/** first what everything else needs. Each says what it does, in as few words as it can */
const FIRST = [
  { name: 'Get Node', note: 'With nvm, in your own folder', cmd: 'curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash && . ~/.nvm/nvm.sh && nvm install --lts' },
  { name: 'Get Foldbase', note: `Into ${HOME}, or bring it up to date`, cmd: `if [ -d ${HOME} ]; then git -C ${HOME} pull --ff-only; else git clone --depth 1 ${REPO} ${HOME}; fi` },
  { name: 'Is it all there?', note: 'Shows versions, changes nothing', cmd: 'node --version; git --version; uname -sm; df -h ~' },
];
const STORE = [
  { name: 'Store large files here', note: 'This computer as your storage. Put in a password', cmd: here('MAILBOX_TOKEN=PASSWORD node app/mailbox/mailbox.mjs --datadir ~/foldbase-store --big ~/foldbase-store/big --port 8790 --cors') },
  { name: 'Get rclone', note: 'For OneDrive, Box, SFTP and others', cmd: 'mkdir -p ~/bin && curl -fsSLo /tmp/rclone.zip "https://downloads.rclone.org/rclone-current-$(uname -s | sed s/Darwin/osx/ | tr A-Z a-z)-$(uname -m | sed "s/x86_64/amd64/;s/aarch64/arm64/").zip" && unzip -ojq /tmp/rclone.zip "*/rclone" -d ~/bin && ~/bin/rclone version' },
  { name: 'Get the AWS tool', note: 'For AWS and everything that speaks S3', cmd: 'python3 -m venv ~/.awscli && ~/.awscli/bin/pip install -q awscli && ~/.awscli/bin/aws --version' },
];
export function pick(apps) {
  const made = [];
  for (const a of apps) for (const [what, lines] of [['Install', a.install], ['Run', a.run]]) {
    const cmd = (lines || []).map(bare).find(starts); if (cmd && !made.some((m) => m.cmd.endsWith(cmd))) made.push({ name: `${a.label.split(' (')[0]}`, note: what, cmd: /^(npx|pip|open)\b/.test(cmd) ? cmd : asked(here(cmd)) });   // regex-ok: programs that need no folder
  }
  return made;
}
/** [{ group, list: [{ name, note, cmd }] }] */
export const commands = (made = LIST) => [{ group: 'First', list: FIRST }, { group: 'Storage', list: STORE }, { group: 'Foldbase', list: made }];
