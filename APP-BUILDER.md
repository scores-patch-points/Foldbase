# App builder

Built 2027-01-01 (`app/maker.mjs`, `app/maker-ui.js`, `app/use.html`, **App builder** in the app).

Anybody makes an app, from a template or from HTML of their own, and sends its link. Whoever opens the link uses the app and never sees Foldbase. **What they enter is theirs.**

## Whose data

- A visitor becomes a node of their own the first time they save something (`portal-node.mjs`, AN APP'S SEAT). Somebody who only looks leaves nothing behind.
- They are asked once, outside the app, whether its maker may read what they enter. Until they say yes, the maker is told nothing.
- They can change, remove, download, stop sharing or delete at any time, on that page or on another device with their key (`portal.html`).
- The maker's log holds what was shared as the visitor sealed it. The key is read from their grant and held in memory. Every change, removal or stop makes a new key.
- **What the maker writes to them is theirs too**: a reply, a visit note. It goes into the visitor's own record, signed by the maker. The visitor can delete it; the maker cannot take it out, change it or put it back. The maker reads it from that record, while they are let. So a clinic can keep records with this, and the patient can always delete them, never the other way.
- An app can have a form that the maker fills in about a person (**You fill in about them** in the editor). **Patient record** is a template with one.
- The maker's log keeps what it wrote only under the key of that moment. Once the visitor deletes anything or stops sharing, that copy no longer opens.
- Each app gets keys of its own for a visitor, so two makers cannot tell from their keys that one person uses both.

## A page of your own

Put everything in the page: nothing is fetched from elsewhere. A `<form>` is saved by itself, under its name. A script has `foldbase.save`, `change`, `remove`, `mine`, `shown`, `replies` and `onchange`.

It runs two sandboxed frames deep (`apprun.mjs`, `use-frame.html`) with no address of its own.

## What it does not do

- A clinic that must by law keep its own records for years cannot do that with this alone.
- What the maker fills in about a person holds no files. Typed gap.
- **Taking back is not unseeing.** What the maker's device read while it had the key, it may have copied.
- The maker's Foldbase has to be open to collect answers and to refresh a shown table.
- A server lets go of boxes nobody has touched (90 days by default, 30 on ours). Opening the app again on the device that has them puts them back.
- The app's keys are sealed to the owner's devices of that moment. A device marked as the owner's later cannot read answers until the app is made again. Typed gap.
- Somebody with the link can leave junk notes at the app's door and fill it. Typed gap.
- WebRTC from an empty frame a page makes for itself: the gap `apprun.mjs` already names.

## Tests

`node --test app/test/maker.test.mjs`, and the two people in a real browser: `node app/e2e/maker.mjs`.
