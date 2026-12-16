# NUL at Ground: does she know what an untouched page looks like? (2026-12-15)

The first gap in cube order (rank 0), on the owner's instruction to fill the gaps in order. Canon read first: Zenodotus `native/docs/THE-27-CELLS.md` at f8ab7876, NUL·Ground is `measure`, "differentiating the ground itself: a declared statistic tested against a licensed, deliberately broken null", because "a statistic insensitive to its perturbation fails invisibly". Its organ (`native/organs/measure.js`) is for numeric series and tables, so none of its code is used; two of its rules are: no verdict without a ground (`no_ground`), and the statistic must be shown to catch real changes.

**What is built (`untouched.mjs`).** A look is what is visible on the page: for each visible element with words, a value or a state, where it is and what it shows. Before she acts she looks 5 times, 300 ms apart (5 and 300 are declared, typed). Whatever differed between those looks is what the page does on its own and is left out. Afterwards a look is `changed` if anything else appeared, disappeared or shows something different, else `untouched`. No threshold. With no ground it refuses.

**Test.** The test page with visible events (`…-details.html`), seeds 2701-2740 (fresh), trap none. Each episode starts from a fresh copy of the page and its own ground. Truth is fixed by what the episode does, and for the last one by the harness's store.
- wait: nothing for 2 s. Truth untouched.
- blank: a click on a point with nothing interactive under it. Truth untouched.
- round trip: open the form, then press a dismissing button. Truth untouched (nothing was made). A page with no dismissing button in view is skipped and counted.
- open: open the form and leave it open. Truth changed.
- type: open the form and type into its first text box. Truth changed.
Each episode runs on two pages: **as it is**, and **moving**: the same page with a clock and a status line added that rewrite themselves every 100 ms.

**Arms, on the same looks.** ground: as above. naive: one look before, one look after, any difference is `changed`.

**Scored.** False alarms: truth untouched, said changed. Catches: truth changed, said changed. Per page and episode kind, with counts.
**Falsifiers.** 1. The ground misses a real change that naive catches on the page as it is (the statistic lost sensitivity by leaving things out). 2. On the moving page the ground raises as many false alarms as naive (the null buys nothing). 3. On the moving page the ground catches fewer real changes than it does on the page as it is, by more than the episodes that were skipped (self-motion blinds it).

**Limits, stated before.** One page family; the moving page is made moving by me, in two ways only; something that changes on its own more slowly than the 1.2 s she watches will be called her doing; something she does inside a part that moves on its own will be missed; this tests the capacity, not whether it helps her finish a task. No model is used. One run, one machine.

## Erratum 1 (2026-12-15, after a smoke run on seeds 2691-2693, before any registered page was run)
The registration said 5 looks 300 ms apart. The added status line cycles through three words every 100 ms, so it repeats every 300 ms, showed the same word at every look, was not counted as restless and raised false alarms. Evenly spaced looks cannot see what repeats in step with them. The looks are now 5 at uneven gaps of 173, 311, 229 and 419 ms (declared, typed). Nothing else changes; the registered seeds 2701-2740 are unread.
