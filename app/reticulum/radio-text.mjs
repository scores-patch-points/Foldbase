// the numbered pieces of a page read over radio, told apart from talk. Browser-safe: radio.mjs (Node) and radio-chat.mjs both use it.
export function parsePiece(s) {
  const m = /^\[([0-9a-f]{8}) (?:(\d+)\/(\d+)|!)\]/.exec(String(s));   // regex-ok: our own piece header
  if (!m) return null; const text = String(s).slice(m[0].length);
  if (m[2] === undefined) return { id: m[1], said: text };
  const i = Number(m[2]), of = Number(m[3]);
  return i >= 1 && i <= of && of <= 1000 ? { id: m[1], i, of, text } : null;
}
