// settle.mjs: SIG at Ground (settle-PREREG.md). Naming what is absent: before she says a form has no place for something,
// she looks where she safely can. "Not in view" and "not there" are different answers, and a void is signed with its extent:
// what she opened, what she did not press, and the question that leaves.

/**
 * @param what  what a place is wanted for, in words ("the guest")
 * @param page  { has: async () => boolean, openers: async () => [{ text }], open: async (opener) => void, unpressed: async () => [button texts] }
 * @returns { answer: 'here' | 'behind' | 'absent', opened: [texts], unpressed: [texts], question: string | null }
 */
export async function settle(what, page) {
  if (await page.has()) return { answer: 'here', opened: [], unpressed: [], question: null };
  const opened = [];
  for (;;) {
    const next = (await page.openers()).find((o) => !opened.includes(o.text));
    if (!next) break;
    opened.push(next.text);   // each is opened once: a second press would fold it away again
    await page.open(next);
    if (await page.has()) return { answer: 'behind', opened, unpressed: [], question: null };
  }
  const unpressed = (await page.unpressed()).filter((t) => !opened.includes(t));
  return { answer: 'absent', opened, unpressed, question: unpressed.length ? `is there a place for ${what} behind ${unpressed.map((t) => `"${t}"`).join(', ')}?` : null };
}
