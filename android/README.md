# Foldbase for Android

The web app inside a thin native shell, plus a Bluetooth radio. Two phones that hold the same space sync with each other with no internet and no server.

**Run on an emulator (Android 14), not yet on a phone.** What has and has not been run is at the end.

**Get it:** on the phone, open [foldbase.apk](https://github.com/scores-patch-points/Foldbase/releases/latest/download/foldbase.apk).
After that it keeps itself up to date ([below](#how-it-updates)).

## Build

```bash
android/build.sh
```

`android/build.sh --release` writes `android/build/foldbase.apk`, the one people download, signed with `~/.foldbase/android-release.keystore`. The key and its password are
made the first time and are never in the repo. **Keep a copy of both:** a phone takes an update only from the same key.

Publish it as a GitHub release named `android-<versionCode>` (the build prints the name) with the file `foldbase.apk`, marked latest: phones find it by that name.

Without `--release` it writes `android/build/foldbase-debug.apk`. It uses only what Android Studio installs (the SDK and its Java): no Gradle, no downloads. It also needs `node`.

## Try it on two phones

Both need Android 10 or later.

1. Install on each phone. With USB debugging on and the phone plugged in:

   ```bash
   ~/Library/Android/sdk/platform-tools/adb install -r android/build/foldbase-debug.apk
   ```

   Or copy the APK to the phone and open it there (Android asks you to allow installs from the app you opened it with).
2. To be sure no internet is involved, put both phones in aeroplane mode, then switch Bluetooth back on.
3. **Phone A:** open Foldbase, write a note, and save when asked (a password, or "Use this device only").
4. **Phone A:** Settings, **Link a device that can edit**. A code appears. Allow Bluetooth when asked.
5. **Phone B:** point its camera at the code, open it in Foldbase and press **Join**. If the camera only shows the text, copy it, then in Foldbase go to Settings,
   **Open a link from another device**, and paste.
6. Phone B shows "Looking for the other phone", asks for Bluetooth, and then opens the space. Keep both apps on screen.
7. Check: Settings, **Phones nearby** says 1 phone is connected. Write on each and watch it appear on the other. Add a photo to try a file.
8. Close the app on B, write something on A (A says it is not sent yet), then open B again: it arrives.

### If they do not find each other

- Settings, **Phones nearby**, on each, says what is missing: permission, Bluetooth, or (Android 10 and 11) location.
- Both apps have to be on screen.
- Logs: `adb logcat -s foldbase-radio`. This is a debug build, so `chrome://inspect` on the computer shows the page's console.

## What it does not do, and what to know

- It syncs nearby only while the app is on screen. The screen stays on while a phone is connected. There is no background sync.
- Bluetooth LE is slow for large files. The speed has not been measured.
- Only the space on screen syncs nearby.
- Contents are sealed before they leave the phone. Someone listening with radio equipment could see object names (they carry device ids), sizes and timing, which
  is what a relay sees.
- The sign-in code shown in the app **does not expire** (the web app's does, because a relay holds it). Anyone who photographs it can join until you remove them.
- **Removing a device:** the other phones hear of it from a relay or, if the space has none, the next time they are beside the phone that made the space. Until a
  phone has heard, it and the removed device can still sync with each other.
- A file set to be stored only in particular places is not sent phone to phone.
- A space made in the app has no relay. Add one under Settings, Backup routes, to sync over the internet too. A space made on the web can be opened in the app by
  copying its sign-in link and pasting it there.
- **The Browser** shows pages in web views of their own (`Browse.java`): scripts run, sign-ins last, files go to Downloads, Back goes back in the tab. A page is given no port,
  no script interface, no files and no answer for the app's own address. **Sites see the phone**, not a relay. Google and some others refuse sign-in inside an app; the browser
  does not disguise itself. Passkeys, camera, microphone and location do not work there. All web views share one renderer process and one cookie store, so a flaw in the
  web view that a hostile page could use is closer to the app's own page than in a separate browser.
- **Private reading** (Browser, Settings) goes through the relay instead, as before. With WebView JIT off there is no WebAssembly, and it runs a plain JavaScript copy, slower.
- Voice notes, links to one file, and video held on another device do not work in it yet.
- CSV import and spreadsheet formulas use two libraries the page loads from the internet, so with no internet they may be missing.
- The debug build only: a computer the phone trusts for USB debugging can look inside it.

## How it updates

**The pages** follow foldbase.org.

- The site publishes `files.txt` (`tools/site-list.mjs`, run by `pages.yml`): its commit, how many commits lead to it, and every file's size and SHA-256.
- The app looks when it is opened, when it is come back to, and every half hour while open. It fetches only the files whose hash it does not have.
- A version counts only when every file is here and matches its hash. A half-published site fails that, and is looked at again later: after half an hour,
  then less and less often, a day at most, so one bad file is not fetched all day. `sw.js` is not counted: the app has none.
- It shows at the next start, or on coming back after half an hour away if the page says nothing is being typed, edited, copied or recorded (`EODB_QUIET` in `app/index.html`).
- **It must open.** The shell asks the page's own window for `EODB_OPENED`; nothing is sent, so no frame can send it, and a frame from elsewhere cannot set it.
  After 45 seconds on screen without it (longer for a Foldbase that took long before), or 3 starts, the last version that did open comes back and that commit
  is not tried again. Waiting for the password does not count; what comes after it does. Three crashes in a day after opening count as not opening.
  **Not noticed:** a version that opens and then only works badly, or hangs. It stays until the next one, which is fetched all the same.
- Never backwards: a version with fewer commits than the APK's or the one shown is not taken. To undo something on the site, publish a new commit.
  Nor one that claims over 100,000 more than the APK: a site that lied once could otherwise shut out every later version.
- `config.js` is always the APK's, and there is no `sw.js`. What the person keeps belongs to the web address, which does not change; updating does not touch it.
- **Metered connection:** small changes come at once. If a large file changed (the editors), or over 4 MB in all, the whole version waits for Wi-Fi, 3 days at most, so a page never finds
  a file missing or from another version. With Data Saver on, nothing but the look itself is fetched until then.
- **Little room:** 100 MB are left free for what the person keeps; below that nothing is fetched.

**The app itself** follows GitHub's latest release.

- GitHub's `releases/latest` leads to `android-<versionCode>`: that is how the app knows the number without fetching the file.
- It takes the file only if the name is `app.foldbase`, the signer is its own and the versionCode is higher. Android checks the same again.
- **Android 12 and later:** once the person has allowed Foldbase under "Allow from this source", it installs itself with no question, after half an hour out of sight.
  The first time, Android asks, and the app says so in one line. **Android 10 and 11** ask every time.
- Android's rules ([setRequireUserAction](https://developer.android.com/reference/android/content/pm/PackageInstaller.SessionParams#setRequireUserAction(int)), read 25 Dec 2026):
  an app may update itself unasked if it holds `UPDATE_PACKAGES_WITHOUT_USER_ACTION` and targets a recent enough SDK: 34 on Android 16, 35 on 17. This one targets 36;
  the number rises with each Android, so raise `--target-sdk-version` in time. If another store owns its updates (Android 14 and later), Android asks.
- **GrapheneOS** documents the same standard way for unattended updates. Its Network switch, if off for Foldbase, means no updates. A second user can be barred from installing.
- **From 2027** Google plans that phones with its services refuse apps, and updates, whose developer has not
  [registered](https://developer.android.com/developer-verification/guides/faq), unless the person turns on its "advanced flow". GrapheneOS is not such a phone.

### What this trusts

- **The pages:** foldbase.org over HTTPS, so GitHub, whoever can push to `main`, whoever holds the domain, and the phone's certificate list. The same as opening
  foldbase.org in a browser. The hashes prove a version is whole, not who wrote it. The signers in `RELEASING.md` are not checked here yet.
- **The app:** the release key. GitHub can hold a release back, but cannot make one a phone takes.
- foldbase.org and GitHub see the phone's internet address when it looks. Nothing about the phone or the person is sent.

- **A faulty release of the app itself cannot be taken back** by the phone: Android has no way back, and one that does not start cannot fetch the next. Try each on a phone first.
- A new version of the pages must be able to read what the old one kept, and the other way round: the old one may come back.

## How it is put together

- `app/nearby.mjs`: the check that the other phone holds the space, the box each phone keeps for the other, and one route per phone. The sync itself is the
  engine's, unchanged: the same list / get / create-only put as every other route, with everything sealed above it.
- `android/src`: `Frames`, `Link`, `Bridge`, `Finder`, `Site`, `FileList`, `Copies` and `Updater` are plain Java, tested without a phone. `Radio` is the Bluetooth,
  `MainActivity` the web view, `Updates` the network, `Installer` the app replacing itself.
- Why Bluetooth LE: nearly every phone has it, there is no pairing step, it works with Wi-Fi off, and it needs no Google services. Wi-Fi Aware is far faster but
  many phones lack it; Wi-Fi Direct can ask the person to approve a connection; Google's Nearby Connections needs Play services.

## Tests

```bash
node --test app/test/nearby.test.mjs android/test/shell.test.mjs
```

A debug build (only) can update from a computer: `adb reverse tcp:8199 tcp:8199`, and a file `files/update-from` in the app's folder (`adb shell run-as app.foldbase`)
with `site=http://127.0.0.1:8199/site`, `releases=http://127.0.0.1:8199/releases` and `away=20000` (milliseconds out of sight).

## What has been run

- Run: the tests above; the APK builds and its signature verifies; the page in a desktop browser as two "phones" joined through the real Java bridge, with a
  local socket in place of Bluetooth (join, rows and a 2 MB file both ways, reopening one side).
- Run on an emulator (Android 14, WebView 113), 25 Dec 2026: it installs and opens (13 s there), every section, Settings, Back, saving on the device, and a note kept over a restart.
- Updating, on an emulator (Android 16, not GrapheneOS) with a stand-in site and debug builds, 25 Dec 2026: a new version of the pages arrives and shows after a restart, and after time away
  but not while typing; a half-published one is refused; one that fails and one that hangs are taken back and not fetched again; a large change waits on a metered
  connection; it opens with no network; the first update of the app with Android's question, two later ones with none; one signed by another key is refused; what was saved is still there.
- Attacked on the same emulator, 25 Dec 2026: a frame that fakes the signal, a page that hangs, one that breaks after the password, three crashes, storage full, a missing, junk,
  older or foreign APK, an install while in use. In plain Java: 77 kills at random moments, lying sizes and names, old lists, a Wi-Fi sign-in page.
- **Not run for updates:** the real site and release (the site has no `files.txt` until this is on `main`), Android 10 to 15, GrapheneOS, the 3-day waits.
- **Not run: a real phone.** The Bluetooth code (`Radio.java`), the permission questions and the camera opening a code have only been compiled.
