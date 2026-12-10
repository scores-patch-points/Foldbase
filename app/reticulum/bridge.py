#!/usr/bin/env python3
"""bridge.py: carries eodb's direct-channel frames over Reticulum (https://reticulum.network, pip install rns).

eodb already syncs through a *carrier* (list / get / putNew) and already has a direct channel (app/direct.mjs, app/tcp.mjs): a
length-prefixed UTF-8 frame stream. This process is the whole of the Reticulum seam: it moves those frames, byte for byte, between a
loopback TCP socket and a Reticulum Link. It reads no frame, holds no key and keeps no state. Segments are already AES-256-GCM sealed
by eodb (sealedCarrier) before they get here, so Reticulum's own link encryption is a second layer, not the only one.

  serve    announce a destination; for each incoming Link open a TCP connection to --target (a local directServer) and pipe both ways
  connect  listen on loopback; a local client sends one {"t":"dial","dest":"<32 hex>"} frame, the bridge opens a Link to that
           destination, answers {"t":"up"} (or {"t":"err","m":...}), and then pipes both ways

Every frame crosses as one RNS.Resource (reliable, chunked, compressed, retried), never a bare Packet: a Link Packet is not
retransmitted, and a lost frame would hang an RPC on a slow radio link. The cost is a small advertisement per frame; measured, not tuned.

Not here: a frame is never read or rewritten; no peer discovery beyond an announce; no routing (that is Reticulum's, via a transport node).
"""
import argparse, json, os, socket, struct, sys, threading, time
import RNS

APP, ASPECTS = "eodb", ("space", "sync")
MAX_FRAME = 16 * 1024 * 1024          # a frame bigger than this is refused, not buffered (a hostile peer must not fill memory)


def log(*a):
    print("[eodb-rns]", *a, file=sys.stderr, flush=True)


def read_frame(sock):
    """one length-prefixed frame from a socket, or None at EOF."""
    head = b""
    while len(head) < 4:
        c = sock.recv(4 - len(head))
        if not c:
            return None
        head += c
    (n,) = struct.unpack(">I", head)
    if n > MAX_FRAME:
        raise ValueError("frame too large: %d" % n)
    body = b""
    while len(body) < n:
        c = sock.recv(n - len(body))
        if not c:
            return None
        body += c
    return body


def write_frame(sock, body):
    sock.sendall(struct.pack(">I", len(body)) + body)


def load_identity(path):
    if path and os.path.exists(path):
        return RNS.Identity.from_file(path)
    ident = RNS.Identity()
    if path:
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        ident.to_file(path)
        os.chmod(path, 0o600)           # the private key: owner only, and never in the eodb log
    return ident


class Pipe:
    """one TCP socket <-> one Link. Frames in either direction are opaque bytes."""

    def __init__(self, sock, link):
        self.sock, self.link, self.closed = sock, link, False
        link.set_resource_strategy(RNS.Link.ACCEPT_ALL)
        link.set_resource_concluded_callback(self.from_link)
        link.set_link_closed_callback(lambda _l: self.close())
        threading.Thread(target=self.from_socket, daemon=True).start()

    def from_link(self, resource):
        if resource.status != RNS.Resource.COMPLETE or self.closed:
            return
        try:
            write_frame(self.sock, resource.data.read())
        except OSError:
            self.close()

    def from_socket(self):
        try:
            while not self.closed:
                body = read_frame(self.sock)
                if body is None:
                    break
                RNS.Resource(body, self.link)      # reliable; Reticulum chunks and retries it
        except (OSError, ValueError) as e:
            log("socket side ended:", e)
        self.close()

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.sock.close()
        except OSError:
            pass
        try:
            if self.link.status != RNS.Link.CLOSED:
                self.link.teardown()
        except Exception:
            pass


