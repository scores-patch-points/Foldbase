Vendored, never edited: the portable modules of the pharos repository (scores-patch-points/pharos-prepublic), copied from its commit named below.
Their sha256 hashes are in VENDOR.sha256 and checked by app/test/vendor.test.mjs: a mismatch means a file was edited or the copy is out of date.
To update: copy the files from a newer pharos commit, regenerate VENDOR.sha256 (cd app/vendor/pharos && shasum -a 256 *.mjs cells.json > ../VENDOR.sha256), and change the commit below.
pharos commit: 9ca6bd7940fd72307bc03f892e1f3fe3064c55ae

Also vendored, never edited: the chat modules of the foldbase-chat repository (local repo ~/Downloads/workspace/foldbase-chat, not yet on a remote), copied to chat/ from its commit named below.
Their hashes are in VENDOR.sha256 under the name chat/<file>. To update: copy the files from a newer foldbase-chat commit, regenerate those lines (shasum -a 256 chat/*.mjs), and change the commit below.
foldbase-chat commit: 40c23f2c811a9f0570ce326e1c7fe1c49d5b30fd
