// extension-gate.js: in a browser tab, Foldbase can only show a site in a frame, and most sites refuse that. Searching and browsing the web there
// takes a sealed line (sealed-net.mjs), over which a site that refuses is shown as a reading page, or the Foldbase extension (extension/frames.js), which lets
// sites show whole inside Foldbase's own Browser. With neither, in a browser that could have
// it (a Chromium one or Firefox, on a computer), the Browser says what to install. The desktop app has a browser of its own; a phone cannot take the
// extension, and Safari's build is not one to ask for until it has been tried there: both are left as they were.

/** set by the extension on this page (extension/app-bridge.js) once it is ready for it */
function extensionHere() { return !!(typeof document !== 'undefined' && document.documentElement.dataset.foldbaseExtension); }

/** which build of the extension this browser can be given: 'chromium' (Chrome, Edge, Brave, Opera, Vivaldi, Arc…), 'firefox', or '' for none */
function extensionKind(nav) {
  const ua = nav.userAgent || '', data = nav.userAgentData;
  if ((data && data.mobile) || /Android|Mobile|iPhone|iPad/.test(ua)) return '';   // regex-ok: a browser's own name for itself, not language
  if (data) return data.brands.some((b) => b.brand === 'Chromium') ? 'chromium' : '';
  if (/Firefox\//.test(ua)) return 'firefox';   // regex-ok: a browser's own name for itself
  return /Chrome\//.test(ua) ? 'chromium' : '';   // regex-ok: a browser's own name for itself
}

/** where this Chromium browser keeps its extensions */
function extensionsPage(nav) {
  const who = ((nav.userAgentData && nav.userAgentData.brands) || []).map((b) => b.brand).join(' ') + ' ' + (nav.userAgent || '');
  const found = [['Edg', 'edge'], ['Brave', 'brave'], ['OPR', 'opera'], ['Opera', 'opera'], ['Vivaldi', 'vivaldi']].find(([name]) => who.includes(name));
  return (found ? found[1] : 'chrome') + '://extensions';
}

function needsExtension(win = window) {
  return !win.EODB_PIPE_WIDE && !(win.foldbaseHost && win.foldbaseHost.browser) && !win.EODB_SHELL && !extensionHere() && !!extensionKind(win.navigator);
}

/** drawn where the Browser would be */
function extensionNotice(layer, nav = navigator) {
  const firefox = extensionKind(nav) === 'firefox';
  const steps = firefox
    ? ['Open about:debugging, then This Firefox', 'Press Load Temporary Add-on and choose the downloaded file', 'It stays until Firefox closes']
    : ['Unzip it', 'Open ' + extensionsPage(nav) + ' and turn on Developer mode', 'Press Load unpacked and choose the folder'];
  layer.innerHTML = '<div data-xg style="height:100%;overflow:auto;box-sizing:border-box;padding:48px 20px"><div style="max-width:420px;margin:0 auto">'
    + '<h2>Install the Foldbase extension to search the web</h2>'
    + '<p><a class="b p" style="text-decoration:none" href="' + (firefox ? '/extension-firefox.zip' : '/extension.zip') + '" download>Download</a></p>'
    + '<ol>' + steps.map((s) => '<li>' + s + '</li>').join('') + '</ol>'
    + '</div></div>';
}
