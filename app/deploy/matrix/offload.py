#!/usr/bin/env python3
"""Move older temporary uploads to the encrypted cold store, keep a small encrypted backup, remove what has expired.

Runs on the Matrix server as the synapse user. Standard library only. Prints counts only (never a name, id or path).

What it does, in this order:
  1. Refuses to run unless the cold store is really mounted (a marker file we put there ourselves).
  2. Makes sure every upload older than `hot_hours` has a copy in the cold store of the same size, then removes the local copy.
     Synapse itself serves a missing local file from the cold store (media_storage_providers), so nothing changes for a visitor.
  3. Removes cold copies Synapse no longer lists (its own 7-day retention deleted the row).
  4. Once a day, writes an encrypted backup of the database and the server's secrets, and keeps the newest `keep_backups`.
  5. If the cold store is over `max_bytes`, or its disk has less than `reserve_bytes` free, stops copying (and says so); nothing is deleted to make room.
  6. Sets a flag file when transit storage is full (the cold store or the local disk is out of room) and removes it when there is room again. The
     Matrix server reads the flag and refuses new uploads with an answer the app turns into "transit storage is full, connect live".
Key rotation is by epoch: `cold` may be a list. The first is the current store (written to); the others are older stores under an
older key, which Synapse still reads from (media_storage_providers) and this job only drains of expired files, until `offload-keys retire` removes them.
The cold store is a gocryptfs view of a directory on another machine; that machine holds ciphertext only.
"""
import json, os, shutil, subprocess, sys, tarfile, tempfile, time, datetime

def load(path):
    cfg = {"local": "/var/lib/matrix-synapse/media", "cold": "/srv/offload/plain", "marker": ".foldbase-offload",
           "hot_hours": 24, "max_bytes": 500 * 10**9, "reserve_bytes": 5 * 2**30, "flag": None, "keep_backups": 3, "backup_every_hours": 20,
           "dbname": "synapse", "secrets": ["/etc/matrix-synapse"], "dry": False, "require_mount": True}
    if path and os.path.exists(path): cfg.update(json.load(open(path)))
    cfg["colds"] = cfg["cold"] if isinstance(cfg["cold"], list) else [cfg["cold"]]; cfg["cold"] = cfg["colds"][0]      # the first is the current store
    return cfg

def mounted(cfg, cold=None):
    # the marker proves we are looking at the cold store, not at an empty folder on the local disk
    cold = cold or cfg["cold"]
    return os.path.isfile(os.path.join(cold, cfg["marker"])) and (os.path.ismount(cold) or not cfg["require_mount"])

def db_ids(cfg):
    out = subprocess.run(["psql", "-At", "-d", cfg["dbname"], "-c", "select media_id from local_media_repository"], capture_output=True, text=True, timeout=120)
    if out.returncode: raise RuntimeError("database not readable")
    return set(out.stdout.split())

def media_files(root):
    base = os.path.join(root, "local_content")
    for d, _, fs in os.walk(base):
        for f in fs:
            p = os.path.join(d, f); rel = os.path.relpath(p, base).split(os.sep)
            if len(rel) == 3: yield p, "".join(rel)

def offload(cfg, counts):
    cold_media = os.path.join(cfg["cold"], "media"); now = time.time(); used = tree_size(cold_media)
    for p, mid in media_files(cfg["local"]):
        st = os.stat(p)
        if now - st.st_mtime < cfg["hot_hours"] * 3600: counts["kept_local_fresh"] += 1; continue
        dst = os.path.join(cold_media, os.path.relpath(p, cfg["local"]))
        have = os.path.isfile(dst) and os.path.getsize(dst) == st.st_size
        if not have:
            if used + st.st_size > cfg["max_bytes"] or free_bytes(cold_media) - st.st_size < cfg["reserve_bytes"]: counts["held_back_cap"] += 1; continue
            if cfg["dry"]: counts["would_copy"] += 1; continue
            os.makedirs(os.path.dirname(dst), exist_ok=True); tmp = dst + ".part"; shutil.copyfile(p, tmp); os.replace(tmp, dst)
            if os.path.getsize(dst) != st.st_size: counts["copy_failed"] += 1; continue
            used += st.st_size; counts["copied"] += 1
        if cfg["dry"]: counts["would_free"] += 1; continue
        os.remove(p); counts["freed_local"] += 1; counts["bytes_freed"] += st.st_size

def free_bytes(path):
    # the real room on the cold store's disk, as the filesystem reports it (a fixed-size partition makes this the owner's cap)
    probe = path
    while not os.path.exists(probe): probe = os.path.dirname(probe)
    s = os.statvfs(probe); return s.f_bavail * s.f_frsize

