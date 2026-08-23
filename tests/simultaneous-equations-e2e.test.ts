import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildRelevantSourceContext } from "@/lib/document-extract";
import { liveTurn } from "@/lib/groq";
import { createSession, defaultProfile } from "@/lib/initial-state";
import { signSession, verifySessionSignature } from "@/lib/session-security";
import type { AttachmentRef, ChatMessage, ConceptState, LearningPlan, SessionState } from "@/lib/types";

const openAiMock = vi.hoisted(() => ({
  create: vi.fn(),
  responses: [] as any[],
}));

vi.mock("openai", () => ({
  default: vi.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: openAiMock.create,
      },
    },
  })),
}));

function concept(id: string, label: string, parentId?: string): ConceptState {
  return {
    id,
    label,
    parentId,
    mastery: 0,
    initialMastery: 0,
    status: "unknown",
    evidence: [],
    confidence: 0.08,
    evidenceCount: 0,
  };
}

const concepts: ConceptState[] = [
  concept("goal-identification", "Identifying unknowns"),
  concept("method-selection", "Method selection", "goal-identification"),
  concept("elimination", "Elimination", "method-selection"),
  concept("cancellation", "Cancellation", "elimination"),
  concept("linear-solving", "Solving a linear equation", "elimination"),
  concept("substitution", "Back-substitution", "linear-solving"),
  concept("verification", "Verification", "substitution"),
];

const simultaneousPlan: LearningPlan = {
  canonicalTask: "Solve the simultaneous equations x + y = 1 and x - y = 3. Find x and y.",
  sourceFacts: [
    "The original first equation is x + y = 1.",
    "The original second equation is x - y = 3.",
    "The task asks for both x and y.",
  ],
  uncertainties: [],
  activeStrategyId: "elimination",
  activeStepId: "identify-unknowns",
  completedStepIds: [],
  blockedStepIds: [],
  verifiedFacts: [],
  completionCriteria: ["The learner finds x and y and verifies the pair in the original equations."],
  lastVerifiedResult: "",
  revision: 0,
  strategies: [
    {
      id: "elimination",
      label: "Elimination",
      whenUseful: "Use when adding or subtracting equations can remove one variable.",
      steps: [
        {
          id: "identify-unknowns",
          label: "Identify the goal",
          objective: "State that both x and y must be found from the original system.",
          conceptIds: ["goal-identification"],
          successCriteria: ["The learner names x and y as the unknowns."],
          status: "active",
          evidence: [],
          order: 0,
        },
        {
          id: "choose-elimination",
          label: "Choose elimination",
          objective: "Choose elimination as a valid route for the system.",
          conceptIds: ["method-selection", "elimination"],
          successCriteria: ["The learner selects elimination for a source-grounded reason."],
          status: "not_started",
          evidence: [],
          order: 1,
        },
        {
          id: "recognize-cancellation",
          label: "Recognize cancellation",
          objective: "Notice that the y terms cancel when the original equations are added.",
          conceptIds: ["cancellation"],
          successCriteria: ["The learner identifies the cancelling variable and operation."],
          status: "not_started",
          evidence: [],
          order: 2,
        },
        {
          id: "derive-x",
          label: "Derive x",
          objective: "Solve the one-variable equation created by elimination.",
          conceptIds: ["linear-solving"],
          successCriteria: ["The learner derives x = 2 from the combined equation."],
          status: "not_started",
          evidence: [],
          order: 3,
        },
        {
          id: "substitute-original",
          label: "Substitute into an original equation",
          objective: "Use the verified x value in one original equation, not a changed learner restatement.",
          conceptIds: ["substitution", "verification"],
          successCriteria: ["The learner substitutes x = 2 into x + y = 1 or x - y = 3."],
          status: "not_started",
          evidence: [],
          order: 4,
        },
        {
          id: "solve-y",
          label: "Solve y",
          objective: "Solve the resulting equation for y.",
          conceptIds: ["substitution", "linear-solving"],
          successCriteria: ["The learner derives y = -1."],
          status: "not_started",
          evidence: [],
          order: 5,
        },
        {
          id: "verify-pair",
          label: "Verify the pair",
          objective: "Check the pair against both original equations.",
          conceptIds: ["verification"],
          successCriteria: ["The learner verifies the ordered pair in the original system."],
          status: "not_started",
          evidence: [],
          order: 6,
        },
      ],
    },
  ],
};

