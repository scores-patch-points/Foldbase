# Networks, roles and the setup wizard

What a person sees, and what is true underneath. The words below are the ones the app uses; they live in `app/network-ui.mjs` (`COPY`), and a test fails if a technical word gets into them.

## The idea, in plain words
- A **network** is a space and the devices in it. A **node** is one device in it.
- A **dead drop** holds locked updates until each device collects them, so devices can stay in step even when nobody else is on.
- A **server** is a device that stays on and keeps a full copy. Others sync with it whenever it is on.
- **Personal storage** is a private copy only you use. It keeps your data safe; it does not keep other devices in step.
- To let devices exchange changes when they are not on at the same time you need a dead drop or a server. Nobody has to keep everything: a server does, other devices keep what they use and fetch the rest when they open it.
- A place can be either: the same Google Drive or Gmail can be your personal storage, or the dead drop for your own devices.

## What there is on screen
- **A badge** next to the network's name: a dot (green: everyone can stay in sync; amber: not yet; grey: only on this device) and this device's short ID. Tap it for the details.
- **The details window:** the network's ID, this device's ID and role, how things stand, where the network is kept (each place with what it is for and whether it answers), who is in it (each device with its ID and role), and how to add someone (a link to copy or send).
- **The wizard** (from the details window): who the network is for (just me, or me and other people) → how devices should meet (the Foldbase relay, Gmail, Google Drive, or a device that stays on) → an optional private backup → a summary. Gmail is explained in three short steps; the setup steps appear only when the person presses Set up.

## IDs
`app/network-id.mjs`. Both are 40 bits of a SHA-256 in Crockford base32, written XXXX-XXXX (no I, L, O or U).
- The **network ID** comes from the network's root key: every device in it shows the same one.
- The **node ID** comes from the device's key and the network's root key. A device already has a separate key in every network it is in, and the root key is mixed in as well, so the same computer shows a different node ID in each network.
- They name; they do not prove. Anyone can make an ID and nothing trusts one. Another member works out a device's node ID from its public key alone, so the one it shows itself is the one the others see.

## Where each fact lives
| Fact | Where | Who can say it |
|---|---|---|
| what a shared place is for | the log (a `locator` entry with `caps.role`), so every device sees it | the device that made the network |
| what a place only this device has is for | this device's own secrets | this device |
| what a device is (device or server) | the log (a `locator` entry in scope `node`, one per device) | each device, for itself only (checked: the entry's author must be the device it names) |
| who the network is for | the log (scope `network`) | the device that made the network |

A joined device's own word about a shared place or about who the network is for is ignored, even on that device. Devices are counted, people are not (a second device and a second person look the same), so who the network is for is **said, not worked out**.

## Not built, or not known
- **A Google Drive dead drop** (a public folder in each member's own Drive, holding only locked bytes, so several accounts work) is **named but not built**: see `gdrop` in `app/INSTALL.md`. The nearest piece is `gshare.mjs`. Not yet checked against Google: that a public folder can be listed and read from a browser with only an API key, and that a member can write only into a folder their own account made.
- **The log is read in full by every device.** Files are fetched when opened, and only a server keeps all of them, but there are no per-person read scopes, so no device can skip part of the log.
- **A server in a browser** keeps a full copy and syncs while the page is open. Nothing keeps the computer awake.
- **Another device's role** is seen only once its entry is verified. An older network where the device that made it has not declared the `locator` kind may keep a joined device's role to itself (`setNodeRole` says which: `announced`).
- **A relay on this computer** (an address like 127.0.0.1) can be reached only from this computer, so it starts as personal storage, not a dead drop. The founder can say otherwise.
- **There is no desktop app in this repository.** A server is a browser with Foldbase open, or the command-line node (`app/headless.mjs`).

Tests: `network-id`, `network-plan` (including the verdict checked against a second statement of the rule over 4,000 random networks), `network-roles` (through the real engine and a real relay), `network-ui` (the words), `network-wizard` (each action, against a stand-in engine).

Also: `NODE-ROLES.md` (every job a device can have, read off the cube, and the 18 roles made of them; `node-roles.mjs`, tested by `node-roles`) and, for keeping it in Gmail, `test/gmail-falsify.test.mjs` (what was attacked, what held, what did not; two typed gaps are `todo` tests that fail today). The network window now says when changes made elsewhere are missing (`networkSummary().missing`).
- **Mail delivery between people** (each member's own mailbox, others only send): a prototype, `MAIL-DROP.md`. A mailbox is not a hidden place, and the tag after the plus is a filter, not a lock; what it gives is that nobody can delete another member's data and a device that only writes needs only a send-only permission. Not in the wizard or the plan, not wired to the engine (the founder-only rule for the addresses), no batching, never tried against Google.
- **One Gmail login shared by a company** works (each team's space reads only itself; tested) and is a bad idea: anyone signed in can delete everyone's data, and it comes back only where the writer's device is still around. The wizard now says so for Gmail and Google Drive.

Also: `ACCESS.md` (adding by mail, taking people out, members who connect in different ways, admins with private DMs, and the outside prior art; `welcome.mjs`, `test/access-over-mail.test.mjs`).

Also: `ENVELOPE.md` (everything sealed is now a one-use content key wrapped under the network's epoch key: `envelope.mjs`; an older build cannot read what this one writes).

Also: `dm.mjs` and `oversight.mjs` (conversations as spaces of their own, administrators let in visibly and never into a conversation; `test/dm.test.mjs`; see `ACCESS.md` section 4).
