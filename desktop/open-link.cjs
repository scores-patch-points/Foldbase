'use strict';
// A foldbase://link#... address clicked elsewhere: what of it the app takes. Anyone can send such a link, so only these four shapes are passed on, and
// the person is asked first (main.cjs). Returns the address the page's own "Enter a code" reads, or null.
const SHAPES = /^(join=eodb-join:[123]:[A-Za-z0-9_-]{1,8000}|p=[A-Za-z0-9_-]{22}|v=[0-9a-f]{64}|i=[A-Za-z0-9_-]{40,1200})$/;   // regex-ok: link format
function openedLink(url) {
  const at = /^foldbase:\/\/link\/?#(.+)$/.exec(String(url || ''))?.[1];   // regex-ok: link format
  return at && SHAPES.test(at) ? `https://foldbase.org/#${at}` : null;
}
module.exports = { openedLink };
