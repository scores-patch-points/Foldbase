// Where this app's blind pipe is (pipe/server.mjs), used only by cloud-setup.html. A copy of the app run by someone else changes this line, or sets
// window.EODB_PIPE in config.js; an empty address turns browser setup off. The setup page must NOT be served from the same machine as the pipe.
window.EODB_PIPE = window.EODB_PIPE || 'wss://pipe.hyphae.social/';
