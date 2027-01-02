# The vault (Mac)

Sealed data kept by a hidden login. No program in your login, or an AI's, can read the files; they must ask the vault. Off unless it was installed and set up. Every other Foldbase opens as before.

| File | What |
|---|---|
| `service.mjs` | The vault. Who may ask, when it locks |
| `lock.mjs` | The locks on its key: chip around passphrase, and the recovery key |
| `enclave.swift` | Asks the security chip, after Touch ID or the Mac's password |
| `pieces.mjs`, `audit.mjs`, `wire.mjs` | Sealed pieces, the record of openings, the socket |
| `client.mjs` | The other end, and `vaultBackend`: a Foldbase kept in it |
| `flow.mjs`, `window.*` | The small window: set up, unlock, lock (menu: Foldbase, Vault…) |
| `restore.mjs` | Opens a sealed copy with the recovery key, on any computer |
| `start.cjs`, `boot.cjs` | Foldbase opened from the vault: first the vault, then the page |
| `home.mjs`, `../../app/vault-page.mjs` | Where the app's and the page's own things are kept |
| `../../app/vault-move.mjs`, `move-preload.cjs` | Moves an existing Foldbase in |
| `app-copy.mjs` | The copy of the app only the system can change |
| `update.mjs` | Fetches a signed version, for the system to install |
| `roles.mjs` | What the installer must make: logins, folders, the launchd item. Its interface is at the top |
| `owner-test.sh` | What only a person can check. Not yet run |

Tests: `node --test app/test/vault.test.mjs app/test/vault-home.test.mjs app/test/vault-roles.test.mjs`, then with Electron `node app/e2e/vault-desktop.mjs` (made-up data).

## Where things are

| What | Where |
|---|---|
| Spaces: log, files, drafts, thumbnails | Vault |
| Settings, a kept space password | Vault |
| Videos, podcast downloads, large files | Vault |
| What an app running on another of your devices lets a browser keep | **Readable**: the browser’s own files, not the vault |
| The optional language model for radio messages (a public file) | The browser’s own files, not the vault |
| Elinor's own files in the browser, and what she has been told there (app/native; fetched when its button is pressed) | Vault, as large files |
| Elinor's own page on the web (`/elinor/`): its files, and what it is told | **Readable**: the browser’s own storage (that page is not opened in the app) |
| Workspace, voices | Vault |
| Google keys, saved logins, kept sign-ins, your keys for external models | Vault |
| Session storage, reading cache, kept Gmail, offline copies, open tabs | Memory, gone at lock or quit |
| Folders you picked | Memory: pick again each start |
| Graphics cache, port, program code | Disk, nothing private |
| `~/.foldbase`: code assistant, Elinor, VLC copies, transcripts | **Readable** |
| Public place, places, radio | On disk; keys sealed by the Keychain, the rest **readable** |
| foldcode (`app/foldcode.html`): its projects and, if asked to remember it, the API key | **Readable**: the browser’s own storage, not the vault (not built) |
| foldcode (`app/foldcode.html`): its projects, the models it downloads to run in the browser and, if asked to remember it, the API key | **Readable**: the browser’s own storage, not the vault (not built) |
| Exports, Downloads, clipboard, words taught to the spellchecker | **Readable** |
| Crash reports | **Perhaps readable**, not tested |
| Foldbase in another browser | **Readable** |
| A form’s visitor, on your own mini site: the page and, until sent, the sealed answer | On the visitor’s device, not yours |

Extensions are not loaded.

## Moving in

Copy, compare every piece, switch, open from the vault. Removing the old copy is a separate button, offered only after it opened. The switch is one write in the vault's own file, so whenever it is stopped, one copy is whole.

Removed files may still be in Time Machine, in snapshots and on the SSD.

## The app and its updates

With `app: true` the installer makes a copy of the app only the system can change, and only that copy may unlock the vault. It takes no debugger, no command line and no Node settings.

It does not update itself yet. The system may install without a password only what a named signer signed, and `TRUST.signers` in `app/release.mjs` is empty. Taking whatever is on GitHub would let any program with your GitHub sign-in change it. Until then, an update is another install, with the password.

The installer copies its files as the system, then compares them with what was shown. It does not help if the folder, or the installer, was changed before that.

## What it does not stop

- **A changed app, without the protected copy.** It reads what you open.
- **A window that looks like this one**, asking for the passphrase. With the protected copy, the passphrase alone opens nothing from another program.
- **Your screen and keys**, for a program you allowed to see them.
- **An open disk.** A mounted disk is readable by the login it is mounted for.
- **The system's administrator**, and so any program that has your password.

So AIs belong in a login of their own.

## Not built

- The editing login has no disk from here. It can be lent pieces.
- No change of the vault's key. A stolen old copy stays readable with the old recovery key.
