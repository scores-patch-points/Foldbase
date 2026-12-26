#!/bin/sh
# Rebuilds app/vendor/matrix from the pinned packages (both Apache-2.0). Run from anywhere.
set -e
here=$(cd "$(dirname "$0")" && pwd); t=$(mktemp -d)
cp "$here/entry.mjs" "$t/"; cd "$t"; npm init -y >/dev/null
npm install --save-exact matrix-js-sdk@45.4.0 esbuild@0.25.10
npx esbuild entry.mjs --bundle --format=esm --platform=browser --minify --legal-comments=eof --define:global=globalThis --outfile="$here/../../app/vendor/matrix/matrix.js"
mkdir -p "$here/../../app/vendor/matrix/pkg"
cp node_modules/@matrix-org/matrix-sdk-crypto-wasm/pkg/matrix_sdk_crypto_wasm_bg.wasm "$here/../../app/vendor/matrix/pkg/"
cp node_modules/matrix-js-sdk/LICENSE "$here/../../app/vendor/matrix/"
rm -rf "$t"
