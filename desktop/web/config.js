// config.js inside the Mac app (build.sh puts it in the bundle; the hosted web app has no such file). It runs before the page's own code.
// A space made here starts with no server: there is none this app assumes. Add a relay under Settings, Backup routes. (How the app connects is not set
// here or anywhere a page can reach: see desktop/src/Mode.swift.)
window.EODB_ROUTES = [];
