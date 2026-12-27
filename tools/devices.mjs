// devices.mjs: what differs from one kind of computer to another, in one place: asking for a passphrase, where drives appear, starting at sign-in, names a disk refuses.
// Phones are not here: a phone's browser cannot mount a disk or run this.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(d, e.name)); } catch { return []; } };
/** the drives plugged in now */
export function drives(system = process.platform) {
  if (system === 'darwin') return list('/Volumes');
  if (system === 'win32') return [...'DEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `${c}:\\`).filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  return [...list('/media').flatMap((d) => [d, ...list(d)]), ...list('/run/media').flatMap(list), ...list('/mnt')];
}

/** Windows refuses some names, and takes "a:b" for a hidden part of "a". Those marks become their wide twins (rclone does the same), so the file is there and readable. */
export function nameFor(name, system = process.platform) {
  if (system !== 'win32') return name;
  const wide = name.replace(/[<>:"/\\|?*]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).replace(/[\x00-\x1f]/g, (c) => String.fromCharCode(0x2400 + c.charCodeAt(0)));   // regex-ok: the marks Windows refuses in a file name
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(wide) || /[. ]$/.test(wide) ? `${wide}_` : wide;   // regex-ok: names Windows keeps for itself
}

const text = (cmd, args, more = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], ...more }).replace(/\r?\n$/, '');   // regex-ok: the newline the program adds
/** a hidden answer: a popup, or where there is none the terminal. A popup that was closed is a no, not a reason to ask another way */
export function ask(question, system = process.platform) {
  const ways = system === 'darwin' ? [() => text('osascript', ['-e', `text returned of (display dialog ${JSON.stringify(question)} default answer "" with hidden answer with title "Hyphae" with icon caution)`])]
    : system === 'win32' ? [() => text('powershell', ['-NoProfile', '-STA', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $f=New-Object Windows.Forms.Form -Property @{Text='Hyphae';Width=420;Height=160;StartPosition='CenterScreen';TopMost=$true}; $l=New-Object Windows.Forms.Label -Property @{Text=$env:HYPHAE_ASK;Left=12;Top=12;Width=380;Height=36}; $t=New-Object Windows.Forms.TextBox -Property @{Left=12;Top=52;Width=380;UseSystemPasswordChar=$true}; $b=New-Object Windows.Forms.Button -Property @{Text='OK';Left=316;Top=84;DialogResult='OK'}; $f.Controls.AddRange(@($l,$t,$b)); $f.AcceptButton=$b; if($f.ShowDialog() -ne 'OK'){exit 1}; [Console]::Write($t.Text)`], { env: { ...process.env, HYPHAE_ASK: question } })]
    : [...(process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? [() => text('zenity', ['--password', `--title=${question}`]), () => text('kdialog', ['--title', 'Hyphae', '--password', question])] : []),
      () => text('sh', ['-c', 'exec </dev/tty; printf "%s: " "$1" >/dev/tty; stty -echo; trap "stty echo" EXIT INT TERM; IFS= read -r a; printf "\\n" >/dev/tty; printf "%s\\n" "$a"', 'ask', question])];
  for (const way of ways) try { return way(); } catch (e) { if (e.code !== 'ENOENT') throw new Error('no passphrase was given'); }
  throw new Error('this computer has no way to ask for a passphrase');
}

const NAME = 'org.foldbase.hyphae-drives', xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
/** the small file that starts `watch` at sign-in: { file, text }. Only the Mac also starts it again if it stops */
export function atSignIn(node, me, system = process.platform, home = os.homedir()) {
  if (system === 'darwin') {
    const logs = path.join(home, 'Library', 'Logs', 'hyphae-drives.log');
    return { file: path.join(home, 'Library', 'LaunchAgents', `${NAME}.plist`), text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>${NAME}</string><key>ProgramArguments</key><array>${[node, me, 'watch'].map((x) => `<string>${xml(x)}</string>`).join('')}</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>StandardOutPath</key><string>${xml(logs)}</string><key>StandardErrorPath</key><string>${xml(logs)}</string></dict></plist>
` };
  }
  if (system === 'win32') return { file: path.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'hyphae-drives.cmd'), text: `@chcp 65001 >nul\r\n@start "Hyphae" /min "${node.replaceAll('%', '%%')}" "${me.replaceAll('%', '%%')}" watch\r\n` };
  const q = (s) => `"${s.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;   // regex-ok: the desktop entry format's own quoting
  return { file: path.join(home, '.config', 'autostart', `${NAME}.desktop`), text: `[Desktop Entry]\nType=Application\nName=Hyphae drives\nExec=${q(node)} ${q(me)} watch\nTerminal=false\n` };
}
export function always(on, node, me, system = process.platform) {
  const { file, text: body } = atSignIn(node, me, system), who = system === 'darwin' ? `gui/${process.getuid()}` : '';
  if (who) try { execFileSync('launchctl', ['bootout', `${who}/${NAME}`], { stdio: 'ignore' }); } catch { /* it was not on */ }
  if (!on) { fs.rmSync(file, { force: true }); return 'off'; }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body);
  if (who) execFileSync('launchctl', ['bootstrap', who, file]);
  return `on${who ? '' : ' from the next sign-in'}: sealed drives open in the Hyphae folder of your home when they are plugged in. To undo: always off`;
}

// A drive's passphrase in the Mac's keychain, only if the person says so. As hex, on a pipe: not in an argument. Other systems ask each time.
const KEYCHAIN = 'Hyphae drive';
export const recall = (id) => { if (process.platform !== 'darwin') return null; try { return Buffer.from(text('security', ['find-generic-password', '-s', KEYCHAIN, '-a', id, '-w']), 'hex').toString(); } catch { return null; } };
export function offerToKeep(id, name, pass) {
  if (process.platform !== 'darwin') return;
  let yes = false; try { yes = text('osascript', ['-e', `button returned of (display dialog ${JSON.stringify(`Open ${name} by itself from now on? Its passphrase is then kept in this Mac's keychain.`)} buttons {"Ask me each time", "Open by itself"} default button 2 with title "Hyphae")`]) === 'Open by itself'; } catch { /* closed: no */ }
  if (yes) execFileSync('security', ['-i'], { input: `add-generic-password -U -s "${KEYCHAIN}" -a ${id} -w ${Buffer.from(pass).toString('hex')}\n`, stdio: ['pipe', 'ignore', 'ignore'] });
}
