#!/usr/bin/env python3
"""sweep.py: the nightly cleanup of a Foldbase Matrix server. Throwaway accounts are made silently by visitors (forms-matrix.mjs register()),
so they are also removed silently: once an account is older than ttl_hours it is deactivated with erase, its rooms are purged and its uploads deleted.
Rules that keep it from doing harm:
  * only accounts named @<visitor_prefix>...:<server_name> are touched; admins never are
  * an account that owns a form (it created a room named "Form") is an inbox: it is skipped, whatever its age
  * a room is purged only if the account made it or it is a "form-reply:" room; a "Form" room is never purged here
  * at most max_per_run accounts per run; counts are printed, account names are not (the journal should not hold them)
Usage: sweep.py [config.json] [--dry-run]. The config holds base (the admin API, on this machine only), token_file, server_name, visitor_prefix, ttl_hours, max_per_run."""
import json, sys, time, urllib.error, urllib.parse, urllib.request

def call(cfg, method, path, body=None):
    req = urllib.request.Request(cfg["base"].rstrip("/") + path, data=None if body is None else json.dumps(body).encode(), method=method,
                                 headers={"Authorization": "Bearer " + cfg["token"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read(); return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except ValueError: return e.code, {}

q = lambda s: urllib.parse.quote(s, safe="")

def visitors_older_than(cfg, now_ms):
    out, frm = [], 0
    while True:
        st, d = call(cfg, "GET", f"/_synapse/admin/v2/users?from={frm}&limit=100&deactivated=false&guests=false&order_by=creation_ts&dir=f")
        if st != 200: raise SystemExit(f"could not list accounts ({st})")
        for u in d.get("users", []):
            n = u.get("name", "")
            if u.get("admin") or not (n.startswith("@" + cfg["visitor_prefix"]) and n.endswith(":" + cfg["server_name"])): continue
            if now_ms - int(u.get("creation_ts", now_ms)) >= cfg["ttl_hours"] * 3600 * 1000: out.append(n)
        nxt = d.get("next_token")
        if nxt is None: break
        frm = nxt
    return out

def sweep_user(cfg, user, dry):
    """returns (rooms purged, skipped as an inbox)"""
    st, d = call(cfg, "GET", f"/_synapse/admin/v1/users/{q(user)}/joined_rooms")
    rooms = d.get("joined_rooms", []) if st == 200 else []
    infos = []
    for r in rooms:
        s2, info = call(cfg, "GET", f"/_synapse/admin/v1/rooms/{q(r)}")
        infos.append((r, (info.get("name") or "") if s2 == 200 else "", info.get("creator") if s2 == 200 else None))
    if any(name == "Form" and creator == user for _, name, creator in infos): return 0, True      # it owns a form: an inbox, not a visitor
    purged = 0
    for r, name, creator in infos:
        if name == "Form" or not (name.startswith("form-reply:") or creator == user): continue
        if not dry: call(cfg, "DELETE", f"/_synapse/admin/v2/rooms/{q(r)}", {"purge": True, "block": False})
        purged += 1
    if not dry:
        for _ in range(50):      # uploads are deleted a hundred at a time
            s3, m = call(cfg, "DELETE", f"/_synapse/admin/v1/users/{q(user)}/media")
            if s3 != 200 or not m.get("deleted_media"): break
        call(cfg, "POST", f"/_synapse/admin/v1/deactivate/{q(user)}", {"erase": True})
    return purged, False

def main(argv):
    args = [a for a in argv if not a.startswith("--")]; dry = "--dry-run" in argv
    cfg = json.load(open(args[0] if args else "/etc/matrix-sweep/sweep.json"))
    cfg.setdefault("max_per_run", 500)
    if "token" not in cfg: cfg["token"] = open(cfg["token_file"]).read().strip()
    now_ms = int(time.time() * 1000); old = visitors_older_than(cfg, now_ms)[: cfg["max_per_run"]]
    swept = rooms = inboxes = 0
    for u in old:
        p, inbox = sweep_user(cfg, u, dry)
        if inbox: inboxes += 1
        else: swept += 1; rooms += p
    print(f"{'would sweep' if dry else 'swept'} {swept} throwaway accounts, {rooms} rooms; kept {inboxes} inboxes; {len(old)} were older than {cfg['ttl_hours']} h")

if __name__ == "__main__": main(sys.argv[1:])