const screenshotAttachment: AttachmentRef = {
  id: "screenshot-system-1",
  name: "simultaneous-equations-screenshot.png",
  mimeType: "image/png",
  size: 182_000,
  kind: "image",
  extractionMethod: "AI vision extraction",
  extractedText: [
    "Educational context: simultaneous linear equations.",
    "Transcription:",
    "Solve the simultaneous equations.",
    "x + y = 1",
    "x - y = 3",
    "Find x and y.",
  ].join("\n"),
};

function createSimultaneousSession() {
  return createSession({
    subject: "Mathematics",
    topic: "simultaneous linear equations",
    level: "High school",
    objective: "Find x and y using a valid method.",
    language: "en",
    problem: simultaneousPlan.canonicalTask,
    learningMode: "solve-with-me",
    mode: "live",
    profile: { ...defaultProfile, language: "en" },
    attachments: [screenshotAttachment],
    concepts,
    plan: simultaneousPlan,
    opening: "We're looking at simultaneous linear equations. The goal is to find x and y. Before we work through it step by step, how would you approach the system?",
    pedagogicalSummary: "Session initialized from a screenshot of a simultaneous-equations task. No mastery evidence has been observed yet.",
  });
}

function rawTurn(overrides: Partial<Record<string, unknown>>) {
  return {
    responseStatus: "correct",
    feedback: "Good.",
    currentStrategyId: "elimination",
    currentStepId: "identify-unknowns",
    recommendedStrategyId: "elimination",
    recommendedStepId: "choose-elimination",
    stepStatus: "completed",
    stepEvidence: "The learner made valid progress on the current route step.",
    verifiedResult: "",
    verifiedFacts: [],
    sourceConflict: false,
    sourceConflictNote: "",
    assessments: [],
    misconception: null,
    helpReliance: "none",
    reasoningQuality: 0.9,
    solved: false,
    transferDemonstrated: false,
    pedagogicalSummary: "The learner is progressing through the elimination route.",
    recommendedTargetConceptId: null,
    recommendedObjective: "Continue the elimination route.",
    interventionLevel: 1,
    nextQuestion: "What is the next step?",
    whyThisQuestion: "The learner is following the active route.",
    ...overrides,
  };
}

async function sendTurn(session: SessionState, learner: string, raw: ReturnType<typeof rawTurn>) {
  openAiMock.responses.push(raw);
  const studentMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: "student",
    content: learner,
    createdAt: new Date().toISOString(),
  };
  const workingSession: SessionState = {
    ...session,
    messages: [...session.messages, studentMessage],
  };

  const result = await liveTurn(workingSession, learner);
  const tutorMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: "tutor",
    content: result.tutorMessage,
    createdAt: new Date().toISOString(),
    why: result.whyThisQuestion,
    targetConceptId: result.targetConceptId,
    interventionLevel: result.interventionLevel,
  };
  const updated: SessionState = {
    ...workingSession,
    mode: result.mode,
    messages: [...workingSession.messages, tutorMessage].slice(-80),
    concepts: result.concepts,
    currentObjective: result.currentObjective,
    hintLevel: result.interventionLevel,
    turnCount: workingSession.turnCount + 1,
    completed: result.shouldFinish,
    phase: result.shouldFinish
      ? "task_complete"
      : workingSession.phase === "orientation"
        ? "working"
        : workingSession.phase,
    taskCompletedAt: result.shouldFinish ? new Date().toISOString() : workingSession.taskCompletedAt,
    pedagogicalSummary: result.pedagogicalSummary,
    plan: result.plan,
    referenceModel: {
      ...workingSession.referenceModel,
      keyIntermediateFacts: result.plan.verifiedFacts.map((fact) => fact.statement).slice(-10),
    },
    evidenceLedger: [...workingSession.evidenceLedger, ...result.evidenceLedgerEntries].slice(-200),
    updatedAt: new Date().toISOString(),
  };

  const signature = signSession(updated);
  expect(verifySessionSignature(updated, signature)).toBe(true);
  return { session: updated, result };
}

function activeStepId(session: SessionState) {
  return session.plan.activeStepId;
}

