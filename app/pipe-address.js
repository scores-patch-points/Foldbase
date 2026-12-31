// Where this app's blind pipe is (pipe/server.mjs). A copy of the app run by someone else changes these lines, or sets them in config.js.
// It carries Gmail and web sites (deploy/pipe/README.md), for Gmail by app password, web sites and feeds. Empty turns both off:
// Gmail then connects by Google's own sign-in, and Feeds reads only the sites that let a browser read them.
// A copy opened on this computer (the desktop app, or serve.mjs) uses its own server's, so nothing passes through anybody else's machine.
window.EODB_PIPE_WIDE = window.EODB_PIPE_WIDE ?? (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname) ? `ws://${location.host}/pipe/` : 'wss://matrix.foldbase.org/pipe/');
// A second pipe, run by SOMEBODY ELSE, for web sites, set by hand: then neither pipe is told both who and which site. The same host twice fails. Empty: as relays.mjs lists them (deploy/pipe/README.md, "Two relays").
window.EODB_PIPE_SECOND = window.EODB_PIPE_SECOND ?? '';
