// fresh-request.mjs: the request for a page of the test harness, and never the page before's. The harness sets its task at once
// but redraws the request only after its CSS theme has loaded, so a script that sleeps and then reads can be handed an earlier
// page's request and be graded on this one (found 2026-12-15: asked "Book club", graded on "Dentist"). So: blank it, ask for the
// page, wait until the request that appears is this page's own, and refuse if it never is.
export async function freshRequest(ev, sleep, seed, overrides = { trap: 'none' }) {
  await ev(`(() => { const b = document.getElementById('panelHost').shadowRoot.getElementById('brief'); if (b) b.textContent = ''; window.__harness.newScenario(${Number(seed)}, ${JSON.stringify(overrides)}); })()`);
  for (let i = 0; i < 300; i++) {
    const now = await ev(`({ said: document.getElementById('panelHost').shadowRoot.getElementById('brief')?.textContent || '', task: window.__harness.scenario.task })`);
    const t = now.task;
    if (now.said && now.said.includes(`“${t.title}”`) && (!t.guest || now.said.includes(t.guest)) && (!t.location || now.said.includes(t.location))) return now.said;
    await sleep(100);
  }
  throw new Error(`stale_request: the page never showed its own request for seed ${seed}`);
}