def report_stamp(dest):
    """Reticulum (1.6.1 measured) makes every new address do a one-time proof-of-work before it may announce (Transport.DESTINATION_VALUE): 17 s to over 2 minutes in Python, and nobody can
    find the address until it is done. It is kept by address, in the Reticulum storage folder, so it is paid once per identity and storage: a second start answers in under a second. This says
    so while it waits, so a long first start is not mistaken for a broken one."""
    if not getattr(RNS.Transport, "STAMP_DESTINATIONS", False):
        return                                           # a Reticulum release without announce stamps: nothing to wait for
    began, said = time.time(), False
    while getattr(dest, "stamp", None) is None:
        if not said and time.time() - began > 1.0:
            said = True
            log("this address has not announced yet: Reticulum asks every new address for a one-time proof-of-work first (seconds to a few minutes). It is kept with the identity, so the next start is instant")
        time.sleep(0.25)
    if said:
        log("announced: the one-time proof-of-work took %.0f s" % (time.time() - began))


def serve(args, identity):
    dest = RNS.Destination(identity, RNS.Destination.IN, RNS.Destination.SINGLE, APP, *ASPECTS)
    if getattr(args, "fresh_identity", False):
        log("no --identity and no --rns-config: this address is new on every start, so it waits for the one-time proof-of-work each time, and a route made from it stops working at the next restart. Pass --identity FILE to keep it")
    host, port = args.target.rsplit(":", 1)
    allow = {bytes.fromhex(h) for h in (args.allow or [])}

    def on_link(link):
        if allow:
            # a Link is anonymous until its peer identifies; with an allow-list, an unidentified or unlisted peer is dropped
            def identified(l, ident):
                if ident.hash not in allow:
                    log("refused identity", RNS.prettyhexrep(ident.hash)); l.teardown(); return
                attach(l)
            link.set_remote_identified_callback(identified)
            threading.Timer(args.identify_within, lambda: link.status == RNS.Link.ACTIVE and not getattr(link, "_eodb", False) and link.teardown()).start()
        else:
            attach(link)

    def attach(link):
        link._eodb = True
        try:
            s = socket.create_connection((host, int(port)), timeout=5); s.settimeout(None)
        except OSError as e:
            log("target unreachable:", e); link.teardown(); return
        Pipe(s, link)

    dest.set_link_established_callback(on_link)
    dest.announce()
    threading.Thread(target=report_stamp, args=(dest,), daemon=True).start()
    log("serving destination", RNS.prettyhexrep(dest.hash), "-> tcp", args.target)
    print(dest.hash.hex(), flush=True)                   # the one line a host reads: the address to put in a route
    while True:
        time.sleep(args.announce_every)
        dest.announce()                                  # announces are rate-limited on slow links: keep this long


