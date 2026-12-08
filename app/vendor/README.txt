Vendored, never edited: the portable modules of the pharos repository (scores-patch-points/pharos-prepublic), copied from its commit named below.
Their sha256 hashes are in VENDOR.sha256 and checked by app/test/vendor.test.mjs: a mismatch means a file was edited or the copy is out of date.
To update: copy the files from a newer pharos commit, regenerate VENDOR.sha256 (cd app/vendor/pharos && shasum -a 256 *.mjs cells.json > ../VENDOR.sha256), and change the commit below.
pharos commit: 9ca6bd7940fd72307bc03f892e1f3fe3064c55ae

Also vendored, never edited: the chat modules of the foldbase-chat repository (local repo ~/Downloads/workspace/foldbase-chat, not yet on a remote), copied to chat/ from its commit named below.
Their hashes are in VENDOR.sha256 under the name chat/<file>. To update: copy the files from a newer foldbase-chat commit, regenerate those lines (shasum -a 256 chat/*.mjs), and change the commit below.
foldbase-chat commit: 3ff8d9e4784a3d873c556639ff59238434b7b7f8

Also vendored, never edited: alhazen.js (the structural reader; MIT per its package.json) of the Alhazen repository, copied to alhazen/ from its commit named below.
It reads no scans itself (no OCR). It is carried for layout reading; the comparison view does not use it to decide what matches.
Alhazen commit: 5ca3278ec2079342cad6daeb102661843868fad4

Also vendored, never edited: the SurveyJS Form Library 3.3.0 (MIT, Devsoft Baltic OU), in forms/: survey-core 3.3.0 (survey.core.min.js, survey-core.min.css) and survey-js-ui 3.3.0 (survey-js-ui.min.js), from cdn.jsdelivr.net/npm. The two versions must match. Only the MIT Form Library: the SurveyJS Creator, Dashboard and PDF products are paid and are not used.

Also vendored, never edited: libcurl.js 0.7.5 (LGPL-3.0-or-later, github.com/ading2210/libcurl.js), in pipe/: libcurl.mjs, libcurl.wasm and its LICENSE, from cdn.jsdelivr.net/npm. It lets cloud-setup.html make its own TLS connection to Cloudflare through a blind pipe.
