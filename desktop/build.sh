#!/usr/bin/env bash
# build.sh: the Mac app, with nothing but what Xcode (or its command line tools) already put on the machine. No packages, no downloads, no libraries.
#
#   desktop/build.sh              -> "desktop/build/Foldbase[Tor].app"
#   desktop/build.sh --test       -> "desktop/build/test/Foldbase[Tor].app", with the hook desktop/test drives it by, and an id of its own
#
# DESKTOP_BUILD puts the output somewhere else. Needs macOS 14 or later.
set -euo pipefail

# the name people see: the bundle, the menu and the window. Brackets are a pattern to the shell, so every use of it is quoted. No identifier has them.
name='Foldbase[Tor]'

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(dirname "$here")"

id=app.foldbase.tor
exe=FoldbaseTor
out="${DESKTOP_BUILD:-$here/build}"
flags=()
transport=""
if [ "${1:-}" = "--test" ]; then
  id=app.foldbase.tor.test
  exe=FoldbaseTorTest
  out="${DESKTOP_BUILD:-$here/build/test}"
  flags=(-D PROBE)
  # the test's stand-in relay speaks plain http. This loosens what the app may load, so what the test sees blocked is blocked without its help.
  transport='<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>'
fi

command -v swiftc >/dev/null || { echo "no Swift compiler: install Xcode or its command line tools" >&2; exit 1; }

app="$out/$name.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/web"

# The web app, exactly the files the repo has (tracked, or new and not ignored: never a local secret), less its tests. .assetsignore names what the
# hosted site also leaves out.
web="$app/Contents/Resources/web"
(cd "$repo/app" && git ls-files --cached --others --exclude-standard . | grep -vE '^(test/|config\.js$|\.assetsignore$)|(^|/)(master\.key$|\.env|\.dev\.vars|\.DS_Store$)') |   # regex-ok: paths
  while IFS= read -r f; do
    [ -f "$repo/app/$f" ] || continue
    mkdir -p "$web/$(dirname "$f")"
    cp "$repo/app/$f" "$web/$f"
  done
cp "$here/web/config.js" "$web/config.js"
commit="$(git -C "$repo" rev-parse HEAD)"
printf '{"sha":"%s","at":"%s"}\n' "$commit" "$(git -C "$repo" log -1 --format=%cI)" > "$web/version.json"

icons="$out/AppIcon.iconset"
rm -rf "$icons"
mkdir -p "$icons"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$repo/app/icon-512.png" --out "$icons/icon_${size}x${size}.png" >/dev/null
  [ "$size" -gt 256 ] || sips -z $((size * 2)) $((size * 2)) "$repo/app/icon-512.png" --out "$icons/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$app/Contents/Resources/AppIcon.icns"
rm -rf "$icons"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$id</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundleDisplayName</key><string>$name</string>
  <key>CFBundleExecutable</key><string>$exe</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  $transport
</dict>
</plist>
PLIST

swiftc -O -swift-version 5 ${flags[@]+"${flags[@]}"} -target "$(uname -m)-apple-macosx14.0" "$here"/src/*.swift -o "$app/Contents/MacOS/$exe"

# an ad-hoc signature: enough to run on the Mac that built it. Anyone else would need it signed and notarised.
codesign --force --sign - "$app" 2>/dev/null
codesign --verify "$app"

echo "built $app ($(du -sh "$app" | cut -f1 | tr -d ' '))"
