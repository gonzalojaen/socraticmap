import { expect, test, type Page } from "@playwright/test";

function baseSession(): any {
  const now = new Date().toISOString();
  const concepts = [
    { id: "goal", label: "Identifying unknowns", mastery: 0, initialMastery: 0, status: "unknown", evidence: [], confidence: 0.08, evidenceCount: 0 },
    { id: "method", label: "Method selection", mastery: 0, initialMastery: 0, status: "unknown", parentId: "goal", evidence: [], confidence: 0.08, evidenceCount: 0 },
    { id: "substitution", label: "Back-substitution", mastery: 0, initialMastery: 0, status: "unknown", parentId: "method", evidence: [], confidence: 0.08, evidenceCount: 0 },
  ];
  const plan = {
    canonicalTask: "Solve x + y = 1 and x - y = 3. Find x and y.",
    sourceFacts: ["x + y = 1", "x - y = 3", "Find x and y."],
    uncertainties: [],
    strategies: [{
      id: "route",
      label: "Learner-selected route",
      whenUseful: "Generated from the screenshot task.",
      steps: [
        { id: "goal", label: "Identify the goal", objective: "State that x and y are needed.", conceptIds: ["goal"], successCriteria: ["Names both unknowns."], status: "active", evidence: [], order: 0 },
        { id: "method", label: "Choose a route", objective: "Choose a valid method.", conceptIds: ["method"], successCriteria: ["Chooses a valid route."], status: "not_started", evidence: [], order: 1 },
        { id: "substitute", label: "Use a verified fact", objective: "Use the verified fact in an original equation.", conceptIds: ["substitution"], successCriteria: ["Uses original source facts."], status: "not_started", evidence: [], order: 2 },
      ],
    }],
    activeStrategyId: "route",
    activeStepId: "goal",
    completedStepIds: [],
    blockedStepIds: [],
    verifiedFacts: [],
    completionCriteria: ["The learner finds and verifies x and y."],
    lastVerifiedResult: "",
    revision: 0,
  };

  return {
    id: "browser-session",
    subject: "Mathematics",
    topic: "simultaneous linear equations",
    level: "High school",
    objective: "Find x and y using a valid method.",
    language: "en",
    problem: plan.canonicalTask,
    learningMode: "solve-with-me",
    mode: "live",
    messages: [{
      id: "opening",
      role: "tutor",
      content: "We're looking at simultaneous linear equations. The goal is to find x and y. Before we work through it step by step, how would you approach the system?",
      createdAt: now,
      why: "The first turn establishes the learner's approach.",
      targetConceptId: "goal",
      interventionLevel: 0,
    }],
    concepts,
    misconceptions: [],
    currentObjective: "Understand how the learner would approach simultaneous linear equations before guiding the first concrete step.",
    hintLevel: 0,
    turnCount: 0,
    startedAt: now,
    updatedAt: now,
    completed: false,
    phase: "orientation",
    pedagogicalSummary: "No diagnostic evidence yet.",
    profile: { displayName: "", language: "en", academicStage: "High school", curriculum: "", goals: "", detailPreference: "balanced", pacePreference: "balanced", accessibility: "", interests: "", ageRange: "" },
    attachments: [],
    plan,
    referenceModel: {
      canonicalTask: plan.canonicalTask,
      taskType: "quantitative-problem",
      subject: "Mathematics",
      topic: "simultaneous linear equations",
      sourceFacts: plan.sourceFacts,
      uncertainties: [],
      completionCriteria: plan.completionCriteria,
      validStrategyIds: ["route"],
      keyIntermediateFacts: [],
      requiredConceptIds: concepts.map((concept) => concept.id),
      commonMisconceptions: [],
      evaluationRubric: ["Use source equations.", "Find both values.", "Verify the pair."],
    },
    evidenceLedger: [],
  };
}

function withTutor(session: any, content: string, result: any) {
  return {
    ...session,
    messages: [
      ...session.messages,
      { id: `student-${session.turnCount}`, role: "student", content: result.learner ?? "Learner response", createdAt: new Date().toISOString() },
      { id: `tutor-${session.turnCount}`, role: "tutor", content, createdAt: new Date().toISOString(), why: result.whyThisQuestion, targetConceptId: result.targetConceptId, interventionLevel: result.interventionLevel },
    ],
    updatedAt: new Date().toISOString(),
  };
}

