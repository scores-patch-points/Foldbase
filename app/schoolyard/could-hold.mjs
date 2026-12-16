// could-hold.mjs: SIG at Figure, at the level of one box (hold-PREREG.md): could this box hold this part? A witness, not a choice.
import { marks, fits } from './box-choose.mjs';
const PARTS = ['name', 'place', 'guest'];

/** beliefs: Map "part|label" -> state, from what she has seen boxes take -> (part, box) -> 'yes' | 'no' | 'unknown' */
export function couldHold(beliefs) {
  return (part, box) => {
    const state = (p) => beliefs.get(`${p}|${box.label}`);
    if (state(part) === 'refused') return 'no';
    if (state(part) === 'held') return 'yes';
    if (PARTS.some((p) => p !== part && state(p) === 'held')) return 'no';
    if (String(box.placeholder || '').includes('@')) return part === 'guest' ? 'yes' : 'no';
    const read = new Set([...marks(box.label), ...marks(box.placeholder || '')]);
    if (fits(read, part) > 0) return 'yes';
    if (PARTS.some((p) => p !== part && fits(read, p) > 0)) return 'no';
    return 'unknown';
  };
}
