'use strict';
// boot.cjs: the first thing the protected copy of the app runs (app-copy.mjs). Any program of the person's can start it, and say how: so it starts one way only.
const { app, dialog } = require('electron');
const KEEP = /^(HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_[A-Z]+|__CF[A-Za-z_]*|SSH_AUTH_SOCK)$/;   // regex-ok: names of settings
const LOUD = ['SSLKEYLOGFILE', 'ELECTRON_ENABLE_LOGGING', 'ELECTRON_LOG_FILE', 'ELECTRON_OVERRIDE_DIST_PATH'];   // read before this runs: forgetting them now would be too late
const odd = process.argv.slice(1).filter((a) => !/^-psn_\d+_\d+$/.test(a)), loud = LOUD.filter((k) => process.env[k] !== undefined);   // regex-ok: what macOS itself once added
for (const k of Object.keys(process.env)) if (!KEEP.test(k)) delete process.env[k];   // regex-ok: as above
process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin';
process.on('SIGUSR1', () => {});
if (odd.length || loud.length) { app.whenReady().then(() => { dialog.showMessageBoxSync({ type: 'warning', message: 'Foldbase was opened in a way that lets other programs look in.', detail: 'Open it from the Dock.', buttons: ['Quit'] }); app.exit(1); }); } else require('../main.cjs');