async function mockApi(page: Page) {
  let session = baseSession();
  let turn = 0;
  let uploadRouteCalled = false;
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.route("**/api/health", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ ok: true, aiEnabled: true, provider: "Gemini", model: "gemini-3.7-flash", visionModel: "gemini-3.7-flash", modelAvailable: true, visionAvailable: true }),
  }));

  await page.route("**/api/files/upload", async (route) => {
    uploadRouteCalled = true;
    await route.abort();
  });

  await page.route("**/api/session/start", async (route) => {
    const payload = await route.request().postDataJSON();
    session = {
      ...session,
      attachments: payload.attachments ?? [],
      messages: payload.attachments?.length ? [{
        id: "student-opening",
        role: "student",
        content: payload.text || "I want to work through the attached material.",
        createdAt: new Date().toISOString(),
        attachments: payload.attachments.map((attachment: any) => ({ ...attachment, extractedText: undefined })),
      }, ...session.messages] : session.messages,
    };
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ session, signature: "browser-signature" }) });
  });

  await page.route("**/api/tutor/turn", async (route) => {
    const body = route.request().postData() || "";
    const latest = body.includes("I would use elimination")
      ? "I would use elimination."
      : body.includes("I found x = 2")
        ? "I found x = 2 but I accidentally used 2x + y = 1."
        : body.includes("Use x + y = 1")
          ? "Use x + y = 1, so y = -1; checking both original equations works."
          : "";
    turn += 1;
    if (turn === 1) {
      session = withTutor({
        ...session,
        phase: "working",
        turnCount: 1,
        concepts: session.concepts.map((concept: any) => concept.id === "goal" ? { ...concept, mastery: 12, status: "fragile", evidenceCount: 1, evidence: ["Named x and y as unknowns."], lastEvidence: "Named x and y as unknowns." } : concept),
        plan: { ...session.plan, activeStepId: "method", completedStepIds: ["goal"], revision: 1 },
        evidenceLedger: [{ id: "e1", conceptId: "goal", conceptLabel: "Identifying unknowns", evidenceType: "correct", confidence: 0.82, rationale: "Named x and y as unknowns.", relatedStepId: "goal", helpReliance: "none", createdAt: new Date().toISOString() }],
      }, "Good, you identified both unknowns. Which method would you use to move forward?", { learner: latest, whyThisQuestion: "The learner completed the goal step.", targetConceptId: "method", interventionLevel: 1 });
    } else if (turn === 2) {
      session = withTutor({
        ...session,
        turnCount: 2,
        plan: { ...session.plan, activeStepId: "substitute", completedStepIds: ["goal", "method"], blockedStepIds: ["substitute"], verifiedFacts: [{ id: "fact-x", statement: "x = 2", kind: "intermediate", confidence: 0.9, source: "model-verified", relatedStepIds: ["method"], relatedConceptIds: ["method"], createdAt: new Date().toISOString() }], lastVerifiedResult: "x = 2", revision: 2 },
      }, "Check that against the screenshot: which original equation should x = 2 go into?", { learner: latest, whyThisQuestion: "The learner used a source-conflicting equation.", targetConceptId: "substitution", interventionLevel: 2 });
    } else {
      session = withTutor({
        ...session,
        turnCount: 3,
        completed: true,
        phase: "task_complete",
        taskCompletedAt: new Date().toISOString(),
        currentObjective: "Original task complete",
        concepts: session.concepts.map((concept: any) => concept.id === "substitution" ? { ...concept, mastery: 24, status: "fragile", evidenceCount: 1, evidence: ["Used an original equation and verified the pair."], lastEvidence: "Used an original equation and verified the pair." } : concept),
        plan: { ...session.plan, activeStepId: "substitute", completedStepIds: ["goal", "method", "substitute"], blockedStepIds: [], verifiedFacts: [...session.plan.verifiedFacts, { id: "fact-final", statement: "(x, y) = (2, -1)", kind: "final", confidence: 0.92, source: "model-verified", relatedStepIds: ["substitute"], relatedConceptIds: ["substitution"], createdAt: new Date().toISOString() }], lastVerifiedResult: "x = 2; (x, y) = (2, -1)", revision: 3 },
        evidenceLedger: [...session.evidenceLedger, { id: "e2", conceptId: "substitution", conceptLabel: "Back-substitution", evidenceType: "correct", confidence: 0.86, rationale: "Used an original equation and verified the pair.", relatedStepId: "substitute", relatedFactId: "fact-final", helpReliance: "none", createdAt: new Date().toISOString() }],
      }, "That verifies the pair in the original equations. The original task is complete.", { learner: latest, whyThisQuestion: "The original task is complete.", targetConceptId: "substitution", interventionLevel: 1 });
    }

    const lastMessage = session.messages[session.messages.length - 1];
    const result = {
      tutorMessage: lastMessage.content,
      whyThisQuestion: lastMessage.why,
      targetConceptId: lastMessage.targetConceptId,
      interventionLevel: lastMessage.interventionLevel,
      telemetry: { provider: "Gemini", model: "gemini-3.7-flash", totalMs: 12, retries: 0 },
    };
    const streamEvents = [
      { type: "assistant_start", id: lastMessage.id, provider: "Gemini", model: "gemini-3.7-flash" },
      { type: "assistant_delta", id: lastMessage.id, delta: lastMessage.content.slice(0, Math.ceil(lastMessage.content.length / 2)) },
      { type: "assistant_delta", id: lastMessage.id, delta: lastMessage.content.slice(Math.ceil(lastMessage.content.length / 2)) },
      { type: "state_update", session, signature: "browser-signature", result },
      { type: "telemetry", telemetry: result.telemetry },
      { type: "done", session, signature: "browser-signature", result },
    ];
    route.fulfill({
      contentType: "application/x-ndjson",
      body: `${streamEvents.map((event) => JSON.stringify(event)).join("\n")}\n`,
    });
  });

  return { consoleErrors, uploadRouteCalled: () => uploadRouteCalled };
}

