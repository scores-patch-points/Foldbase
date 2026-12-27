# opaque: the password check (RFC 9807)

Used by `app/keys/ins-figure/merge-auth.mjs`, and loaded only when two devices are being merged.

`@serenity-kit/opaque` 1.1.0, MIT (LICENSE beside this), from https://registry.npmjs.org/@serenity-kit/opaque/-/opaque-1.1.0.tgz,
`sha512-Y6v/+hRMn0MdMEk5+/ArM0vPIiFfFEbdTZc7oAx+cWyvGODGezAQ/sMjXBVogf7NsS9z9EV0Ve5paZCVULuedw==` (checked before it was opened, 26 Dec 2026; no install script was run).
Source: https://github.com/serenity-kit/opaque . It is Facebook's `opaque-ke` compiled to WebAssembly, reviewed by 7ASecurity.

`opaque.mjs` is its `esm/index.js`, renamed, not edited. The WebAssembly is inside it: nothing is fetched. `VENDOR.sha256` holds the checksums.
