# Learning from the downloaded lessons (2026-12-14, written before lessons-run.mjs)
Data: ~/.pharos/lessons-v2, Mind2Web and WebLINX lessons with a request, a chosen element and others not chosen.
Task: pick the chosen element among itself and the stored others (at most 5). NOTE: the others were stored as those
sharing most words with the request, so word matching is handicapped by construction: this is not the live task.
Split by task or demonstration (hash), about 80% train, 20% test: no task is in both.
Arms: CHANCE; WORDS (most shared words, ties split); LABELS (traces.mjs: request -> label); CLICKED (traces.mjs: does a
label like this get pressed); BOTH (WORDS, ties broken by CLICKED). Learning curve: 0, 100, 1000, all train lessons.
