#!/usr/bin/env python3
# term-pty.py: put a shell behind a real pseudo-terminal, so a remote terminal can run full-screen programs (OpenCode among them).
# Node has no pty in its standard library, so this small stdlib-only helper does that one job: Python's pty module allocates the
# terminal, this process shuttles bytes between it and the bridge (term-pty.mjs), and it is the only child that owns the shell.
#
#   python3 -u term-pty.py <cols> <rows> <cwd> <shell> [its arguments, instead of -i]
#
# Frames on stdin and stdout are one JSON object per line; bytes travel as base64 so no encoding, control character or terminal
# escape sequence is ever mangled by the framing:
#   in : {"d":"<base64 bytes to type>"} | {"sz":[cols,rows]} | {"kill":true}
#   out: {"d":"<base64 bytes from the shell>"} | {"exit":<code>}
# It reads no arguments as secrets, writes nothing to disk, and passes the environment it was given unchanged (minus what the
# bridge already removed). A shell that exits ends the helper; a helper that is stopped hangs the shell up with it.
import os
import sys
import pty
import select
import signal
import struct
import fcntl
import termios
import json
import base64


def send(obj):
    try:
        sys.stdout.buffer.write(json.dumps(obj, separators=(',', ':')).encode() + b'\n')
        sys.stdout.buffer.flush()
    except (BrokenPipeError, OSError):
        os._exit(0)


def main():
    try:
        cols, rows, cwd, shell = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
    except (IndexError, ValueError):
        sys.stderr.write('usage: term-pty.py <cols> <rows> <cwd> <shell>\n')
        return 2
    if cols < 1 or rows < 1:
        cols, rows = 80, 24
    env = os.environ.copy()
    env.setdefault('TERM', 'xterm-256color')
    env.setdefault('COLORTERM', 'truecolor')

    pid, fd = pty.fork()
    if pid == 0:
        try:
            os.chdir(cwd)
        except OSError:
            pass
        try:
            os.execvpe(shell, [shell] + (sys.argv[5:] or ['-i']), env)
        except OSError:
            os._exit(127)

    def setsize(c, r):
        try:
            fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', int(r), int(c), 0, 0))
        except OSError:
            pass

    def signal_child(sig):
        try:
            os.kill(pid, sig)
        except OSError:
            pass

    def stop(signum=None, frame=None):
        signal_child(signal.SIGHUP)
        signal_child(signal.SIGTERM)
        os._exit(0)

    setsize(cols, rows)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGHUP, stop)

    stdin = sys.stdin.buffer
    buf = b''
    while True:
        try:
            ready, _, _ = select.select([fd, stdin.fileno()], [], [], 0.5)
        except (OSError, ValueError):
            break
        if fd in ready:
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b''
            if not data:
                break
            send({'d': base64.b64encode(data).decode('ascii')})
        if stdin.fileno() in ready:
            try:
                chunk = os.read(stdin.fileno(), 65536)
            except OSError:
                chunk = b''
            if not chunk:
                signal_child(signal.SIGHUP)
                break
            buf += chunk
            while b'\n' in buf:
                line, buf = buf.split(b'\n', 1)
                if not line.strip():
                    continue
                try:
                    m = json.loads(line)
                except ValueError:
                    continue
                if isinstance(m.get('d'), str):
                    try:
                        os.write(fd, base64.b64decode(m['d']))
                    except (OSError, ValueError):
                        pass
                if isinstance(m.get('sz'), list) and len(m['sz']) == 2:
                    try:
                        setsize(int(m['sz'][0]), int(m['sz'][1]))
                    except (TypeError, ValueError):
                        pass
                    signal_child(signal.SIGWINCH)
                if m.get('kill'):
                    signal_child(signal.SIGHUP)
                    signal_child(signal.SIGTERM)
                    try:
                        _, st = os.waitpid(pid, 0)
                        send({'exit': os.waitstatus_to_exitcode(st) if hasattr(os, 'waitstatus_to_exitcode') else (st >> 8)})
                    except (ChildProcessError, OSError):
                        pass
                    return 0
        try:
            wpid, st = os.waitpid(pid, os.WNOHANG)
        except ChildProcessError:
            wpid, st = pid, 0
        if wpid == pid:
            try:
                while True:
                    more, _, _ = select.select([fd], [], [], 0.05)
                    if not more:
                        break
                    data = os.read(fd, 65536)
                    if not data:
                        break
                    send({'d': base64.b64encode(data).decode('ascii')})
            except OSError:
                pass
            send({'exit': os.waitstatus_to_exitcode(st) if hasattr(os, 'waitstatus_to_exitcode') else (st >> 8)})
            return 0

    try:
        _, st = os.waitpid(pid, 0)
        code = os.waitstatus_to_exitcode(st) if hasattr(os, 'waitstatus_to_exitcode') else (st >> 8)
    except (ChildProcessError, OSError):
        code = 0
    send({'exit': code})
    return 0


if __name__ == '__main__':
    sys.exit(main())
