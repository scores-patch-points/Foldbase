# noble-secp256k1: secp256k1 and BIP-340 Schnorr signatures, for Nostr

Why it is here: Nostr events are signed with BIP-340 Schnorr over secp256k1, which browsers do not have. The Ed25519 copy under `vendor/pharos/` has no secp256k1, and is a different release of noble-curves, so this folder is self-contained and does not touch it.

Where it came from (fetched 2026-12-09 from the npm registry, with the owner's yes; integrity checked against the registry's own hash before anything was extracted; no install scripts were run):
- `@noble/curves` 2.5.0, `sha512-5PmvPl+TYtKIANX9oGbLxmwjRI2LDwO4jtu5KdHZxm+jVKpRcs8BGlBj3kZjIPkYnVMyEzEzdSXHtsuhcMuidQ==`, https://registry.npmjs.org/@noble/curves/-/curves-2.5.0.tgz
- `@noble/hashes` 2.5.0 (the exact version curves 2.5.0 depends on), `sha512-SJV8dKyHXdSX3YveupF9LGoP5fzCZVsB0uC9m30zc0b3/K6yElQq4VKAaCnw06yr2/sznoE7FrBBFRVtiUi7nA==`, https://registry.npmjs.org/@noble/hashes/-/hashes-2.5.0.tgz

What was kept: only the files `curves/secp256k1.js` reaches through real imports (14 files). The one change to any file: a package-name import (`@noble/hashes/x.js`) is rewritten to the relative path of the copy here (`../hashes/x.js`). Nothing else is edited. `VENDOR.sha256` lists the checksum of every file here: `cd app/vendor/noble-secp256k1 && sha256sum -c VENDOR.sha256`.

Checked against: the BIP-340 test vectors 0 and 1 (public key, signature, verification, and a one-digit change refused): `app/test/nostr.test.mjs`.

Timing: noble's secret-scalar operations avoid secret-dependent branches, but JavaScript BigInt arithmetic is not constant-time (the same limit noted in `vendor/pharos/ed25519.mjs`). The keys signed with here are throwaway introduction keys, never an account key.

Licenses: MIT, see `LICENSE-noble-curves` and `LICENSE-noble-hashes`.
