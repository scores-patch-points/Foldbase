# Experiment 2: the model behind the learner, and learning from right-or-wrong only (MASSIVE 1.1)

Written before anything here was scored. A change after results are seen goes in an erratum. Every number: **DEV**
(exploratory in the sense that the parts being combined were chosen after looking at exam 1). Test stays sealed.

## Part A: does a model at the end help, on every case?
- Learner: `traces.mjs`, taught the same 100,000 tutored lessons as training 1. It gained `rank()`; `read()` is
  unchanged. **Check:** learner alone must give training 1's probe figures (found 0.672, wrong 0.038, clean and typos
  together), or the run is void.
- Model: `gemma2:2b`, temperature 0, asked directly with the buttons listed, only where the learner presses nothing.
- Rule: the model's pick is pressed only if it is among the learner's top k.
- **k is not chosen on the probe.** It is chosen on lessons 100,001 to 101,500 of the training order (never taught),
  made into 8-button pages, the right one absent in a quarter and typos in half: the k from {1,2,3,4,5,6,8,10,any}
  with the most right presses minus wrong presses. That a wrong press costs what a right one is worth is a typed choice.
- Reported on exam 1's 2,080 dev cases, for every k, with the chosen one marked.

## Part B: can it learn when told only right or wrong, and does a model tutor speed it?
- `es-ES` and `sw-KE`, each alone, 1,000 train lessons, 8 buttons with the right one there.
- Up to 3 tries a lesson; after a try it is told only right or wrong; it learns only from a right one.
  **A** learner only (its ranking, then the rest at random). **B** learner's first choice, then the model's pick, then
  the learner's next. **C** the model's pick first, then the learner's. **T** told the right answer (the ceiling).
- Measured after 100, 300 and 1,000 lessons on all that language's dev requests, the learner reading alone.
  Also: the share of lessons it got right within its 3 tries.
- **Would refute "a model tutor speeds learning":** at 300 lessons neither B nor C above A by more than 2 points.
