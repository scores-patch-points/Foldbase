// Where this app's blind pipe is (pipe/server.mjs), used only by cloud-setup.html. A copy of the app run by someone else changes this line, or sets
// window.EODB_PIPE in config.js; an empty address turns browser setup off. The setup page must NOT be served from the same machine as the pipe.
window.EODB_PIPE = window.EODB_PIPE || 'wss://hyphae.social/pipe/';
// The pipe that also carries Gmail and web sites (deploy/pipe/README.md), for Gmail by app password, web sites and feeds. Empty turns both off:
// Gmail then connects by Google's own sign-in, and Feeds reads only the sites that let a browser read them.
// A copy opened on this computer (the desktop app, or serve.mjs) uses its own server's, so nothing passes through anybody else's machine.
window.EODB_PIPE_WIDE = window.EODB_PIPE_WIDE ?? (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname) ? `ws://${location.host}/pipe/` : 'wss://matrix.foldbase.org/pipe/');
// A second pipe, run by SOMEBODY ELSE, for web sites, set by hand: then neither pipe is told both who and which site. The same host twice fails. Empty: as relays.mjs lists them (deploy/pipe/README.md, "Two relays").
window.EODB_PIPE_SECOND = window.EODB_PIPE_SECOND ?? '';
