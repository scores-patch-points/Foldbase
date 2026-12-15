# Falsification of two claims about hyphae, pre-registered 2026-12-15 (before any run)

Claim T: spreading sealed copies over many platforms and protocols reduces traceability, meaning two observers of two different places cannot easily join their records by shape (size, bytes, name) or by timing.
Claim A: the same design improves accessibility to content, meaning content stays reachable when devices or places are down.

Everything here is EXPLORATORY: stand-in shelves in one process, generated traffic, one machine, one run of each seeded trial set. The engine is the real one (app/engine.mjs at branch feat/gdrive-shelf-oauth, base ca75f6c). Nothing is held-out.

## Tests and what would falsify each

T1 (as built). Real engine, two stand-in shelves (a Drive route and a Fastmail route), 40 writes. Each shelf logs every object it receives: name, size, sha256 of bytes, arrival time.
  Attacker: sees both shelf logs, tries to match each object on shelf 1 to its twin on shelf 2.
  Falsified if: more than 50% of objects are matched correctly by any one of name, exact bytes, or exact size alone. (Chance is about 1/40.)

T1b (as built, network side). Same run, real clock: gap between the two shelves receiving the same object.
  Falsified if: median gap is under 1 second, since an observer of one network address then joins the two requests by time alone.

T2 (the planned wrapper, simulated on the real sizes from T1; the wrapper is NOT built). Variants: W1 re-seal per shelf; W2 W1 plus padding to buckets 1 KiB, 16 KiB, 256 KiB, 1 MiB; W3 W2 plus an independent exponential delay on each shelf; W4 W3 plus cover objects on each shelf at a given multiple of the real rate. Attacker: greedy minimum time-distance matching, restricted to the same size bucket. 300 trials of 60 real events per cell.
  Delay mean D is measured against the mean gap between real events, as a ratio rho = D / gap, tried at 0.1, 1, 10, 100.
  Falsified if: at any rho in {0.1, 1}, attacker precision stays above 3 times chance. That would mean delays alone do not hide a busy or ordinary pocket.
  Also tested: sparse pocket, 8 real events, same variants. Falsified if precision stays above 3 times chance at rho = 10.

A1 (real engine). Two devices of one space, relay gone, two stand-in shelves. Scenarios: none down, shelf 1 down, shelf 2 down, both down, shelf 1 signed out. After a write on device F, can device G read it?
  Falsified if: any scenario with at least one shelf up and answering leaves G unable to read the write.

A2 (analytic, no engine). Independent failure probability p per place at 0.05 and 0.2; availability for 1, 2 and 3 places; and for two places of one owner that fail together.
  Falsified if: two same-owner places give no higher availability than one place.

A3 (structural, read from code and docs, not measured). Count of parties that can obtain the whole ciphertext archive by breaching one place, and of parties holding the key.
  Reported, with no threshold: more places holding a full copy makes it easier to obtain the archive, and a helper node that is a member holds the key.