test("multimodal UI updates route, map, verified facts, source conflict, and completion", async ({ page }) => {
  const { consoleErrors, uploadRouteCalled } = await mockApi(page);
  await page.goto("/");

  await page.getByRole("button", { name: /try socraticmap/i }).click();
  const textarea = page.locator("textarea").first();

  await textarea.evaluate((node) => {
    const file = new File(["fake image"], "pasted-screenshot.png", { type: "image/png" });
    const data = new DataTransfer();
    data.items.add(file);
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByText(/pasted-screenshot-\d+-1\.png/)).toBeVisible();

  await textarea.fill("The screenshot asks me to find x and y.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("button", { name: "simultaneous linear equations", exact: true })).toBeVisible();
  await expect(page.getByText("Reasoning route")).toBeVisible();

  await page.locator("textarea").last().fill("I would use elimination.");
  await page.locator(".send-circle").last().click();
  await expect(page.getByText(/which method/i)).toBeVisible();

  await page.locator("textarea").last().fill("I found x = 2 but I accidentally used 2x + y = 1.");
  await page.locator(".send-circle").last().click();
  await expect(page.getByText("Verified facts")).toBeVisible();
  const verifiedFactsCard = page.locator(".recent-evidence-card").filter({ hasText: "Verified facts" });
  await expect(verifiedFactsCard.getByText("x = 2", { exact: true })).toBeVisible();
  await expect(page.getByText(/which original equation/i)).toBeVisible();

  await page.locator("textarea").last().fill("Use x + y = 1, so y = -1; checking both original equations works.");
  await page.locator(".send-circle").last().click();
  await expect(page.locator(".completed-banner").getByText("Original task complete")).toBeVisible();
  await expect(page.locator(".completed-banner").getByText("Optional deeper review")).toBeVisible();
  await expect(page.getByText(/Required completion criteria met/)).toBeVisible();
  await expect(page.getByText("suggested route steps evidenced")).toBeVisible();
  await expect(page.getByText(/Task result reached/)).toHaveCount(0);
  await expect(page.locator(".map-evidence-summary strong")).toHaveText("2");
  expect(uploadRouteCalled()).toBe(false);
  expect(consoleErrors.filter((text) => !/favicon/i.test(text))).toEqual([]);
});
