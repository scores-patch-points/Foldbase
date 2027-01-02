// make-start.mjs: make.html in Foldbase. Only an app that can keep a page itself is its host; an older one, or a browser, uses the person's account.
import { draw } from './make-page.mjs';
const p = globalThis.foldbaseHost?.places; draw(document, { host: p?.page ? p : null });
