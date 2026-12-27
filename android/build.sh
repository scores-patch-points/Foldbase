#!/usr/bin/env bash
# build.sh: the debug APK, with nothing but what Android Studio and the SDK already put on the machine. No Gradle, no downloads, no libraries.
#
#   android/build.sh                 -> android/build/foldbase-debug.apk
#   android/build.sh --release       -> android/build/foldbase.apk, the one people download: not open to a debugger, signed with the release key
#
# The release key is ~/.foldbase/android-release.keystore (made the first time, its password beside it). It is never in the repo. KEEP A COPY: a phone
# takes an update only from the same key.
#
# Needs: node, a JDK (JAVA_HOME, else the one inside Android Studio), and an SDK (ANDROID_HOME, else ~/Library/Android/sdk or ~/Android/Sdk) with
# build-tools and platform 36 or later.
set -euo pipefail
release=""; [ "${1:-}" = "--release" ] && release=1

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(dirname "$here")"
# the version number is the count of commits, and phones refuse one that is not higher: a partial (shallow) copy counts too few
if [ -n "$release" ] && [ "$(git -C "$repo" rev-parse --is-shallow-repository)" != false ]; then
  echo "this copy of the code has only part of its history, so its version number would be too low: run git fetch --unshallow" >&2; exit 1
fi
out="$here/build"

sdk="${ANDROID_HOME:-}"
for d in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do [ -n "$sdk" ] || { [ -d "$d" ] && sdk="$d"; }; done
[ -d "$sdk/build-tools" ] || { echo "no Android SDK: set ANDROID_HOME" >&2; exit 1; }
tools="$sdk/build-tools/$(ls "$sdk/build-tools" | sort -V | tail -1)"
platform="$sdk/platforms/$(ls "$sdk/platforms" | sort -V | tail -1)/android.jar"
[ -f "$platform" ] || { echo "no Android platform in $sdk/platforms" >&2; exit 1; }

if [ -z "${JAVA_HOME:-}" ]; then
  studio="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
  [ -x "$studio/bin/javac" ] && JAVA_HOME="$studio"
fi
[ -x "${JAVA_HOME:-}/bin/javac" ] || { echo "no JDK: set JAVA_HOME" >&2; exit 1; }
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

rm -rf "$out"
mkdir -p "$out/assets/www" "$out/classes" "$out/dex" "$out/res/mipmap-xxxhdpi"

# The web app, exactly the files the repo has (tracked, or new and not ignored: never a local secret), less its tests. .assetsignore names what the
# hosted site also leaves out.
(cd "$repo/app" && git ls-files --cached --others --exclude-standard . | grep -vE '^(test/|config\.js$|\.assetsignore$)|(^|/)(master\.key$|\.env|\.dev\.vars|\.DS_Store$)') |   # regex-ok: paths
  while IFS= read -r f; do
    [ -f "$repo/app/$f" ] || continue
    mkdir -p "$out/assets/www/$(dirname "$f")"
    cp "$repo/app/$f" "$out/assets/www/$f"
  done
cp "$here/web/config.js" "$out/assets/www/config.js"
commit="$(git -C "$repo" rev-parse HEAD)"
code="$(git -C "$repo" rev-list --count HEAD)"
printf '{"sha":"%s","at":"%s"}\n' "$commit" "$(git -C "$repo" log -1 --format=%cI)" > "$out/assets/www/version.json"

# the list of these files, as foldbase.org publishes one of its own: the app compares the two to fetch only what changed
node "$repo/tools/site-list.mjs" "$out/assets/www" --out "$out/assets/files.txt"

cp -R "$here/res/." "$out/res/"
[ -n "$release" ] || cp -R "$here/debug/res/." "$out/res/"   # a debug build may update from this computer (README, Tests)
cp "$repo/app/icon-192.png" "$out/res/mipmap-xxxhdpi/ic_launcher.png"

"$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link -o "$out/unsigned.apk" -I "$platform" --manifest "$here/AndroidManifest.xml" -A "$out/assets" \
  --min-sdk-version 29 --target-sdk-version 36 --version-code "$code" --version-name "0.1-${commit:0:7}" $([ -n "$release" ] || echo --debug-mode) "$out/res.zip"

javac -nowarn -source 17 -target 17 -classpath "$platform" -d "$out/classes" "$here"/src/app/foldbase/*.java
find "$out/classes" -name '*.class' -print0 | xargs -0 "$tools/d8" $([ -n "$release" ] && echo --release || echo --debug) --min-api 29 --lib "$platform" --output "$out/dex"
(cd "$out/dex" && zip -q -j "$out/unsigned.apk" classes*.dex)

"$tools/zipalign" -f -p 4 "$out/unsigned.apk" "$out/aligned.apk"

if [ -n "$release" ]; then
  key="$HOME/.foldbase/android-release.keystore"; pass="$HOME/.foldbase/android-release.password"
  if [ ! -f "$key" ]; then
    mkdir -p "$HOME/.foldbase"; chmod 700 "$HOME/.foldbase"
    (umask 077; openssl rand -hex 24 > "$pass"; keytool -genkeypair -keystore "$key" -storepass:file "$pass" -keypass:file "$pass" -alias foldbase -keyalg RSA -keysize 4096 -validity 20000 -dname "CN=Foldbase" >/dev/null 2>&1)
    echo "made a release key: $key (keep a copy of it and of its password)"
  fi
  "$tools/apksigner" sign --ks "$key" --ks-pass "file:$pass" --ks-key-alias foldbase --out "$out/foldbase.apk" "$out/aligned.apk"
  "$tools/apksigner" verify "$out/foldbase.apk"
  rm -f "$out/unsigned.apk" "$out/aligned.apk" "$out/foldbase.apk.idsig"
  echo "built $out/foldbase.apk ($(du -h "$out/foldbase.apk" | cut -f1 | tr -d ' '))"
  echo "publish it as the release android-$code: phones read the number from that name"; exit 0
fi

# the standard Android debug key (made here if this machine has none). A debug key signs test builds only.
key="$HOME/.android/debug.keystore"
if [ ! -f "$key" ]; then
  key="$here/debug.keystore"
  [ -f "$key" ] || keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$tools/apksigner" sign --ks "$key" --ks-pass pass:android --ks-key-alias androiddebugkey --key-pass pass:android --out "$out/foldbase-debug.apk" "$out/aligned.apk"
"$tools/apksigner" verify "$out/foldbase-debug.apk"
rm -f "$out/unsigned.apk" "$out/aligned.apk" "$out/foldbase-debug.apk.idsig"

echo "built $out/foldbase-debug.apk ($(du -h "$out/foldbase-debug.apk" | cut -f1 | tr -d ' '))"
