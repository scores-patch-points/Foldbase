# Sharing levels: design note (not built)

Asked for by the owner (2026-12-05): people choose their security level; content can be shared at different depths, down to a field or a
byte range; and there is a form of sharing where the receiving device keeps nothing and only streams.

## Where things stand
- One **space key** opens everything in a space. A full link or a mirror link carries it. So anyone with either can read all of the space.
- A **file link** already carries only that file's key: it opens one file and nothing else. This is the one narrow share that exists.
- **Mirror**: reads everything, live; what it writes is refused.
- **Security level** (built): Standard or Strict, chosen per device. It changes what the page offers; it is not a boundary against another device.

## The rule everything below follows
What someone must not read, they must not get the key for. Hiding it on screen, or asking their app to be polite, is not a restriction.
So narrower sharing means narrower keys, not more rules over one key.

## Scopes, from wide to narrow
| Scope | What it needs |
|---|---|
| Space | today |
| Section or database, table, document | a key per scope, derived from the space key; entries sealed under the key of the scope they belong to |
| Row, field | a key per row and per shared field. Cells already arrive as single entries (`cell=`), so a field is a sealable unit. Names, types and counts still need a decision about what leaks |
| Byte range of a file | the file stored as fixed-size sealed chunks, each under a key derived per chunk; a share hands over only the keys for the range. Granularity is the chunk, unless the range is re-sealed on its own |

Each share is then a **grant**: scope, keys, rights (view, comment, edit), expiry, and whether it may be passed on.

## Two limits to say out loud
- **Taking back** a key someone has already received does not unread what they saw. Stopping future access means a new key for everything written
  after, delivered only to those who stay (needed for "remove this device" too).
- **No cache** cannot be forced on someone else's device. A modified app can keep what it is shown. It is a default for honest devices.

## Stream only (nothing kept)
- Open the space on in-memory stores (`memoryBackend()`), write nothing to OPFS, IndexedDB or the service worker cache, and forget on close.
- Fetch only what is on screen. That needs the relay to serve by scope (or per-document objects); today a device must fetch the whole log.
- Large files and media: decrypt chunk by chunk into a stream.

## Order
1. Per-device keys and removal (rotation). Everything narrower depends on being able to change keys.
2. Per-document and per-file shares (extends the file link).
3. Stream-only viewing of a narrow share.
4. Table, row and field keys.
5. Byte ranges.

## Where it belongs
Keys, scopes and sealed chunks are pharos work (the engine here vendors it); the page only offers the choices.
