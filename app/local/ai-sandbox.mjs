// ai-sandbox.mjs: the macOS sandbox an AI tool is started in. It shuts folders, disks and the ways a program asks something outside the sandbox to act for it.
// Apple marks sandbox-exec as deprecated; it works on macOS 14.5 and may stop in a later one. ai-run.mjs therefore tries it before every start and stops if it does not hold.
import fs from 'node:fs';
import path from 'node:path';

const s = (p) => JSON.stringify(String(p));
/** a folder by the names a program may call it: as given, by its real path, and through the data volume */
export const names = (p) => { let real = path.resolve(p); try { real = fs.realpathSync(real); } catch { let up = path.dirname(real), rest = path.basename(real); while (up !== '/') { try { real = path.join(fs.realpathSync(up), rest); break; } catch { rest = path.join(path.basename(up), rest); up = path.dirname(up); } } } return [...new Set([path.resolve(p), real])].flatMap((x) => (x.startsWith('/System/Volumes/Data/') ? [x] : [x, `/System/Volumes/Data${x}`])); };

// programs that get another, unsandboxed, program to do something
const HELPERS = ['/bin/launchctl', '/usr/bin/open', '/usr/bin/osascript', '/usr/bin/crontab', '/usr/bin/at', '/usr/bin/batch', '/usr/bin/automator', '/usr/bin/shortcuts', '/usr/bin/hdiutil', '/usr/sbin/diskutil', '/usr/bin/sudo', '/usr/bin/su', '/usr/bin/login', '/usr/bin/ssh', '/usr/bin/security', '/usr/bin/tmutil', '/usr/bin/lldb', '/usr/sbin/screencapture'];
const SERVICES = ['com.apple.coreservices.appleevents', 'com.apple.coreservices.launchservicesd', 'com.apple.coreservices.quarantine-resolver', 'com.apple.diskimages', 'com.apple.DiskArbitration.diskarbitrationd', 'com.apple.backupd', 'com.apple.pasteboard.1', 'com.apple.windowserver.active', 'com.apple.CoreServices.coreservicesd', 'com.apple.SecurityServer', 'com.apple.securityd.xpc', 'com.apple.xpc.smd'];
// files in a home that some later program runs or trusts
const LATER = ['Library/LaunchAgents', 'Applications', '.ssh', '.config/fish', '.oh-my-zsh', '.local/bin', 'bin'];
const LATER_FILES = ['.zshrc', '.zshenv', '.zprofile', '.zlogin', '.zlogout', '.bashrc', '.bash_profile', '.profile', '.gitconfig'];

/** The `_IO "t" 114` below is TIOCSTI: typing into the terminal the tool was started in, which the person's own shell would then run.
 *  `shut`: folders, disks and images it may not touch. `doors`: the sockets it may speak to. `localhost`: let it reach other programs on this Mac by port. */
export function profile({ home, uid = 0, shut = [], doors = [], localhost = false }) {
  const all = [...new Set(shut.flatMap(names))], under = (list) => list.map((p) => `(subpath ${s(p)})`).join(' ');
  // the folders a shut one is in: copied whole in one step (clonefile) or renamed, they would carry it to a name the rules do not know
  const above = [...new Set(all.flatMap((p) => { const up = []; for (let d = path.dirname(p); d !== '/'; d = path.dirname(d)) up.push(d); return up; }))];
  return `(version 1)
(allow default)
(deny file-read* file-write* file-link (regex #"^/dev/r?disk"))
(deny file-write* file-link ${under([...LATER.map((p) => path.join(home, p)), '/Library', '/Applications', '/opt/homebrew', '/usr/local'])} ${LATER_FILES.map((p) => `(literal ${s(path.join(home, p))})`).join(' ')})
(deny process-exec* ${HELPERS.map((p) => `(literal ${s(p)})`).join(' ')})
(deny mach-lookup ${SERVICES.map((n) => `(global-name ${s(n)})`).join(' ')} (global-name-regex #"^com\\.apple\\.(lsd|diskimages|coreservices\\.launch)"))
(deny file-ioctl (ioctl-command (_IO "t" 114)))
(deny appleevent-send) (deny job-creation) (deny mach-priv-task-port) (deny process-info* (target others))
(allow process-info* (target self))
(deny network-outbound (remote unix-socket))
(allow network-outbound (literal "/private/var/run/mDNSResponder") (literal "/private/var/run/syslog"))
${localhost ? '' : '(deny network-outbound (remote ip "localhost:*"))\n'}${all.length ? `(deny file-read* file-write* file-link process-exec* ${under(all)})\n(deny network* ${under(all)})\n(deny file-clone file-write-unlink ${above.map((p) => `(literal ${s(p)})`).join(' ')})\n` : ''}${doors.length ? `(allow network-outbound ${doors.flatMap(names).map((p) => `(literal ${s(p)})`).join(' ')})\n(allow file-read-metadata file-read-data file-write-data ${doors.flatMap(names).map((p) => `(literal ${s(p)})`).join(' ')})\n` : ''}`;
}
