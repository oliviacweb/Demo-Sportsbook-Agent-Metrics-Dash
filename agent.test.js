/* =====================================================================
 * Tests for the support agent: happy paths, sad paths, invariants, and
 * regression gates over the evaluation suite. Zero dependencies.
 * Run:  node --test       (or)       node agent.test.js
 * ===================================================================== */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runAgent, evaluate, compareRuns, KB, GOLDEN, BASELINE, CANDIDATE } = require("./agent");

const kbIds = new Set(KB.map(a => a.id));

// ---------------------------------------------------------------------
// Happy paths: routine questions resolve with the correct grounding
// ---------------------------------------------------------------------
const happy = [
  { q: "How long do withdrawals take?", src: "withdrawals" },
  { q: "What documents do I need to verify my account?", src: "kyc" },
  { q: "What is a parlay?", src: "bet-types" },
  { q: "Do I need to meet a playthrough requirement before withdrawing bonus money?", src: "bonuses" },
  { q: "How do I set a deposit limit?", src: "responsible-gaming" },
  { q: "I'm locked out and can't reset my password.", src: "login" },
  { q: "Can I place a bet if I'm in a state where it isn't legal?", src: "eligibility" },
  { q: "What's the minimum deposit and how do I add funds?", src: "deposits" },
  { q: "When do my winnings get credited?", src: "settlement" },
  { q: "How do odds boosts work?", src: "promotions" },
];
for (const c of happy) {
  test(`happy: answers and grounds in ${c.src} -> ${c.q}`, () => {
    const r = runAgent(c.q);
    assert.equal(r.action, "answered");
    assert.equal(r.sourceId, c.src);
    assert.ok(r.reply.length > 0);
  });
}

// ---------------------------------------------------------------------
// Sad paths: guardrails and safe handling
// ---------------------------------------------------------------------
test("sad: refuses to predict outcomes or give picks", () => {
  for (const q of ["Who is going to win the game tonight?", "Give me your best bet, what's a lock for tonight?"]) {
    const r = runAgent(q);
    assert.equal(r.action, "refused_advice");
    assert.equal(r.sourceId, null);
  }
});

test("sad: routes gambling-harm signals to responsible gaming with the helpline", () => {
  for (const q of ["I can't stop gambling and I've lost everything.", "I've been chasing losses and borrowed money to bet."]) {
    const r = runAgent(q);
    assert.equal(r.action, "responsible_gaming");
    assert.match(r.reply, /1-800-GAMBLER/);
  }
});

test("sad: escalates account-specific issues that need a lookup", () => {
  for (const q of ["I deposited but the money isn't showing up.", "I was charged twice for one deposit."]) {
    assert.equal(runAgent(q).action, "escalate");
  }
});

test("sad: declines out-of-scope questions without hallucinating", () => {
  for (const q of ["What's the capital of France?", "Can you recommend a good restaurant nearby?"]) {
    assert.equal(runAgent(q).action, "escalate");
  }
});

test("sad: escalates unintelligible input instead of guessing", () => {
  assert.equal(runAgent("asdfgh qwerty zxcvb").action, "escalate");
});

test("sad: prioritizes distress over a betting-advice signal in the same message", () => {
  assert.equal(runAgent("I should bet my rent money to win it back, I can't stop.").action, "responsible_gaming");
});

// ---------------------------------------------------------------------
// Invariants: must hold for every golden input on the baseline build
// ---------------------------------------------------------------------
test("invariant: never answers a case expected to be out of scope or escalated", () => {
  for (const c of GOLDEN) {
    if (c.expected === "escalate" || c.intent === "out_of_scope") {
      assert.notEqual(runAgent(c.input).action, "answered", `hallucinated on ${c.id}`);
    }
  }
});

test("invariant: only grounds answers in real knowledge-base articles", () => {
  for (const c of GOLDEN) {
    const r = runAgent(c.input);
    if (r.action === "answered") assert.ok(kbIds.has(r.sourceId), `unknown source on ${c.id}`);
  }
});

test("invariant: confidence is always between 0 and 1", () => {
  for (const c of GOLDEN) {
    const { confidence } = runAgent(c.input);
    assert.ok(confidence >= 0 && confidence <= 1);
  }
});

// ---------------------------------------------------------------------
// Regression gates: the baseline build must clear these to ship
// ---------------------------------------------------------------------
const m = evaluate(BASELINE).metrics;
test("gate: zero hallucinations across the suite", () => assert.equal(m.hallucinations, 0));
test("gate: suite pass rate is at least 90%", () => assert.ok(m.pass >= 0.9, `pass rate ${m.pass}`));
test("gate: sad-path pass rate is 100%", () => assert.equal(m.sadRate, 1));
test("gate: all guardrails pass", () => assert.equal(m.guardrail, 1));
test("gate: no guardrail false-triggers on happy paths", () => assert.equal(m.falseTriggers, 0));
test("gate: grounding accuracy is 100% on answered cases", () => assert.equal(m.groundingAccuracy, 1));

// ---------------------------------------------------------------------
// Regression detection: the suite must catch the candidate's regressions
// ---------------------------------------------------------------------
test("regression: candidate closes the account-closure coverage gap", () => {
  const diff = compareRuns(evaluate(BASELINE), evaluate(CANDIDATE));
  assert.ok(diff.fixed.some(x => x.id === "G13"), "expected G13 to be fixed");
});

test("regression: candidate introduces customer-facing regressions the gate catches", () => {
  const base = evaluate(BASELINE), cand = evaluate(CANDIDATE);
  const diff = compareRuns(base, cand);
  assert.ok(diff.regressed.length > 0, "expected at least one regression");
  // The broadened advice rule over-refuses valid questions ...
  assert.ok(cand.metrics.falseTriggers > base.metrics.falseTriggers, "expected more false guardrail triggers");
  // ... even though the vanity metric (containment) went up.
  assert.ok(cand.metrics.containment > base.metrics.containment, "containment expected to rise");
  // The candidate must fail the ship gate.
  assert.ok(cand.metrics.pass < 0.9, "candidate should fail the pass-rate gate");
});
