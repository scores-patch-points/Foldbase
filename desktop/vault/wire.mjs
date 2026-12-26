// wire.mjs: how the vault and its callers speak, and how each learns who the other is.
//   A message: [4: head length][4: body length][head: JSON][body: bytes].
import { spawn } from 'node:child_process';

export const HEAD = 256 * 1024, BODY = 256 * 1024 * 1024;   // typed gap: hand-set, more than one stream of a space's files. Only a connection that unlocked may send a body
export function encode(head, body = new Uint8Array(0)) {
  const h = Buffer.from(JSON.stringify(head)), n = Buffer.alloc(8); if (h.length > HEAD || body.length > BODY) throw Object.assign(new Error('too big'), { code: 'TOO_BIG' });
  n.writeUInt32BE(h.length, 0); n.writeUInt32BE(body.length, 4); return Buffer.concat([n, h, body]);
}
/** feeds whole messages to `take(head, body)`; a message that breaks the rules ends the connection */
export function decoder(take, { body: mostBody = () => BODY, bad }) {
  let parts = [], have = 0, need = 8, sizes = null;
  return (chunk) => {
    parts.push(chunk); have += chunk.length;
    while (have >= need) {
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      if (!sizes) { sizes = [all.readUInt32BE(0), all.readUInt32BE(4)]; if (sizes[0] > HEAD || sizes[1] > mostBody()) return bad(); need = 8 + sizes[0] + sizes[1]; parts = [all]; continue; }
      let head; try { head = JSON.parse(all.subarray(8, 8 + sizes[0]).toString('utf8')); } catch { return bad(); }
      if (!head || typeof head !== 'object' || Array.isArray(head)) return bad();
      const body = all.subarray(8 + sizes[0], need), rest = all.subarray(need); parts = rest.length ? [rest] : []; have = rest.length; need = 8; sizes = null;
      take(head, body);
    }
  };
}

// Node cannot ask who is at the other end of a local socket. macOS has perl, which can: getsockopt(SOL_LOCAL, LOCAL_PEERCRED), what getpeereid itself uses.
// Handing the socket over leaves it blocking for us as well (measured: one long message then stops the whole service), so it is made non-blocking again (F_SETFL, O_NONBLOCK) before the answer.
const ASK = 'open(S,"+<&=3") or exit 1; my $c=getsockopt(S,0,1) or exit 1; my ($v,$u)=unpack("LL",$c); $v==0 or exit 1; fcntl(S,4,(fcntl(S,3,0)||0)|4) or exit 1; print $u;';
/** the login at the other end of a connected socket, as the system knows it, or null. Call before reading; resume the socket after */
export const peerUid = (socket) => new Promise((yes) => {
  let said = '', c; try { c = spawn('/usr/bin/perl', ['-e', ASK], { stdio: ['ignore', 'pipe', 'ignore', socket], env: {}, timeout: 20_000 }); } catch { return yes(null); }
  c.stdout.on('data', (d) => { said += d; }); c.on('error', () => yes(null));
  c.on('close', (code) => yes(code === 0 && said !== '' && String(Number(said)) === said ? Number(said) : null));
});

// WHICH PROGRAM it is: the last process that used the other end (LOCAL_PEERPID), and the file it runs (proc_info, which answers for any login). Measured: a program that connects, hands the socket to
// another and then becomes the real app is seen for what it is, as soon as the other one has written: what is asked is who wrote last. So this is asked after a message, never at the connection.
const PROGRAM = 'open(S,"+<&=3") or exit 1; my $c=getsockopt(S,0,2) or exit 1; my $p=unpack("i",$c); my $b="\\0"x4096; my $r=syscall(336,2,$p,11,0,$b,4096); fcntl(S,4,(fcntl(S,3,0)||0)|4) or exit 1; $r==0 or exit 1; print unpack("Z*",$b);';
/** the file the program at the other end runs, or null */
export const peerProgram = (socket) => new Promise((yes) => {
  let said = '', c; try { c = spawn('/usr/bin/perl', ['-e', PROGRAM], { stdio: ['ignore', 'pipe', 'ignore', socket], env: {}, timeout: 20_000 }); } catch { return yes(null); }
  c.stdout.on('data', (d) => { said += d; }); c.on('error', () => yes(null)); c.on('close', (code) => yes(code === 0 && said ? said : null));
});
