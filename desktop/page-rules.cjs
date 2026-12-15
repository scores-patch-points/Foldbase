'use strict';
// page-rules.cjs: two things every page view of this app needs, said once for the Browser (browser-host.cjs) and for the claim's views
// (claim-run.cjs, claim-hands.cjs). Kept apart from Electron so it can be read and tested on its own.

/** a page that says it is "Electron" or this app gets the pages built for something that is not a browser; it is Chromium, so it says so */
const plainUserAgent = (userAgent, appName) => userAgent.split(' ').filter((t) => !t.startsWith('Electron/') && !t.startsWith(`${appName}/`)).join(' ');

/** a line of a script run in a page, giving it `vis(element)`: can a person see it? */
const VISIBLE_IN_PAGE = `const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };`;

module.exports = { plainUserAgent, VISIBLE_IN_PAGE };
