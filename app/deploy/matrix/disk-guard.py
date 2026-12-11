#!/usr/bin/env python3
"""disk-guard: sets a flag file when the local disk is nearly full, and clears it when there is room again. Standard library only. Prints only when the state changes.

The transit rules (foldbase_transit.py) refuse every new upload while a flag file exists, so the app can tell the person that transit storage is full and they
must connect live. The offload job sets its own flag when the cold store is full; this guard works with no cold store at all, because the disk that holds the
database is the one thing a flood of free accounts could otherwise fill. It uses its own flag file so the two never clear each other's.

Two numbers, with a gap between them so the flag does not flap: `--reserve-bytes` (set the flag below this much free) and `--resume-bytes` (clear it above this).
Typed gap: both are the owner's to set, not measured. The units' defaults come from one rule, written next to them: the most that can arrive between two looks
(the look interval times the link's nominal rate, not measured) plus room for the database to work in.
If no path can be read at all, the guard fails closed: it sets the flag.
"""
import argparse
import os
import sys


def free_bytes(paths):
    lowest = None
    for p in paths:
        try:
            s = os.statvfs(p)
        except OSError:
            continue      # a folder this user cannot reach is skipped; at least one must answer
        free = s.f_bavail * s.f_frsize
        lowest = free if lowest is None else min(lowest, free)
    return lowest


def main(argv):
    a = argparse.ArgumentParser()
    a.add_argument("--path", action="append", help="a folder on a disk to watch (repeat for several; the lowest free space counts)")
    a.add_argument("--flag", required=True)
    a.add_argument("--reserve-bytes", type=int, required=True)
    a.add_argument("--resume-bytes", type=int, required=True)
    o = a.parse_args(argv[1:])
    if o.resume_bytes < o.reserve_bytes:
        print("resume-bytes must not be below reserve-bytes", file=sys.stderr)
        return 2
    free = free_bytes(o.path or ["/var/lib/matrix-synapse"])
    flagged = os.path.exists(o.flag)
    if free is None:
        if not flagged:
            open(o.flag, "w").close()
            print("transit is full: the disk cannot be read, so uploads are refused")
        return 0
    gib = lambda n: "%.1f GiB" % (n / 2**30)
    if not flagged and free < o.reserve_bytes:
        open(o.flag, "w").close()
        print("transit is full: local disk has %s free, below the %s reserve" % (gib(free), gib(o.reserve_bytes)))
    elif flagged and free >= o.resume_bytes:
        os.remove(o.flag)
        print("transit has room again: local disk has %s free" % gib(free))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
