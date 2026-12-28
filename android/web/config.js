// config.js inside the Android app (build.sh puts it in the APK; the hosted web app has no such file). It runs before anything else on the page.
// A space made here starts with phones beside it as its only way to sync: there is no server this app assumes. Add a relay under Settings, Backup routes.
window.EODB_ROUTES = ['nearby:'];
// Messages alone needs a place where two people who are not side by side can meet: these carry sealed bytes only, and nothing else in the app syncs to them.
window.EODB_MEET = ['relay:https://hyphae.social/relay', 'relay:https://eodb.prometheoid.workers.dev'];
window.EODB_SITE = 'https://foldbase.org/';   // where an invite link opens: this app's own address means nothing to anybody else
window.EODB_SHELL = (function () {
  var port = null, wanted = null;
  // the shell sends the radio as a message port once the page has loaded, with the word it first set in window.__radioWord (MainActivity.handOver)
  window.addEventListener('message', function (e) {
    if (!window.__radioWord || e.data !== window.__radioWord || !e.ports[0]) return;
    port = e.ports[0];
    if (wanted) wanted(port);
  });
  // no capture: true, as Android is not asked for the camera or microphone yet, so the page does not offer them
  return { kind: 'android', onRadio: function (take) { wanted = take; if (port) take(port); } };
})();
