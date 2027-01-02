# An address for each app

An app that runs on a person's own computer is shown on their phone at `https://<app>.apps.foldbase.org`, inside Foldbase. That address is only a shell: this server hands out the four files of `app/appdoor/` (taken from foldbase.org, so they are always the newest) and nothing else. The app itself comes from the person's computer over their own sealed line; neither its pages nor what is typed in it pass through here in the open, and the server keeps no log of who asks.

Each app has an address of its own, so no app can read Foldbase's keys or another app's storage.

- Install, as root beside Caddy: `sh app/apps-at/install.sh`. Undo: `sh app/apps-at/uninstall.sh`. The Caddyfile as it was is kept as `Caddyfile.before-apps`.
- Domain: one record, type `A`, name `*.apps`, value the server's address.
- Certificates: made the first time an app is opened, only for names in Umbrel's store (`/ask`, answered on this machine alone by looking in the store's public list). Let's Encrypt gives a domain 50 new ones a week and lists them publicly: an app's name can be seen there, never a person's.

Typed gaps: somebody opening many app addresses on purpose can use up a week's 50, and an app nobody has opened yet then waits. If GitHub does not answer, a first opening fails and the next one tries again.
