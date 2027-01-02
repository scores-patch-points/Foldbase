// gate.mjs — what in a heard turn settles it, and what she has no way to know. Read off the log entries the hub gives back (ask.mjs); nothing here reads words.
// janus marks a question as about the asker, or about here and now (follows.mjs, `about`). The mark changes no verdict and settles nothing, so it is NOT part of `settles`: the chat asks telling, meaning
// and the library first ("How do I bake bread?" is about the world), and says she has no way to know only when they have nothing (`beyond`).
// A contradiction among what was told answers a question only where janus wrote that the question rests on it (verdict clash, for that question); this door does not decide it.
/** the talk itself gives it: an answer held, counted, told by the clock, said before */
export const given = (r) => r.said.some((s) => !!(s.again /* "Why?": her last answer with what it rests on is hers to give, and no library's */ || s.answer || s.clock || s.filled || s.count || s.herself || s.recalled));
export const settles = (r) => given(r) || r.said.some((s) => !!(s.unanswered?.verdict === "clash" || (s.unanswered?.verdict === "open" && !s.asksWho && !s.unanswered.gaps.length && !s.alone) || s.unanswered?.gaps?.some((g) => g.gap === "not_understood_whole"))); // a held answer is hers to say: nothing else answers over it
export const beyond = (r) => r.said.some((s) => !!(s.about && s.act === "question" && s.unanswered && s.unanswered.verdict !== "clash" && (s.asksWho || s.unanswered.gaps.length)));
/** something was asked, in whatever language: by what it was heard as, for a door that has no marks of its own for that language */
export const asks = (r) => r.said.some((s) => s.act === "question");
/** WHO IS ASKED FIRST, in a language but English (2027-01-01: told "Mona a nagé avant Tariq.", "Qui a nagé en premier ?" was answered with an article whose name has "premier" in it, for the look-up had begun first and its find won):
 *  a person's own texts, then what she was told in the talk, and only then what is looked up. own, look: () → whether it answered; has: what was told answers it; open: lets out what was found meanwhile. → "own" | "told" | "found" | null */
export async function firstAsked({ own = async () => false, has = false, open = () => {}, look }) { if (await own()) return "own"; if (has) return "told"; await open(); return (await look()) ? "found" : null; }
/** WHETHER THE ENCYCLOPEDIAS ARE ASKED BESIDE AN ANSWER GIVEN IN ENGLISH: not where what she was told in the talk answers it (2027-01-02: told "Mona knows Tariq.", "Does Mona know Tariq?" was answered, and then an order of monks was looked up), nor for what was only supposed, nor where the answer began with them */
export const alongside = (r) => !r.supposed && !r.started && !given(r);
