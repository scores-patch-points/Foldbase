export const promisify = (f) => (...a) => new Promise((ok, no) => f(...a, (e, v) => (e ? no(e) : ok(v)))), inspect = (x) => JSON.stringify(x), format = (...a) => a.join(' ');
export const TextDecoder = globalThis.TextDecoder, TextEncoder = globalThis.TextEncoder, isDeepStrictEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b), deprecate = (f) => f;
export default { promisify, inspect, format, TextDecoder, TextEncoder, isDeepStrictEqual, deprecate };
