# Foldbase for Android

The web app inside a thin native shell, plus a Bluetooth radio. Two phones that hold the same space sync with each other with no internet and no server.

**Run on an emulator (Android 14), not yet on a phone.** What has and has not been run is at the end.

**Get it:** on the phone, open [foldbase.apk](https://github.com/scores-patch-points/Foldbase/releases/latest/download/foldbase.apk). It does not update itself.

## Build

```bash
android/build.sh
```

`android/build.sh --release` writes `android/build/foldbase.apk`, the one people download, signed with `~/.foldbase/android-release.keystore`. The key and its password are
made the first time and are never in the repo. **Keep a copy of both:** a phone takes an update only from the same key.

Without `--release` it writes `android/build/foldbase-debug.apk`. It uses only what Android Studio installs (the SDK and its Java): no Gradle, no downloads.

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
- Saving files out of the app, voice notes, links to one file, and video held on another device do not work in it yet.
- CSV import and spreadsheet formulas use two libraries the page loads from the internet, so with no internet they may be missing.
- The debug build only: a computer the phone trusts for USB debugging can look inside it.

## How it is put together

- `app/nearby.mjs`: the check that the other phone holds the space, the box each phone keeps for the other, and one route per phone. The sync itself is the
  engine's, unchanged: the same list / get / create-only put as every other route, with everything sealed above it.
- `android/src`: `Frames`, `Link`, `Bridge`, `Finder` and `Site` are plain Java, tested without a phone. `Radio` is the Bluetooth, `MainActivity` the web view.
- Why Bluetooth LE: nearly every phone has it, there is no pairing step, it works with Wi-Fi off, and it needs no Google services. Wi-Fi Aware is far faster but
  many phones lack it; Wi-Fi Direct can ask the person to approve a connection; Google's Nearby Connections needs Play services.

## Tests

```bash
node --test app/test/nearby.test.mjs android/test/shell.test.mjs
```

## What has been run

- Run: the tests above; the APK builds and its signature verifies; the page in a desktop browser as two "phones" joined through the real Java bridge, with a
  local socket in place of Bluetooth (join, rows and a 2 MB file both ways, reopening one side).
- Run on an emulator (Android 14, WebView 113), 25 Dec 2026: it installs and opens (13 s there), every section, Settings, Back, saving on the device, and a note kept over a restart.
- **Not run: a real phone.** The Bluetooth code (`Radio.java`), the permission questions and the camera opening a code have only been compiled.
