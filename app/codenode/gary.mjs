// gary.mjs: Gary keeps the door (vendor/gary, the-fold's). He reads the words this node writes to Claude:
//   information-not-prohibition, no-apparatus, no-json-ask   our own wording; a REFUSE finding stops the call
//   question-last       the person's ask ends the prompt, word for word
//   nothing-twice       fold.mjs gives each file once, and no history
// What is bent: he strikes addresses (name.js#3-9) from prompts; here code and results ride as they are, or an edit would
// not match. Only Claude's own earlier words are struck. His rules were measured on small models; on Claude, unmeasured.
import { makeGary } from '../vendor/gary/gary.js';
import { apparatusMentions, strikeAddresses } from '../vendor/gary/firewall.js';

const gary = makeGary({ strikeAddresses, apparatusMentions });

export const SYSTEM = `This is coding work in one project folder on the person's own computer. They are usually on a phone, so a few words serve them best.
This is one piece of the work. The code it touches is given as it is now: a small file whole, a large one in the pieces that bear, with the first line of every other piece. search gives line numbers and read_file a range of them.
edit_file changes an existing file. An HTML, Markdown, SVG or image file is shown beside the chat.
Text like ⟦secret.1a2b3c4d⟧ is a stand-in for a value kept on their computer: copied exactly where the value belongs, it becomes that value.
Commits, pushes and pull requests are made when the person asks for one.`;

export const NEXT = 'The steps above were taken for this ask or earlier ones; what comes now is the next step, or a few words if it is done.';

/** every rule read over words this node wrote (never over files or results) */
export const read = (words) => gary.check([{ role: 'system', content: words }, { role: 'user', content: 'ask' }]).findings;
export function door(words) {
  const refused = read(words).filter((f) => f.severity === 'refuse');
  if (refused.length) throw new Error(`not sent: ${refused.map((f) => f.rule).join(', ')}`);
}
export const struck = (text) => strikeAddresses(text);
