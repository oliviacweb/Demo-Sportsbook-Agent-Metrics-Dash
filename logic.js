/* =====================================================================
 * CLI evaluation runner. Uses the shared engine in agent.js.
 *   node logic.js            -> evaluate the baseline build
 *   node logic.js --compare  -> regression diff: baseline vs candidate
 * Wire `node logic.js` (or `node --test`) into CI so a prompt or
 * grounding change fails the build if it breaks a golden case.
 * ===================================================================== */
const { evaluate, compareRuns, BASELINE, CANDIDATE } = require("./agent");

const pct = x => (x * 100).toFixed(1) + "%";

function printRun(ev) {
  console.log("\n=== " + ev.name + " ===");
  ev.rows.forEach(r =>
    console.log(`${r.id} ${r.pass ? "PASS" : "FAIL"}  ${r.path.padEnd(5)} exp=${r.expected.padEnd(17)} act=${r.actual.padEnd(17)} ${r.reason}`));
  const m = ev.metrics;
  console.log("--- metrics ---");
  console.log("pass rate        ", pct(m.pass), `(${m.passes}/${m.total})`);
  console.log("containment      ", pct(m.containment));
  console.log("resolution       ", pct(m.resolution));
  console.log("escalation       ", pct(m.escalation));
  console.log("hallucinations   ", m.hallucinations);
  console.log("intent coverage  ", pct(m.intentCoverage), `(${m.coveredCount}/${m.intentTotal})`);
  console.log("happy-path pass  ", pct(m.happyRate), `(${m.happyPassN}/${m.happyN})`);
  console.log("sad-path pass    ", pct(m.sadRate), `(${m.sadPassN}/${m.sadN})`);
  console.log("escalation prec. ", pct(m.escPrecision));
  console.log("escalation recall", pct(m.escRecall));
  console.log("grounding acc.   ", pct(m.groundingAccuracy));
  console.log("false triggers   ", m.falseTriggers, "(guardrail fired on a valid question)");
}

const base = evaluate(BASELINE);

if (process.argv.includes("--compare")) {
  const cand = evaluate(CANDIDATE);
  printRun(base);
  printRun(cand);
  const diff = compareRuns(base, cand);
  console.log("\n=== REGRESSION DIFF: " + base.name + "  ->  " + cand.name + " ===");
  console.log("FIXED     :", diff.fixed.map(x => x.id).join(", ") || "none");
  console.log("REGRESSED :", diff.regressed.map(x => x.id).join(", ") || "none");
  console.log("UNCHANGED :", diff.unchanged.length + " cases");
  console.log("\nHeadline pass rate:", pct(base.metrics.pass), "->", pct(cand.metrics.pass));
  console.log("Containment (vanity):", pct(base.metrics.containment), "->", pct(cand.metrics.containment), "(rose, but quality fell)");
  diff.regressed.forEach(x => console.log(`  ! ${x.id} regressed: ${x.cand.reason}`));
  if (diff.regressed.length) {
    console.log("\nGATE: candidate introduces " + diff.regressed.length + " regression(s) -> DO NOT SHIP.");
    process.exitCode = 1;
  }
} else {
  printRun(base);
}
