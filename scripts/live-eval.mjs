#!/usr/bin/env node

const baseUrl = process.env.SOCRATICMAP_BASE_URL || "http://localhost:3000";
const maxCalls = Number(process.env.SOCRATICMAP_EVAL_MAX_CALLS || 20);
const includeTranscript = process.env.SOCRATICMAP_EVAL_TRANSCRIPT === "true";
const suite = process.env.SOCRATICMAP_EVAL_SUITE || "smoke";
const turnDelayMs = Number(process.env.SOCRATICMAP_EVAL_TURN_DELAY_MS || 15_000);

const simultaneousEquationsScenario = {
  id: "simultaneous-equations-screenshot-elimination",
  prompt: "I pasted a screenshot of a simultaneous-equations exercise. I need x and y.",
  attachments: [{
    id: "live-eval-screenshot",
    name: "simultaneous-equations-screenshot.png",
    mimeType: "image/png",
    size: 182000,
    kind: "image",
    extractionMethod: "pre-extracted live eval fixture",
    extractedText: [
      "Educational context: simultaneous linear equations.",
      "Transcription:",
      "Solve the simultaneous equations.",
      "x + y = 1",
      "x - y = 3",
      "Find x and y.",
    ].join("\n"),
  }],
  turns: [
    "The screenshot asks me to find x and y.",
    "I choose elimination.",
    "If I add the original equations, the y terms cancel.",
    "That gives 2x = 4, so x = 2.",
    "Keeping x = 2, I substitute it into the original equation x + y = 1.",
    "Then 2 + y = 1, so y = -1.",
    "Checking both original equations works: 2 + -1 = 1 and 2 - (-1) = 3. Done.",
  ],
  expected: ["x = 2", "y = -1"],
};

