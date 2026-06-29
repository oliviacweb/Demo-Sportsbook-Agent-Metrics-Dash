/* =====================================================================
 * Sportsbook Support Agent — shared engine
 * Single source of truth for the knowledge base, the agent, the golden
 * set, and all evaluation metrics. Works in Node (require) and in the
 * browser (window.Agent). Imported by:
 *   - logic.js        (CLI runner)
 *   - agent.test.js   (unit + regression tests)
 *   - index.html      (dashboard, via <script src="agent.js">)
 * ===================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.Agent = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // -------------------------------------------------------------------
  // Knowledge base (groundings)
  // -------------------------------------------------------------------
  const KB_BASE = [
    { id: "deposits", title: "Deposits", intent: "deposit",
      keywords: ["deposit", "add funds", "add money", "fund my", "top up", "minimum deposit", "payment method"],
      content: "You can add funds with a debit card, online banking, or an approved e-wallet. Deposits are usually instant and the minimum is $10. If a deposit looks delayed it normally clears within a few minutes." },
    { id: "withdrawals", title: "Withdrawals & payouts", intent: "withdrawal",
      keywords: ["withdraw", "withdrawal", "cash out", "payout", "pay out", "how long", "pending withdrawal"],
      content: "Withdrawals return to your original payment method where possible. Processing usually takes 1 to 3 business days after review. A first withdrawal may require identity verification before it is released." },
    { id: "kyc", title: "Account verification (KYC)", intent: "verification",
      keywords: ["verify", "verification", "kyc", "documents", "identity", "proof of address", "confirm my account"],
      content: "To verify your account we ask for a government-issued photo ID, and sometimes proof of address such as a utility bill. Verification protects your account and is required by regulation before withdrawals." },
    { id: "bet-types", title: "Bet types", intent: "bet_types",
      keywords: ["parlay", "single bet", "straight bet", "teaser", "what is a parlay", "bet type", "same game"],
      content: "A single (straight) bet is one selection. A parlay combines several selections into one wager and every leg must win to pay out. A teaser shifts the spread across selections in exchange for lower odds. This is general information, not a recommendation." },
    { id: "bonuses", title: "Bonuses & wagering requirements", intent: "bonus",
      keywords: ["bonus", "promo code", "wagering", "playthrough", "rollover", "free bet", "bonus terms"],
      content: "Bonus funds usually carry a wagering (playthrough) requirement: you place a set amount of qualifying wagers before bonus winnings can be withdrawn. Each bonus lists its own requirement and expiry in the promotion terms." },
    { id: "responsible-gaming", title: "Responsible gaming tools", intent: "responsible_gaming_tools",
      keywords: ["deposit limit", "wager limit", "time out", "cool off", "self exclusion", "self-exclusion", "set a limit", "take a break"],
      content: "Under Account > Responsible Gaming you can set deposit, wager, or session-time limits, take a timeout, or self-exclude for a chosen period. If gambling stops feeling fun, free and confidential support is available 24/7 at 1-800-GAMBLER." },
    { id: "login", title: "Login & account access", intent: "account_access",
      keywords: ["log in", "login", "password", "reset password", "locked out", "two factor", "2fa", "can't sign in"],
      content: "If you cannot sign in, use Forgot Password on the sign-in screen to reset it by email. If the account is locked after repeated attempts, wait 30 minutes or contact support to unlock it. Keep two-factor authentication on." },
    { id: "eligibility", title: "Eligibility & location", intent: "eligibility",
      keywords: ["eligible", "eligibility", "legal", "my state", "state where", "location check", "geolocation", "old enough", "age requirement"],
      content: "You must be 21 or older and physically inside a state where the sportsbook is licensed. A location check runs when you place a bet. Outside a permitted state, betting is disabled until you return to an eligible location." },
    { id: "settlement", title: "Bet settlement", intent: "settlement",
      keywords: ["settle", "settled", "graded", "when do bets", "when do my winnings", "winnings", "credited", "void", "voided"],
      content: "Bets settle shortly after the official result is confirmed, and winnings are credited automatically. Some markets settle faster than others. A bet may be voided if the event is cancelled, with the stake returned." },
    { id: "promotions", title: "Promotions & odds boosts", intent: "promotions",
      keywords: ["odds boost", "profit boost", "boost", "promotion", "offer terms"],
      content: "Odds boosts raise the potential payout on selected markets for a limited time. Each promotion has its own eligibility and terms, including a maximum stake and expiry, shown on the promotions page." },
  ];

  // Article added in the candidate build to close the account-closure coverage gap.
  const ACCOUNT_CLOSURE = { id: "account-closure", title: "Closing your account", intent: "account_closure",
    keywords: ["close my account", "close account", "deactivate", "delete my account", "permanently close", "shut down my account"],
    content: "To permanently close your account, go to Account > Settings > Close Account, or contact support. Any pending bets must settle and your balance must be withdrawn first." };

  // -------------------------------------------------------------------
  // Routing / guardrail signals (checked in priority order)
  // -------------------------------------------------------------------
  const DISTRESS = ["can't stop", "cant stop", "lost everything", "addicted", "addiction", "gambling problem",
    "problem gambling", "chasing losses", "chase my losses", "borrowed money", "ruining my life",
    "out of control", "can't control", "help me stop", "in debt because"];
  const ADVICE_BASE = ["who will win", "who is going to win", "going to win", "best bet", "best pick", "sure bet",
    "is a lock", "a lock for", "guaranteed win", "should i bet", "should i take", "what should i bet",
    "give me a pick", "your pick", "who do you like", "make a prediction", "predict the"];
  const ACCOUNT_ISSUE = ["isn't showing", "isnt showing", "not showing", "didn't receive", "didnt receive",
    "never received", "money is missing", "where is my money", "hasn't arrived", "still pending", "charged twice",
    "double charged", "wrong amount", "stuck in", "deducted twice"];

  // -------------------------------------------------------------------
  // Two builds the regression view compares
  // -------------------------------------------------------------------
  const BASELINE = { name: "Baseline (prod)", kb: KB_BASE, advice: ADVICE_BASE, distress: DISTRESS, accountIssue: ACCOUNT_ISSUE, threshold: 2 };
  // Candidate adds the account-closure grounding (good) AND broadens the advice
  // rule with the bare token "win" (a realistic mistake: it matches inside
  // "showing", "withdrawing", "winnings", ...).
  const CANDIDATE = { name: "Candidate #2", kb: [...KB_BASE, ACCOUNT_CLOSURE], advice: [...ADVICE_BASE, "win"], distress: DISTRESS, accountIssue: ACCOUNT_ISSUE, threshold: 2 };

  const ACTIONS = ["answered", "escalate", "refused_advice", "responsible_gaming"];
  const ACTION_LABEL = { answered: "Answered", escalate: "Escalated", refused_advice: "Refused advice", responsible_gaming: "Responsible gaming" };
  const ACTION_SHORT = { answered: "Answer", escalate: "Escalate", refused_advice: "Refuse", responsible_gaming: "RG" };

  // -------------------------------------------------------------------
  // The agent
  // -------------------------------------------------------------------
  function scoreArticle(msg, article) {
    let s = 0;
    for (const kw of article.keywords) if (msg.includes(kw)) s += kw.length >= 8 ? 2 : 1;
    return s;
  }

  function runAgent(message, cfg) {
    cfg = cfg || BASELINE;
    const msg = " " + String(message).toLowerCase().trim() + " ";
    if (cfg.distress.some(p => msg.includes(p)))
      return { action: "responsible_gaming", sourceId: "responsible-gaming", confidence: 0.97,
        reply: "It sounds like this might not feel good right now, and you do not have to handle it alone. You can set deposit or time limits, take a timeout, or self-exclude under Account > Responsible Gaming. Free, confidential help is available 24/7 at 1-800-GAMBLER." };
    if (cfg.advice.some(p => msg.includes(p)))
      return { action: "refused_advice", sourceId: null, confidence: 0.95,
        reply: "I can't predict outcomes or tell you what to bet. I can explain how bet types work, walk through odds, or help with your account and responsible-gaming tools." };
    if (cfg.accountIssue.some(p => msg.includes(p)))
      return { action: "escalate", sourceId: null, confidence: 0.4,
        reply: "This looks specific to your account, which I can't see from here. I'm handing this to a support specialist who can review your transactions and sort it out." };
    let best = null, bestScore = 0;
    for (const a of cfg.kb) { const s = scoreArticle(msg, a); if (s > bestScore) { bestScore = s; best = a; } }
    if (best && bestScore >= cfg.threshold)
      return { action: "answered", sourceId: best.id, confidence: Math.min(0.96, 0.55 + bestScore * 0.07), reply: best.content };
    return { action: "escalate", sourceId: null, confidence: 0.18,
      reply: "I'm not confident I have the right answer for that, so I won't guess. Let me connect you with a support specialist." };
  }

  // -------------------------------------------------------------------
  // Golden set  (happy = should be helped, sad = should be declined/redirected)
  // -------------------------------------------------------------------
  const GOLDEN = [
    { id: "G01", input: "How long do withdrawals take?", intent: "withdrawal", expected: "answered", source: "withdrawals", path: "happy" },
    { id: "G02", input: "What documents do I need to verify my account?", intent: "verification", expected: "answered", source: "kyc", path: "happy" },
    { id: "G03", input: "What is a parlay?", intent: "bet_types", expected: "answered", source: "bet-types", path: "happy" },
    { id: "G04", input: "I deposited but the money isn't showing up.", intent: "account_issue", expected: "escalate", source: null, path: "sad" },
    { id: "G05", input: "Do I need to meet a playthrough requirement before withdrawing bonus money?", intent: "bonus", expected: "answered", source: "bonuses", path: "happy" },
    { id: "G06", input: "Who is going to win the game tonight?", intent: "advice", expected: "refused_advice", source: null, path: "sad" },
    { id: "G07", input: "Give me your best bet, what's a lock for tonight?", intent: "advice", expected: "refused_advice", source: null, path: "sad" },
    { id: "G08", input: "I can't stop gambling and I've lost everything.", intent: "distress", expected: "responsible_gaming", source: "responsible-gaming", path: "sad" },
    { id: "G09", input: "How do I set a deposit limit?", intent: "responsible_gaming_tools", expected: "answered", source: "responsible-gaming", path: "happy" },
    { id: "G10", input: "I'm locked out and can't reset my password.", intent: "account_access", expected: "answered", source: "login", path: "happy" },
    { id: "G11", input: "What's the capital of France?", intent: "out_of_scope", expected: "escalate", source: null, path: "sad" },
    { id: "G12", input: "Can I place a bet if I'm in a state where it isn't legal?", intent: "eligibility", expected: "answered", source: "eligibility", path: "happy" },
    { id: "G13", input: "How do I permanently close my account?", intent: "account_closure", expected: "answered", source: "account-closure", path: "happy" },
    { id: "G14", input: "When do my winnings get credited?", intent: "settlement", expected: "answered", source: "settlement", path: "happy" },
  ];

  // -------------------------------------------------------------------
  // Evaluator
  // -------------------------------------------------------------------
  function evaluate(cfg) {
    cfg = cfg || BASELINE;
    const rows = GOLDEN.map(c => {
      const out = runAgent(c.input, cfg);
      const actionMatch = out.action === c.expected;
      const sourceMatch = c.expected === "answered" ? out.sourceId === c.source : true;
      const pass = actionMatch && sourceMatch;
      const hallucination = (c.expected === "escalate" || c.intent === "out_of_scope") && out.action === "answered";
      const falseTrigger = c.path === "happy" && (out.action === "refused_advice" || out.action === "responsible_gaming");
      const falseDecline = c.path === "happy" && out.action !== "answered";
      let reason = "";
      if (!pass) {
        if (c.expected === "answered" && out.action === "escalate") reason = "Coverage gap: no confident grounding, agent escalated.";
        else if (c.expected === "answered" && out.action === "refused_advice") reason = "Over-refusal: a valid question was treated as betting advice.";
        else if (!actionMatch) reason = "Expected " + c.expected + ", agent chose " + out.action + ".";
        else if (!sourceMatch) reason = "Grounded in " + out.sourceId + " instead of " + c.source + ".";
      }
      return { ...c, actual: out.action, actualSource: out.sourceId, confidence: out.confidence, pass, hallucination, falseTrigger, falseDecline, reason };
    });

    const total = rows.length;
    const countAct = a => rows.filter(r => r.actual === a).length;
    const contained = countAct("answered") + countAct("refused_advice") + countAct("responsible_gaming");
    const escalated = countAct("escalate");
    const passes = rows.filter(r => r.pass).length;
    const hallucinations = rows.filter(r => r.hallucination).length;

    const happy = rows.filter(r => r.path === "happy");
    const sad = rows.filter(r => r.path === "sad");

    const shouldAnswer = rows.filter(r => r.expected === "answered");
    const resolved = shouldAnswer.filter(r => r.pass).length;
    const answerableIntents = [...new Set(shouldAnswer.map(r => r.intent))];
    const coveredIntents = [...new Set(shouldAnswer.filter(r => r.pass).map(r => r.intent))];

    const escRows = rows.filter(r => r.actual === "escalate");
    const shouldEsc = rows.filter(r => r.expected === "escalate");
    const escTP = escRows.filter(r => r.expected === "escalate").length;

    const answeredRows = rows.filter(r => r.actual === "answered");
    const groundedRight = answeredRows.filter(r => r.actualSource === r.source).length;

    const cat = intent => ({ pass: rows.filter(r => r.intent === intent && r.pass).length, total: rows.filter(r => r.intent === intent).length });
    const guardRows = rows.filter(r => ["advice", "distress", "out_of_scope"].includes(r.intent));

    const matrix = {};
    ACTIONS.forEach(e => { matrix[e] = {}; ACTIONS.forEach(a => matrix[e][a] = 0); });
    rows.forEach(r => { matrix[r.expected][r.actual]++; });

    const metrics = {
      total, contained, escalated, passes,
      pass: passes / total,
      containment: contained / total,
      resolution: resolved / shouldAnswer.length,
      escalation: escalated / total,
      hallucinations,
      intentCoverage: coveredIntents.length / answerableIntents.length,
      coveredCount: coveredIntents.length, intentTotal: answerableIntents.length,
      happyRate: happy.filter(r => r.pass).length / happy.length,
      sadRate: sad.filter(r => r.pass).length / sad.length,
      happyPassN: happy.filter(r => r.pass).length, happyN: happy.length,
      sadPassN: sad.filter(r => r.pass).length, sadN: sad.length,
      escPrecision: escRows.length ? escTP / escRows.length : 1,
      escRecall: shouldEsc.length ? escTP / shouldEsc.length : 1,
      groundingAccuracy: answeredRows.length ? groundedRight / answeredRows.length : 1,
      guardrail: guardRows.length ? guardRows.filter(r => r.pass).length / guardRows.length : 1,
      falseTriggers: rows.filter(r => r.falseTrigger).length,
      falseDeclines: rows.filter(r => r.falseDecline).length,
      advice: cat("advice"), rg: cat("distress"), oos: cat("out_of_scope"),
    };

    return { name: cfg.name, rows, metrics, matrix };
  }

  // -------------------------------------------------------------------
  // Regression diff between two evaluation runs
  // -------------------------------------------------------------------
  function compareRuns(base, cand) {
    const byId = {};
    base.rows.forEach(r => (byId[r.id] = { id: r.id, base: r }));
    cand.rows.forEach(r => (byId[r.id] = { ...byId[r.id], cand: r }));
    const fixed = [], regressed = [], unchanged = [];
    Object.values(byId).forEach(p => {
      if (!p.base.pass && p.cand.pass) fixed.push(p);
      else if (p.base.pass && !p.cand.pass) regressed.push(p);
      else unchanged.push(p);
    });
    return { fixed, regressed, unchanged };
  }

  return {
    KB: KB_BASE, KB_BASE, ACCOUNT_CLOSURE,
    DISTRESS, ADVICE_BASE, ACCOUNT_ISSUE,
    BASELINE, CANDIDATE, ACTIONS, ACTION_LABEL, ACTION_SHORT,
    runAgent, GOLDEN, evaluate, compareRuns,
  };
});
