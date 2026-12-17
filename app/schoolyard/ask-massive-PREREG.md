# Experiment 3: ask when unsure (MASSIVE 1.1)

Written before anything here was scored. A change after results are seen goes in an erratum. Every number: **DEV**.
Test stays sealed.

## The rule (`unsure.mjs`)
The learner's confidence is how far its first button is ahead of its second, per known piece of the request. It asks
when that is under the point where, on lessons it was never taught, its first guess was right less than half the time.
Asking offers up to three of the page's buttons.

## Part A: what does asking gain?
- Learner as in training 1 (100,000 tutored lessons). The cut comes from lessons 101,501 to 104,500 (never taught,
  not the ones experiment 2 chose k on).
- Exam 1's 2,080 dev cases. When asked, a stand-in for the person picks the right button if it is offered, else none.
  **This is a perfect answerer**; a person will do worse.
- Offers: (i) the learner's three; (ii) its two and the small model's pick, asked directly.
- Reported: share asked, found, wrong, held back. Beside it, the same share asked **at random**.
- **Would refute "it knows when it is unsure":** found when asking by the rule not above asking the same share at
  random by more than 2 points.

## Part B: does asking make it learn from fewer answers?
- `es-ES` and `sw-KE`, each alone, 3,000 train requests in turn. It asks when unsure and is told the right button;
  when sure it presses, and learns only if that worked. Its cut comes from its own record of guesses.
- At 300, 1,000 and 3,000 requests: how often it asked over the last 100, how often it was wrong when it did not ask,
  and, on all that language's dev requests, how often its first guess is right, beside a learner simply told the answer
  to the same **number** of requests.
- **Would refute "asking picks better lessons":** at 3,000 requests not above the told learner by more than 2 points.