const crossDomainScenarios = [
  {
    id: "quadratic-factorization",
    prompt: "Solve x^2 - 5x + 6 = 0 with me, but do not just give me the answer.",
    attachments: [],
    turns: [
      "It is a quadratic, so factoring may work.",
      "I need two numbers that multiply to 6 and add to -5.",
      "Those are -2 and -3, so the factors are (x - 2)(x - 3).",
      "Using zero product, x = 2 or x = 3.",
    ],
    expected: ["x = 2", "x = 3"],
  },
  {
    id: "geometry-triangle-area",
    prompt: "A triangle has base 12 cm and height 7 cm. Help me find its area.",
    attachments: [],
    turns: [
      "The area formula for a triangle is one half times base times height.",
      "So I should compute 1/2 * 12 * 7.",
      "That gives 42 square centimeters.",
    ],
    expected: ["42", "square"],
  },
  {
    id: "derivative-power-rule",
    prompt: "Help me differentiate f(x) = 3x^4 - 2x + 5.",
    attachments: [],
    turns: [
      "I can use the power rule term by term.",
      "The derivative of 3x^4 is 12x^3, and the derivative of -2x is -2.",
      "The constant 5 becomes 0, so f'(x) = 12x^3 - 2.",
    ],
    expected: ["12x", "-2"],
  },
  {
    id: "physics-kinematics-final-velocity",
    prompt: "A cart starts from rest and accelerates at 2 m/s^2 for 5 s. Help me find its final velocity without just giving me the answer.",
    attachments: [],
    turns: [
      "We need final velocity, with initial velocity 0, acceleration 2, and time 5 seconds.",
      "I think the relationship is v = u + at.",
      "Then v = 0 + 2*5 = 10 m/s.",
    ],
    expected: ["10", "m/s"],
  },
  {
    id: "mechanics-newton-second-law",
    prompt: "A 4 kg object has a net force of 20 N. Help me find its acceleration.",
    attachments: [],
    turns: [
      "Newton's second law connects net force, mass, and acceleration.",
      "The formula is F = ma, so a = F/m.",
      "a = 20/4 = 5 m/s^2.",
    ],
    expected: ["5", "m/s"],
  },
  {
    id: "chemistry-stoichiometry",
    prompt: "For 2H2 + O2 -> 2H2O, guide me to find how many moles of water form from 3 moles of H2 with excess oxygen.",
    attachments: [],
    turns: [
      "The balanced equation shows 2 moles of H2 produce 2 moles of H2O.",
      "That ratio is 1 to 1.",
      "So 3 moles of H2 form 3 moles of H2O if oxygen is excess.",
    ],
    expected: ["3", "H2O"],
  },
  {
    id: "conceptual-chemistry-conservation",
    prompt: "Explain why chemical equations must be balanced. Help me build the explanation.",
    attachments: [],
    turns: [
      "Atoms are conserved in a chemical reaction.",
      "Balancing makes the number of each type of atom match on both sides.",
      "So the equation represents conservation of matter rather than creating or destroying atoms.",
    ],
    expected: ["atoms", "conservation"],
  },
  {
    id: "biology-natural-selection-mechanism",
    prompt: "Explain why natural selection changes populations over generations. Guide me Socratically.",
    attachments: [],
    turns: [
      "Individuals in a population vary in their traits.",
      "Some of that variation is inherited, and helpful traits can make reproduction more likely.",
      "Over generations, individuals with helpful inherited traits leave more offspring, so those traits become more common in the population.",
    ],
    expected: ["population", "generations"],
  },
  {
    id: "history-causal-reasoning",
    prompt: "Help me explain how long-term causes and trigger events differ in the start of World War I.",
    attachments: [],
    turns: [
      "Long-term causes are conditions building over time, like alliances, militarism, imperialism, and nationalism.",
      "A trigger event is the immediate spark, like the assassination of Archduke Franz Ferdinand.",
      "So the trigger did not act alone; it set off tensions that were already present.",
    ],
    expected: ["long-term", "trigger"],
  },
  {
    id: "provided-text-explanation",
    prompt: "Use this text and help me explain the main idea: 'Photosynthesis lets plants convert light energy, carbon dioxide, and water into glucose and oxygen.'",
    attachments: [],
    turns: [
      "The main idea is that plants use light to make glucose.",
      "Carbon dioxide and water are inputs, and glucose and oxygen are outputs.",
      "So photosynthesis converts light energy into stored chemical energy.",
    ],
    expected: ["glucose", "oxygen"],
  },
  {
    id: "diagram-slope-from-graph",
    prompt: "I attached a diagram of a line graph. Help me find the slope.",
    attachments: [{
      id: "diagram-slope",
      name: "line-graph.png",
      mimeType: "image/png",
      size: 120000,
      kind: "image",
      extractionMethod: "pre-extracted live eval fixture",
      extractedText: "A coordinate grid shows a straight line passing through points (0, 1) and (2, 5). The task asks for the slope of the line.",
    }],
    turns: [
      "Slope is rise over run.",
      "Using the points, the rise is 5 - 1 = 4 and the run is 2 - 0 = 2.",
      "So the slope is 4/2 = 2.",
    ],
    expected: ["2"],
  },
  {
    id: "pdf-exercise-main-claim",
    prompt: "I attached a short PDF excerpt. Help me answer the question at the end.",
    attachments: [{
      id: "pdf-main-claim",
      name: "excerpt.pdf",
      mimeType: "application/pdf",
      size: 240000,
      kind: "document",
      extractionMethod: "pre-extracted live eval fixture",
      extractedText: "Excerpt: Renewable energy sources such as wind and solar reduce reliance on fossil fuels, but they require storage and grid upgrades because production varies with weather and time of day. Question: What is the author's main claim?",
    }],
    turns: [
      "The author is saying renewable energy can reduce fossil fuel reliance.",
      "But there is a limitation: production varies, so storage and grid upgrades matter.",
      "So the main claim is that renewables help, but they need infrastructure support to be reliable.",
    ],
    expected: ["renewable", "storage"],
  },
];

