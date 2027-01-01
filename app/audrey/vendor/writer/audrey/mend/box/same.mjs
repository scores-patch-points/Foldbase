// COPIED from exam/lib/same.mjs, 2026-12-25, unchanged below this line.
// Are two values the same? Order counts in lists, not in the names of an object. -0 is 0. Missing is not null.
export function canon(v) {
  if (v === undefined) return 'undefined';
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : v === 0 ? '0' : String(v);
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? 'function' : JSON.stringify(v);
  if (Array.isArray(v)) return `[${Array.from(v, canon).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
}
export const same = (a, b) => canon(a) === canon(b);
