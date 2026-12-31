# Copied 2026-12-25, unchanged, from exam/lib/watch.pl.
# (A limit on CPU time was tried first, ulimit -t: macOS counted a run of five seconds with very many short threads as
# minutes and killed it. So the second guard is an alarm, which outlives exec and this watcher.)
# watch.pl <seconds> <parent pid> <command...>: starts the command in a process group of its own and ends that whole
# group when the command finishes, when the time is up (exit 124), when the parent is gone (125), or on TERM (126).
use strict; use POSIX ':sys_wait_h';
my ($seconds, $parent, @cmd) = @ARGV;
my $asked = 0;
$SIG{TERM} = $SIG{INT} = $SIG{HUP} = sub { $asked = 1 };
my $end = time() + $seconds;
my $pid = fork();
die "cannot start\n" unless defined $pid;
if ($pid == 0) { $SIG{$_} = 'DEFAULT' for qw(TERM INT HUP); setpgrp(0, 0); alarm($seconds + 10); exec @cmd; exit 127; }
setpgrp($pid, $pid); # said on both sides, so that it holds whichever runs first
my $code;
until (defined $code) {
  my $got = waitpid($pid, WNOHANG);
  if ($got == $pid) { $code = ($? & 127) ? 128 + ($? & 127) : $? >> 8; last; }
  if ($asked) { $code = 126; last; }
  if (time() >= $end) { $code = 124; last; }
  if (getppid() != $parent) { $code = 125; last; }
  select(undef, undef, undef, 0.1);
}
kill('KILL', -$pid);
waitpid($pid, 0);
exit $code;