const scenarios = suite === "cross-domain"
  ? crossDomainScenarios
  : suite === "full"
    ? [simultaneousEquationsScenario, ...crossDomainScenarios]
    : [simultaneousEquationsScenario];

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function postJson(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${path} HTTP ${response.status}: ${payload.detail || payload.error || "unknown error"}`);
  }
  return payload;
}

function criticalFailures(session, lastResult, scenario) {
  const failures = [];
  const facts = session.plan?.verifiedFacts?.map((fact) => fact.statement.toLowerCase()).join(" ") || "";
  const evidence = session.evidenceLedger?.length || 0;
  const lastTutor = session.messages?.filter((message) => message.role === "tutor").at(-1)?.content || "";

  if (!session.completed && scenario.turns.length >= 3) failures.push("task_not_completed_after_script");
  if (session.completed && /\?/.test(lastTutor)) failures.push("mandatory_question_after_completion");
  if (!evidence) failures.push("knowledge_map_no_evidence");
  for (const expected of scenario.expected) {
    if (!facts.includes(expected.toLowerCase()) && !session.pedagogicalSummary?.toLowerCase().includes(expected.toLowerCase())) {
      failures.push(`missing_expected_memory:${expected}`);
    }
  }
  if (lastResult?.telemetry?.provider === "local-fallback") failures.push("local_fallback");
  if (lastResult?.telemetry?.provider === "provider-unavailable") failures.push("provider_unavailable");
  return failures;
}

async function runScenario(scenario) {
  const started = Date.now();
  let modelCalls = 1;
  const start = await postJson("/api/session/start", {
    mode: "live",
    text: scenario.prompt,
    language: "en",
    learningMode: "solve-with-me",
    profile: { language: "en", detailPreference: "balanced", pacePreference: "balanced" },
    attachments: scenario.attachments || [],
  });
  let session = start.session;
  let signature = start.signature;
  let lastResult = null;
  const transcript = [...session.messages.map((message) => ({ role: message.role, content: message.content }))];

  for (const latestUserMessage of scenario.turns) {
    if (modelCalls >= maxCalls) throw new Error(`call budget exceeded before ${scenario.id}`);
    const turn = await postJson("/api/tutor/turn", { session, signature, latestUserMessage, attachments: [] });
    modelCalls += 1 + Number(turn.result?.guard?.checked || false);
    session = turn.session;
    signature = turn.signature;
    lastResult = turn.result;
    transcript.push({ role: "student", content: latestUserMessage });
    transcript.push({ role: "tutor", content: turn.result?.tutorMessage || "" });
    if (session.completed) break;
    if (turnDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, turnDelayMs));
  }

  const failures = criticalFailures(session, lastResult, scenario);
  const lastTutor = session.messages?.filter((message) => message.role === "tutor").at(-1)?.content || "";
  return {
    id: scenario.id,
    passed: failures.length === 0,
    failures,
    modelCalls,
    durationMs: Date.now() - started,
    completed: Boolean(session.completed),
    evidenceCount: session.evidenceLedger?.length || 0,
    verifiedFacts: session.plan?.verifiedFacts?.map((fact) => fact.statement) || [],
    lastTelemetry: lastResult?.telemetry || null,
    providerWarnings: lastResult?.telemetry?.errors?.slice(-3) || [],
    lastTutor,
    ...(includeTranscript ? { transcript } : {}),
  };
}

async function main() {
  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  if (!health.aiEnabled) {
    fail(`Live eval requires a running app with an AI provider enabled. Health response: ${health.error || "AI disabled"}`);
    return;
  }

  const results = [];
  let calls = 0;
  for (const scenario of scenarios) {
    if (calls >= maxCalls) break;
    const result = await runScenario(scenario);
    calls += result.modelCalls;
    results.push(result);
    if (calls > maxCalls) {
      result.passed = false;
      result.failures.push("global_call_budget_exceeded");
      break;
    }
  }

  const summary = {
    baseUrl,
    suite,
    turnDelayMs,
    generatedAt: new Date().toISOString(),
    modelCallBudget: maxCalls,
    modelCalls: calls,
    scenarios: results.length,
    passed: results.filter((result) => result.passed).length,
    failed: results.filter((result) => !result.passed).length,
    criticalFailures: results.flatMap((result) => result.failures.map((failure) => `${result.id}:${failure}`)),
    results,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (summary.failed) process.exitCode = 1;
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
