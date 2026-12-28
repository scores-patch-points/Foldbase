// config.js inside the Android app (build.sh puts it in the APK; the hosted web app has no such file). It runs before anything else on the page.
// A space made here starts with phones beside it as its only way to sync: there is no server this app assumes. Add a relay under Settings, Backup routes.
window.EODB_ROUTES = ['nearby:'];
// Messages alone needs a place where two people who are not side by side can meet: these carry sealed bytes only, and nothing else in the app syncs to them.
window.EODB_MEET = ['relay:https://hyphae.social/relay', 'relay:https://eodb.prometheoid.workers.dev'];
window.EODB_SITE = 'https://foldbase.org/';   // where an invite link opens: this app's own address means nothing to anybody else
window.EODB_SHELL = (function () {
  var port = null, wanted = null, browser = null, waiting = [], hear = [];
  // the shell sends the radio as a message port once the page has loaded, with the word it first set in window.__radioWord (MainActivity.handOver)
  window.addEventListener('message', function (e) {
    if (window.__browserWord && e.data === window.__browserWord && e.ports[0]) {   // the Browser's port, by its own word
      browser = e.ports[0];
      browser.onmessage = function (m) { var o; try { o = JSON.parse(m.data); } catch (x) { return; } hear.forEach(function (f) { f(o); }); };
      waiting.splice(0).forEach(function (t) { browser.postMessage(t); });
      return;
    }
    if (!window.__radioWord || e.data !== window.__radioWord || !e.ports[0]) return;
    port = e.ports[0];
    if (wanted) wanted(port);
  });
  // a file a page of the app makes keeps the name it was given, and stays readable long enough for the shell to save it (MainActivity, Save.java)
  var A = window.HTMLAnchorElement, U = window.URL;
  if (A && U && U.revokeObjectURL) {
    var names = window.__fbNames = {}, click = A.prototype.click, revoke = U.revokeObjectURL.bind(U);
    A.prototype.click = function () { if (this.download) names[this.href] = this.download; return click.apply(this, arguments); };
    U.revokeObjectURL = function (u) { if (names[u] === undefined) return revoke(u); setTimeout(function () { delete names[u]; revoke(u); }, 180000); };
  }
  // the Browser's pages are web views of the phone's own: what the page says to them and hears from them (app/browser-host-android.mjs)
  var pages = {
    send: function (o) { var t = JSON.stringify(o); if (browser) browser.postMessage(t); else waiting.push(t); },
    listen: function (f) { hear.push(f); return function () { var i = hear.indexOf(f); if (i >= 0) hear.splice(i, 1); }; },
  };
  // no capture: true, as Android is not asked for the camera or microphone yet, so the page does not offer them
  return { kind: 'android', browser: pages, onRadio: function (take) { wanted = take; if (port) take(port); } };
})();