def full_flag(cfg, counts):
    # transit is full when nothing more can be placed anywhere: the cold store is at its cap or reserve AND the local disk is short too, or either has run out outright
    cold_free = free_bytes(os.path.join(cfg["cold"], "media")); local_free = free_bytes(cfg["local"]); cap_left = cfg["max_bytes"] - tree_size(os.path.join(cfg["cold"], "media"))
    full = min(cold_free, cap_left) < cfg["reserve_bytes"] or local_free < cfg["reserve_bytes"]
    counts["transit_full"] = int(full)
    if cfg.get("flag") and not cfg["dry"]:
        if full: open(cfg["flag"], "w").close()
        elif os.path.exists(cfg["flag"]): os.remove(cfg["flag"])

def tree_size(root):
    n = 0
    for d, _, fs in os.walk(root):
        for f in fs:
            try: n += os.path.getsize(os.path.join(d, f))
            except OSError: pass
    return n

def prune(cfg, counts):
    live = db_ids(cfg)
    for cold in cfg["colds"]:
        if not mounted(cfg, cold): counts["older_store_not_mounted"] += cold != cfg["cold"]; continue      # an older store that is down is left alone, never an error
        root = os.path.join(cold, "media")
        for p, mid in list(media_files(root) if os.path.isdir(root) else []):
            if mid in live: continue
            if cfg["dry"]: counts["would_remove_expired"] += 1; continue
            os.remove(p); counts["removed_expired"] += 1

def backup(cfg, counts):
    bdir = os.path.join(cfg["cold"], "backups"); os.makedirs(bdir, exist_ok=True)
    mine = sorted(f for f in os.listdir(bdir) if f.startswith("matrix-") and f.endswith(".tar"))
    if mine and time.time() - os.path.getmtime(os.path.join(bdir, mine[-1])) < cfg["backup_every_hours"] * 3600: counts["backup"] = "recent"; return
    if cfg["dry"]: counts["backup"] = "would write"; return
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S"); final = os.path.join(bdir, "matrix-%s.tar" % stamp); tmp = final + ".part"
    work = tempfile.mkdtemp(prefix="offload-", dir="/dev/shm" if os.path.isdir("/dev/shm") else None)      # memory-backed on the server: a plain dump never touches the disk
    try:
        dump = os.path.join(work, "synapse.dump")
        r = subprocess.run(["pg_dump", "-Fc", "-d", cfg["dbname"], "-f", dump], capture_output=True, timeout=1800)
        if r.returncode: raise RuntimeError("database dump failed")
        with tarfile.open(tmp, "w") as t:
            t.add(dump, "synapse.dump")
            for s in cfg["secrets"]:
                if os.path.exists(s): t.add(s, os.path.basename(s))
        os.replace(tmp, final); counts["backup"] = "written"; counts["backup_bytes"] = os.path.getsize(final)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        if os.path.exists(tmp): os.remove(tmp)
    mine = sorted(f for f in os.listdir(bdir) if f.startswith("matrix-") and f.endswith(".tar"))
    for old in mine[:-cfg["keep_backups"]]: os.remove(os.path.join(bdir, old)); counts["old_backups_removed"] += 1

class Counts(dict):
    def __missing__(self, k): return 0

def live_in(cfg, folder):
    # how many files in `folder` (an older store) Synapse still lists: retiring that store is safe only at zero
    root = os.path.join(folder, "media"); live = db_ids(cfg)
    return sum(1 for _, mid in (media_files(root) if os.path.isdir(root) else []) if mid in live)

def main(argv):
    if "--live-in" in argv:
        i = argv.index("--live-in"); cfg = load(argv[1] if argv[1] != "--live-in" else None)
        if not mounted(cfg, argv[i + 1]): print("not mounted"); return 3
        print(live_in(cfg, argv[i + 1])); return 0
    dry = "--dry-run" in argv; args = [a for a in argv[1:] if not a.startswith("--")]
    cfg = load(args[0] if args else "/etc/foldbase-offload/offload.json"); cfg["dry"] = dry or cfg["dry"]; counts = Counts()
    if not mounted(cfg): print("cold store is not mounted; nothing done"); return 3
    try:
        prune(cfg, counts); offload(cfg, counts); backup(cfg, counts); full_flag(cfg, counts)
    except Exception as e:
        print("stopped:", type(e).__name__, "(counts so far)", dict(counts)); return 1
    counts["cold_bytes_now"] = tree_size(os.path.join(cfg["cold"], "media")); counts["stores"] = len(cfg["colds"])
    print(("dry run: " if cfg["dry"] else "") + ", ".join("%s %s" % (k.replace("_", " "), v) for k, v in counts.items())); return 0

if __name__ == "__main__": sys.exit(main(sys.argv))
