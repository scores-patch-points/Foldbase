# Can the agent grade itself by reading back? (2026-12-14, written before readback-run.mjs)
Page: the local copy with event details. fillDialog as it is, seeds 701–740 (never loaded), trap "none", flow chosen by
the page. After it runs, the agent opens each event on the grid that carries the asked name, reads the details as text,
and says for each asked part (name, start, end, place, guest, repeat) whether it is there. Only the request and the
page's visible text are used. The truth (the page's store) scores the agent's verdicts, never feeds them.
Counted: verdicts that agree with the truth, false "it is there", false "it is missing"; and cases where nothing could be
opened. PASS = no false "it is there".
