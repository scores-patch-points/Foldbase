A copy of the OpenCode server may be put here, for the app to start when nothing answers on this computer (app/oc-local.mjs).

It is not committed: the binary is about 200 MB, per platform, and a stale copy would be worse than none. Put it at
  bin/opencode
and make it executable (chmod 755).

    node app/vendor/opencode/install.mjs --from /path/to/opencode     copy one you already have
    node app/vendor/opencode/install.mjs --from https://…/opencode    fetch one (https only)
    node app/vendor/opencode/install.mjs --check                      is there a usable one, and which version

The installer runs what it was given with --version and refuses it if it will not start, so what ends up here is at least a
program that runs. It does not check a signature: take the binary from a source you trust.

The app does not start this with `--service`: it gives it a port and a password of its own (app/oc-local.mjs), because a copy
started with `--service` in a fresh folder can attach to something else or write nothing at all. A copy put here is only the
fallback: a server already running on this computer is used first, and a device in the pocket (EODB_OPENCODE_POCKET) first of all.

EODB_OPENCODE_BIN names a copy somewhere else instead; EODB_OPENCODE_URL says where a server is, and then nothing is started at all.