def connect(args, identity):
    srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    host, port = args.listen.rsplit(":", 1)
    srv.bind((host, int(port))); srv.listen(8)
    log("dialing for local clients on", args.listen)
    print(srv.getsockname()[1], flush=True)

    def handle(sock):
        try:
            first = read_frame(sock)
            req = json.loads(first or b"{}")
            dest_hash = bytes.fromhex(req["dest"])
            if req.get("t") != "dial" or len(dest_hash) != RNS.Reticulum.TRUNCATED_HASHLENGTH // 8:
                raise ValueError("expected one dial frame with a %d-byte dest" % (RNS.Reticulum.TRUNCATED_HASHLENGTH // 8))
            end = time.time() + args.timeout
            if not RNS.Transport.has_path(dest_hash):
                RNS.Transport.request_path(dest_hash)
                while not RNS.Transport.has_path(dest_hash) and time.time() < end:
                    time.sleep(0.1)
            if not RNS.Transport.has_path(dest_hash):
                raise TimeoutError("no path to %s (it has not been announced where we can hear it; a new address first does a one-time proof-of-work, from seconds to a few minutes, so try again shortly)" % dest_hash.hex())
            remote = RNS.Identity.recall(dest_hash)
            out = RNS.Destination(remote, RNS.Destination.OUT, RNS.Destination.SINGLE, APP, *ASPECTS)
            up = threading.Event()
            link = RNS.Link(out, established_callback=lambda l: up.set())
            if not up.wait(max(0.1, end - time.time())):
                link.teardown(); raise TimeoutError("link to %s did not come up" % dest_hash.hex())
            if args.identify:
                link.identify(identity)
            write_frame(sock, b'{"t":"up"}')
            Pipe(sock, link)
        except Exception as e:
            log("dial failed:", e)
            try:
                write_frame(sock, json.dumps({"t": "err", "m": str(e)}).encode()); sock.close()
            except OSError:
                pass

    while True:
        c, _ = srv.accept()
        threading.Thread(target=handle, args=(c,), daemon=True).start()


def start_reticulum(args):
    """Start or attach. With no --rns-config this is the user's own ~/.reticulum: if rnsd, Sideband or MeshChat is already running there as the
    shared instance, we attach to it and use every interface it has (Wi-Fi discovery, TCP hubs, an RNode radio) with no setup of our own."""
    try:
        # Reticulum logs to stdout by default; our stdout is the one machine-read line (an address or JSON), so its logs go to stderr
        r = RNS.Reticulum(args.rns_config, loglevel=args.loglevel, logdest=lambda line: print(line, file=sys.stderr, flush=True),
                          require_shared_instance=args.require_shared)
    except (SystemExit, Exception) as e:
        if args.require_shared:
            log("instance: refused (no shared Reticulum instance is running; start rnsd, Sideband or MeshChat first)")
            sys.exit(3)
        raise
    mode = "attached" if r.is_connected_to_shared_instance else "shared-host" if r.is_shared_instance else "standalone"
    log("instance:", mode)
    # backup only: the Reticulum release tested here (1.6.1) raises before this point when it cannot attach, and the handler above exits 3;
    # a mutant that disables this line survives the tests, so this line is untested (it guards a future release that does not raise)
    if args.require_shared and mode != "attached":
        log("instance: refused (--require-shared, but this process became", mode + ")"); sys.exit(3)
    return r, mode


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = p.add_subparsers(dest="mode", required=True)
    for name in ("serve", "connect"):
        s = sub.add_parser(name)
        s.add_argument("--rns-config", help="Reticulum config dir (default: the usual ~/.reticulum)")
        s.add_argument("--identity", help="identity file (created if missing). Default: eodb-identity inside the folder named by --rns-config, so the address and its one-time proof-of-work are kept; with neither, a fresh identity each run and nothing written")
        s.add_argument("--loglevel", type=int, default=RNS.LOG_WARNING)
        s.add_argument("--require-shared", action="store_true",
                       help="attach to an already-running Reticulum shared instance (rnsd, Sideband, MeshChat) and refuse to start without one")
    a = sub.choices["serve"]
    a.add_argument("--target", default="127.0.0.1:7771", help="local directServer to pipe each Link into")
    a.add_argument("--allow", action="append", help="identity hash (hex) allowed to link; repeat. Default: anyone (contents are sealed anyway)")
    a.add_argument("--identify-within", type=float, default=10.0)
    a.add_argument("--announce-every", type=float, default=900.0)
    c = sub.choices["connect"]
    c.add_argument("--listen", default="127.0.0.1:7770")
    c.add_argument("--timeout", type=float, default=30.0)
    c.add_argument("--identify", action="store_true", help="identify to the serving side (needed when it has --allow)")
    args = p.parse_args()
    start_reticulum(args)
    # an identity that is kept is a stable address (a route made from it still works after a restart) and a one-time proof-of-work paid once. Only in a folder the caller named: nothing is written to the
    # person's own ~/.reticulum without --identity.
    path = args.identity or (os.path.join(args.rns_config, "eodb-identity") if args.rns_config else None)
    args.fresh_identity = path is None
    ident = load_identity(path)
    if args.mode == "serve":
        serve(args, ident)
    else:
        connect(args, ident)


if __name__ == "__main__":
    main()
