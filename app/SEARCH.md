# One box for the space and the web

Written 11 Dec 2026. What the search box is for, what exists, what does not, and the numbers in it that are typed in (declared, not measured).

## The idea

The box at the top is one question asked of two places that should not be mixed: **what is already yours** (the space: notes, files, tables, mail, bookmarks, pages you have read) and **what is out there** (the web, Wikipedia). A search engine answers only the second, a workspace only the first; a person asks one question. So the page answers in **lanes**, never in one blended ranking:

1. **In your space** first. It is free, instant and private: nothing was sent anywhere for it. It is the same list as the jump palette.
2. **The web**, with the engine's name on the lane and, when a SearXNG answered, the engines it merged.
3. **Wikipedia**, which opens as a clickable page: the referents on it connect back to the space.

Lanes are not merged because merging needs a weight (how much is a note worth against a web page?) and that is a hand-set line (rule 13). A lane order is a plain statement; a blend is a claim.

## What exists

- `searchpage.js` draws the lanes; `webcache.js` keeps every outside answer on this device and gives up on a slow site; the page says who was sent the words.
- `search-bridge.mjs` + `/search/*` on `serve.mjs`: the server asks the engine, so a key never reaches the page. Set by name in the server's environment: `BRAVE_API_KEY` (Brave's own index) or `SEARXNG_URL` (a SearXNG you run, which asks several engines — Startpage, Brave, DuckDuckGo and others — and says which answered; its settings must allow the `json` format). Nothing set is said on the page, with what to set; a bridge that fails is shown failing and the independent index (Marginalia) answers, named as the stand-in.
- **Startpage** is the Browser's default engine (mainstream results through a service that does not pass on who asked). A page cannot frame or read it, and a program is not let in either: every request from a program, including one made the way SearXNG's own Startpage engine makes it, is answered with an Anubis proof-of-work challenge page (a bot check that a real browser passes and a script does not). Solving it from a program would be defeating that check, so it is not done. Startpage is opened as a page instead: in the desktop app and the extension that is a real Chromium tab; in a plain browser it is a tab of that browser, one press away at the top of the results.

## What does not exist yet, in the order it matters

1. **The query read as language.** The words should go through the reader (Panini's bridge exists) and, when they name a referent that is in the space, open that referent's profile beside the results. Today the space lane is the palette's substring match on names, which misses a multi-word question.
2. **Pages you have read are part of the space.** `pageread.js` remembers them; the space lane does not list them yet.
3. **Ask as the fourth lane**: an answer with its sources drawn from the lanes. It needs the text of the top web results, which a page cannot fetch; a `/web/page` route on the server (or the desktop host) is the way, and the same crossing and disclosure as every other call.
4. **A real mainstream-quality web lane with no setup.** Not possible from a page without a key or a server of your own; what is here is honest about that.

## Typed gaps (hand-set, awaiting a measure or the owner's choice)

`SP_COUNT` 10 results per source · `SP_SPACE` 6 things from the space · `SP_WAIT` 8 s a page waits for one source · `SP_PRIVATE` the three engines offered as links (the owner named Startpage; the other two are mine) · `BM_SHOW` 12 bookmarks on the home card · in the bridge: `MAX_QUERY` 400 characters, `COUNT` 10, `WAIT_MS` 10 s · `WEB_AGE.search` 30 days (how long a kept search is shown before it is asked again; long for a web search, chosen when the only source was a stable index).

## Checked, and not

Checked on 11 Dec 2026: Startpage's page is not frameable (`x-frame-options: SAMEORIGIN`) and answers a program, even one asking the way SearXNG's engine does (home page, token, POST), with the same Anubis challenge page instead of results (the challenge was seen on 11 Dec 2026 and nothing was solved); the public SearXNG servers tried answered a program with a bot check or a 429; Marginalia's public API and Wikipedia's allow a page to read them. The bridge was run end to end against a stand-in SearXNG (a real socket, a real pairing, the real page) and against faked Brave and SearXNG answers in the tests. It has **not** been run against Brave's live API (no key) or a real SearXNG.
