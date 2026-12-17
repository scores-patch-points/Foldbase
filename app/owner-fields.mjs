// owner-fields.mjs: WHAT ONLY THE OWNER'S DEVICES MAY READ. Everything in a space's log can be read by everybody who can read the space, a view-only link included. Some entries carry a thing that is not theirs to
// read: a sign-in to the owner's storage, the key that opens what people send a form. A kind says which of its fields those are (`owners` in its descriptor, kinds.mjs), and for such a field the log has one form:
// sealed to the owner's devices. The engine refuses to write it any other way (engine.mjs append), opens it on a device it was sealed to, and hands every other device the seal.
//
// A seal is bound to where it was made: the descriptor's `bind(body)` and the field. One copied into another entry opens as nothing, because what an owner's device does with a value depends on the field it arrives in.
//
// A path names a field of a body. Where a field on the way is a string of JSON (several kinds keep their body as `json`), the path goes into it.
const SEALED = '$owners';
export const isSealed = (v) => !!v && typeof v === 'object' && !!v[SEALED] && typeof v[SEALED] === 'object';
const empty = (v) => v === undefined || v === null || v === '';
const inside = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return undefined; } };

function read(body, path) {
  let v = body;
  for (let i = 0; i < path.length; i++) {
    if (i) v = inside(v);
    if (!v || typeof v !== 'object') return undefined;
    v = v[path[i]];
  }
  return v;
}
function write(body, path, value) {
  const [k, ...rest] = path;
  if (!rest.length) return { ...body, [k]: value };
  const child = inside(body[k]);
  if (!child || typeof child !== 'object') return body;
  const next = write(child, rest, value);
  return { ...body, [k]: typeof body[k] === 'string' ? JSON.stringify(next) : next };
}

/** `table` is a kind table (hyphae/kinds.mjs kindTable) */
export function ownerFields(table) {
  const of = (op) => (table.descriptor(op) || {}).owners || null;
  const bound = (o, body, path) => `${o.bind(body)}|${path.join('.')}`;
  return {
    has: (op) => !!of(op),
    /** the operation that says an entry of `op` again, about the same thing */
    again: (op) => of(op).again || op,
    /** for each sealed field of `body`, the set of devices that can read it */
    readers(op, body) {
      const o = of(op); if (!o) return [];
      return o.paths.map((path) => read(body, path)).filter(isSealed).map((v) => new Set(Object.keys(v[SEALED])));
    },
    /** the first field of `body` that would go into the log readable by everyone, as words for an error, or null */
    clear(op, body) {
      const o = of(op); if (!o) return null;
      for (const path of o.paths) { const v = read(body, path); if (!empty(v) && !isSealed(v)) return path.join('.'); }
      return null;
    },
    /** `body` with those fields sealed. `seal(text)` seals to the owner's devices. A field that is already a seal stays as it is. */
    async seal(op, body, seal) {
      const o = of(op); if (!o) return body;
      let out = body;
      for (const path of o.paths) {
        const v = read(out, path); if (empty(v) || isSealed(v)) continue;
        out = write(out, path, { [SEALED]: await seal(JSON.stringify({ for: bound(o, body, path), v })) });
      }
      return out;
    },
    /** `body` with every field this device can open put back as it was, or null when it can open none. `open(wraps)` gives the text, or null. */
    async open(op, body, open) {
      const o = of(op); if (!o) return null;
      let out = body, any = false;
      for (const path of o.paths) {
        const v = read(out, path); if (!isSealed(v)) continue;
        const text = await open(v[SEALED]); if (typeof text !== 'string') continue;
        const said = inside(text); if (!said || said.for !== bound(o, body, path)) continue;
        out = write(out, path, said.v); any = true;
      }
      return any ? out : null;
    },
    /** what is shown of an entry written in the clear before there were seals: a kind may say such a value is not to be used again (`dropExposed`) */
    shown(op, body) {
      const o = of(op); if (!o || !o.dropExposed) return body;
      let out = body;
      for (const path of o.paths) { const v = read(out, path); if (!empty(v) && !isSealed(v)) out = write(out, path, ''); }
      return out;
    },
  };
}