function conceptEvidence(session: SessionState, id: string) {
  return session.concepts.find((concept) => concept.id === id)?.evidenceCount ?? 0;
}

describe("simultaneous-equations screenshot conversation", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "gsk_test_key";
    openAiMock.responses.length = 0;
    openAiMock.create.mockReset();
    openAiMock.create.mockImplementation(async () => {
      const next = openAiMock.responses.shift();
      if (!next) throw new Error("Unexpected GroqCloud mock call");
      return { choices: [{ message: { content: JSON.stringify(next) } }] };
    });
  });

  it("keeps the learner on the elimination route, preserves x = 2, rejects typos, and completes", async () => {
    let session = createSimultaneousSession();

    const sourceContext = buildRelevantSourceContext(session.attachments, "find x and y from the screenshot");
    expect(sourceContext).toContain("simultaneous-equations-screenshot.png");
    expect(sourceContext).toContain("x + y = 1");
    expect(sourceContext).toContain("x - y = 3");

    ({ session } = await sendTurn(session, "The screenshot asks me to find x and y.", rawTurn({
      currentStepId: "identify-unknowns",
      recommendedStepId: "choose-elimination",
      stepEvidence: "The learner identified that both x and y must be found.",
      nextQuestion: "Good, you named both unknowns. Which method could remove one variable cleanly?",
      recommendedObjective: "Choose a valid solving method.",
    })));
    expect(activeStepId(session)).toBe("choose-elimination");
    expect(conceptEvidence(session, "goal-identification")).toBeGreaterThan(0);

    ({ session } = await sendTurn(session, "I would use elimination.", rawTurn({
      currentStepId: "choose-elimination",
      recommendedStepId: "recognize-cancellation",
      stepEvidence: "The learner chose elimination as the route.",
      nextQuestion: "When you add the two original equations, which variable cancels?",
      recommendedObjective: "Identify the cancellation.",
    })));
    expect(activeStepId(session)).toBe("recognize-cancellation");
    expect(session.plan.completedStepIds).toContain("choose-elimination");

    ({ session } = await sendTurn(session, "The y terms cancel because +y and -y add to 0.", rawTurn({
      currentStepId: "recognize-cancellation",
      recommendedStepId: "derive-x",
      stepEvidence: "The learner recognized that +y and -y cancel.",
      verifiedResult: "The y terms cancel when the original equations are added.",
      nextQuestion: "After adding the two equations, what one-variable equation in x do you get?",
      recommendedObjective: "Derive the equation for x.",
    })));
    expect(activeStepId(session)).toBe("derive-x");
    expect(conceptEvidence(session, "cancellation")).toBeGreaterThan(0);

    ({ session } = await sendTurn(session, "Adding gives 2x = 4, so x = 2.", rawTurn({
      currentStepId: "derive-x",
      recommendedStepId: "substitute-original",
      stepEvidence: "The learner derived 2x = 4 and x = 2.",
      verifiedResult: "x = 2",
      nextQuestion: "You have verified x = 2. Which original equation will you substitute it into to find y?",
      recommendedObjective: "Substitute the verified x value into an original equation.",
    })));
    expect(activeStepId(session)).toBe("substitute-original");
    expect(session.plan.lastVerifiedResult).toContain("x = 2");
    expect(session.plan.verifiedFacts.some((fact) => fact.statement === "x = 2")).toBe(true);
    expect(session.plan.completedStepIds).toContain("derive-x");

    const sourceFactsBeforeTypo = [...session.plan.sourceFacts];
    const evidenceBeforeTypo = session.evidenceLedger.length;
    ({ session } = await sendTurn(session, "I will substitute into 2x + y = 1.", rawTurn({
      currentStepId: "substitute-original",
      recommendedStepId: "solve-y",
      stepStatus: "blocked",
      responseStatus: "incorrect",
      stepEvidence: "The learner tried to use 2x + y = 1, which is not one of the original equations.",
      verifiedResult: "",
      sourceConflict: true,
      sourceConflictNote: "The screenshot source has x + y = 1 and x - y = 3, not 2x + y = 1.",
      nextQuestion: "Compare that with the screenshot. Which original equation should you use instead?",
      recommendedObjective: "Return to an original equation before solving y.",
    })));
    expect(activeStepId(session)).toBe("substitute-original");
    expect(session.plan.sourceFacts).toEqual(sourceFactsBeforeTypo);
    expect(session.plan.canonicalTask).toBe(simultaneousPlan.canonicalTask);
    expect(session.plan.lastVerifiedResult).toContain("x = 2");
    expect(session.plan.verifiedFacts.some((fact) => fact.statement === "x = 2")).toBe(true);
    expect(session.plan.blockedStepIds).toContain("substitute-original");
    expect(session.evidenceLedger).toHaveLength(evidenceBeforeTypo);
    expect(session.plan.completedStepIds).not.toContain("substitute-original");

    ({ session } = await sendTurn(session, "Use x + y = 1, so 2 + y = 1.", rawTurn({
      currentStepId: "substitute-original",
      recommendedStepId: "solve-y",
      stepEvidence: "The learner substituted x = 2 into the original equation x + y = 1.",
      verifiedResult: "Substituted x = 2 into original equation x + y = 1",
      nextQuestion: "What must y equal so 2 + y = 1 is true?",
      recommendedObjective: "Solve for y.",
    })));
    expect(activeStepId(session)).toBe("solve-y");
    expect(session.plan.lastVerifiedResult).toContain("x = 2");
    expect(session.plan.blockedStepIds).not.toContain("substitute-original");
    expect(conceptEvidence(session, "substitution")).toBeGreaterThan(0);

    ({ session } = await sendTurn(session, "Then y = -1.", rawTurn({
      currentStepId: "solve-y",
      recommendedStepId: "verify-pair",
      stepEvidence: "The learner solved 2 + y = 1 to get y = -1.",
      verifiedResult: "y = -1",
      nextQuestion: "How can you check x = 2 and y = -1 in both original equations?",
      recommendedObjective: "Verify the pair against both original equations.",
    })));
    expect(activeStepId(session)).toBe("verify-pair");
    expect(session.plan.lastVerifiedResult).toContain("x = 2");
    expect(session.plan.lastVerifiedResult).toContain("y = -1");
    expect(session.plan.verifiedFacts.map((fact) => fact.statement)).toEqual(expect.arrayContaining(["x = 2", "y = -1"]));

    const final = await sendTurn(session, "Check: 2 + -1 = 1 and 2 - -1 = 3, so the pair works.", rawTurn({
      currentStepId: "verify-pair",
      recommendedStepId: "verify-pair",
      stepEvidence: "The learner verified the pair in both original equations.",
      verifiedResult: "(x, y) = (2, -1)",
      solved: true,
      feedback: "That verifies the pair in both original equations.",
      nextQuestion: "Do you want another one?",
      recommendedObjective: "The original task is complete.",
    }));
    session = final.session;

    expect(session.completed).toBe(true);
    expect(session.phase).toBe("task_complete");
    expect(final.result.tutorMessage).toContain("The original task is complete.");
    expect(final.result.tutorMessage).not.toContain("?");
    expect(session.plan.completedStepIds).toEqual([
      "identify-unknowns",
      "choose-elimination",
      "recognize-cancellation",
      "derive-x",
      "substitute-original",
      "solve-y",
      "verify-pair",
    ]);

    const tutorTurnsAfterOpening = session.messages.filter((message) => message.role === "tutor").slice(1).map((message) => message.content.toLowerCase());
    expect(tutorTurnsAfterOpening.join(" ")).not.toMatch(/what do you notice first|how would you approach|restart elimination|choose elimination again/);

    const totalEvidence = session.concepts.reduce((sum, concept) => sum + concept.evidenceCount, 0);
    expect(totalEvidence).toBeGreaterThanOrEqual(6);
    expect(session.evidenceLedger).toHaveLength(totalEvidence);
    expect(conceptEvidence(session, "elimination")).toBeGreaterThan(0);
    expect(conceptEvidence(session, "linear-solving")).toBeGreaterThan(0);
    expect(conceptEvidence(session, "verification")).toBeGreaterThan(0);

    expect(openAiMock.create).toHaveBeenCalledTimes(8);
    const firstProviderPrompt = JSON.stringify(openAiMock.create.mock.calls[0][0].messages);
    expect(firstProviderPrompt).toContain("x + y = 1");
    expect(firstProviderPrompt).toContain("x - y = 3");
  });
});
