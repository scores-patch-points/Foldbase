// always-on.js: only an always-on server can receive things (a form's answers, a webhook). A phone or a browser tab sleeps, so it is never a
// recipient: it collects from a registered server. A server is registered when it is connected under My cloud; it must be at an address others can
// reach. This can check that a server answers now, not that it will stay up: that is what the person registering it says.
(function (root) {
  // addresses that only mean something on one computer or one local network
  const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[::1\]|\[f[cd])|\.(local|localhost|internal)$/;   // regex-ok: host name
  /** can people elsewhere reach it? `here` is the app's own host: a copy of the app being tried out on this computer may use a server on it */
  function reachable(url, here) {
    let u; try { u = new URL(url); } catch (e) { return false; }
    const local = (h) => PRIVATE.test(h) || (!h.includes('.') && !h.includes(':'));
    if (local(u.hostname)) return !!here && local(here);
    return u.protocol === 'https:';
  }
  const registered = (account, here) => !!account && account.alwaysOn !== false && reachable(account.server, here);
  // said wherever Cloudflare is offered (cloud-setup.html and setup/wizard.mjs carry the same words)
  const CLOUDFLARE_NOTE = '<b>Cloudflare is a third party.</b> It is a large, well-regarded company, but using it means someone other than you could potentially see your data. The most private way to run automations is on a computer of your own that you leave on.';
  root.EODB_ALWAYS_ON = { reachable, registered, CLOUDFLARE_NOTE };
})(typeof window === 'object' ? window : globalThis);
