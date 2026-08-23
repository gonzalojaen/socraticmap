import { beforeEach, describe, expect, it, vi } from "vitest";
import { liveTurn } from "@/lib/groq";
import { createSession, defaultProfile } from "@/lib/initial-state";
import { signSession, verifySessionSignature } from "@/lib/session-security";
import type { ChatMessage, ConceptState, LearningPlan, SessionState } from "@/lib/types";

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

function step(id: string, label: string, objective: string, conceptIds: string[], order: number) {
  return {
    id,
    label,
    objective,
    conceptIds,
    successCriteria: [`The learner demonstrates: ${objective}`],
    status: order === 0 ? "active" as const : "not_started" as const,
    evidence: [],
    order,
  };
}

function plan(input: {
  canonicalTask: string;
  sourceFacts: string[];
  completionCriteria: string[];
  strategyId: string;
  strategyLabel: string;
  steps: ReturnType<typeof step>[];
}): LearningPlan {
  return {
    canonicalTask: input.canonicalTask,
    sourceFacts: input.sourceFacts,
    uncertainties: [],
    strategies: [{
      id: input.strategyId,
      label: input.strategyLabel,
      whenUseful: "Generated from this task by the interpreter.",
      steps: input.steps,
    }],
    activeStrategyId: input.strategyId,
    activeStepId: input.steps[0].id,
    completedStepIds: [],
    blockedStepIds: [],
    verifiedFacts: [],
    completionCriteria: input.completionCriteria,
    lastVerifiedResult: "",
    revision: 0,
  };
}

function rawTurn(overrides: Partial<Record<string, unknown>>) {
  return {
    responseStatus: "correct",
    feedback: "Good.",
    currentStrategyId: "",
    currentStepId: "",
    recommendedStrategyId: "",
    recommendedStepId: "",
    stepStatus: "completed",
    stepEvidence: "The learner demonstrated the active step.",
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
    pedagogicalSummary: "The learner is progressing through the task route.",
    recommendedTargetConceptId: null,
    recommendedObjective: "Continue the route.",
    interventionLevel: 1,
    nextQuestion: "What is the next step?",
    whyThisQuestion: "The learner is on the active route.",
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
    messages: [...workingSession.messages, tutorMessage],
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
  expect(verifySessionSignature(updated, signSession(updated))).toBe(true);
  return { session: updated, result };
}

function createTestSession(input: {
  subject: string;
  topic: string;
  objective: string;
  concepts: ConceptState[];
  plan: LearningPlan;
}) {
  return createSession({
    subject: input.subject,
    topic: input.topic,
    level: "High school",
    objective: input.objective,
    language: "en",
    problem: input.plan.canonicalTask,
    learningMode: "solve-with-me",
    mode: "live",
    profile: { ...defaultProfile, language: "en" },
    concepts: input.concepts,
    plan: input.plan,
    opening: `We're looking at ${input.topic}. Before we work through it step by step, how would you approach it?`,
  });
}

describe("cross-domain tutor engine regressions", () => {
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

  it("handles a physics kinematics route without algebra-specific production assumptions", async () => {
    const concepts = [
      concept("quantity-identification", "Identifying given quantities"),
      concept("relationship-selection", "Selecting a physics relationship", "quantity-identification"),
      concept("substitution", "Substitution with units", "relationship-selection"),
      concept("unit-check", "Unit check", "substitution"),
    ];
    let session = createTestSession({
      subject: "Physics",
      topic: "constant-acceleration kinematics",
      objective: "Find the final velocity with units.",
      concepts,
      plan: plan({
        canonicalTask: "A cart starts from rest and accelerates at 2 m/s^2 for 5 s. Find its final velocity.",
        sourceFacts: ["Initial velocity is 0 m/s.", "Acceleration is 2 m/s^2.", "Time is 5 s.", "The requested output is final velocity."],
        completionCriteria: ["The learner derives the final velocity and includes the correct unit."],
        strategyId: "kinematics-relationship",
        strategyLabel: "Use a constant-acceleration relationship",
        steps: [
          step("identify-quantities", "Identify quantities", "Identify the relevant givens and requested quantity.", ["quantity-identification"], 0),
          step("choose-relationship", "Choose relationship", "Select a relationship connecting initial velocity, acceleration, time and final velocity.", ["relationship-selection"], 1),
          step("substitute-values", "Substitute values", "Substitute the source values into the chosen relationship.", ["substitution"], 2),
          step("compute-and-check", "Compute and check units", "Compute the final velocity and verify the unit.", ["substitution", "unit-check"], 3),
        ],
      }),
    });

    ({ session } = await sendTurn(session, "We need final velocity, with u = 0, a = 2, and t = 5.", rawTurn({
      currentStrategyId: "kinematics-relationship",
      currentStepId: "identify-quantities",
      recommendedStrategyId: "kinematics-relationship",
      recommendedStepId: "choose-relationship",
      stepEvidence: "The learner identified the givens and requested final velocity.",
      verifiedFacts: [{ statement: "u = 0 m/s, a = 2 m/s^2, t = 5 s, and final velocity is requested.", kind: "source-grounded", confidence: 0.9, relatedConceptIds: ["quantity-identification"] }],
      nextQuestion: "Which constant-acceleration relationship connects those quantities?",
    })));
    ({ session } = await sendTurn(session, "v = u + at.", rawTurn({
      currentStrategyId: "kinematics-relationship",
      currentStepId: "choose-relationship",
      recommendedStrategyId: "kinematics-relationship",
      recommendedStepId: "substitute-values",
      stepEvidence: "The learner selected v = u + at.",
      verifiedFacts: [{ statement: "v = u + at is the relevant relationship.", kind: "strategy", confidence: 0.88, relatedConceptIds: ["relationship-selection"] }],
      nextQuestion: "Using the source values, what expression do you get for v?",
    })));
    const final = await sendTurn(session, "v = 0 + 2*5 = 10 m/s, so the final velocity is 10 m/s.", rawTurn({
      currentStrategyId: "kinematics-relationship",
      currentStepId: "substitute-values",
      recommendedStrategyId: "kinematics-relationship",
      recommendedStepId: "compute-and-check",
      stepEvidence: "The learner substituted values, computed 10, and included m/s.",
      verifiedResult: "Final velocity is 10 m/s.",
      verifiedFacts: [{ statement: "Final velocity is 10 m/s.", kind: "final", confidence: 0.92, relatedConceptIds: ["substitution", "unit-check"] }],
      solved: true,
      feedback: "That calculation and unit match the source values.",
      nextQuestion: "",
    }));

    expect(final.session.completed).toBe(true);
    expect(final.result.tutorMessage).not.toContain("?");
    expect(final.session.plan.verifiedFacts.map((fact) => fact.statement)).toContain("Final velocity is 10 m/s.");
    expect(final.session.evidenceLedger.length).toBeGreaterThanOrEqual(3);
  });

  it("handles a biology conceptual explanation by rubric criteria", async () => {
    const concepts = [
      concept("variation", "Variation"),
      concept("heritability", "Heritability", "variation"),
      concept("differential-reproduction", "Differential reproduction", "heritability"),
      concept("population-change", "Population-level change", "differential-reproduction"),
    ];
    let session = createTestSession({
      subject: "Biology",
      topic: "natural selection",
      objective: "Explain why natural selection changes populations over generations.",
      concepts,
      plan: plan({
        canonicalTask: "Explain why natural selection changes populations over generations.",
        sourceFacts: ["Natural selection acts on heritable variation.", "Individuals with advantageous traits tend to leave more offspring.", "Trait frequencies can change across generations."],
        completionCriteria: ["The learner links variation, heritability, differential reproduction and population-level change."],
        strategyId: "mechanism-explanation",
        strategyLabel: "Build the mechanism explanation",
        steps: [
          step("name-variation", "Name variation", "Identify that individuals vary in traits.", ["variation"], 0),
          step("connect-heritability", "Connect heritability", "State that relevant variation can be inherited.", ["heritability"], 1),
          step("explain-selection", "Explain selection", "Explain differential survival or reproduction.", ["differential-reproduction"], 2),
          step("explain-population-change", "Explain population change", "Connect individual reproductive differences to population trait-frequency change.", ["population-change"], 3),
        ],
      }),
    });

    ({ session } = await sendTurn(session, "Individuals in a population have different traits.", rawTurn({
      currentStrategyId: "mechanism-explanation",
      currentStepId: "name-variation",
      recommendedStrategyId: "mechanism-explanation",
      recommendedStepId: "connect-heritability",
      stepEvidence: "The learner identified variation among individuals.",
      verifiedFacts: [{ statement: "Individuals in a population vary in traits.", kind: "conceptual", confidence: 0.84, relatedConceptIds: ["variation"] }],
      nextQuestion: "For selection to change future generations, what has to be true about some of those traits?",
    })));
    ({ session } = await sendTurn(session, "Some traits are inherited, and helpful ones can make survival or reproduction more likely.", rawTurn({
      currentStrategyId: "mechanism-explanation",
      currentStepId: "connect-heritability",
      recommendedStrategyId: "mechanism-explanation",
      recommendedStepId: "explain-population-change",
      stepEvidence: "The learner connected heritability with differential survival or reproduction.",
      verifiedFacts: [{ statement: "Heritable helpful traits can increase survival or reproduction.", kind: "conceptual", confidence: 0.9, relatedConceptIds: ["heritability", "differential-reproduction"] }],
      nextQuestion: "How does that individual advantage become a change in the population over generations?",
    })));
    const final = await sendTurn(session, "Those individuals leave more offspring, so inherited helpful traits become more common in the population over generations.", rawTurn({
      currentStrategyId: "mechanism-explanation",
      currentStepId: "explain-population-change",
      recommendedStrategyId: "mechanism-explanation",
      recommendedStepId: "explain-population-change",
      stepEvidence: "The learner connected differential reproduction to trait-frequency change over generations.",
      verifiedFacts: [{ statement: "Differential reproduction can make heritable helpful traits more common across generations.", kind: "final", confidence: 0.92, relatedConceptIds: ["differential-reproduction", "population-change"] }],
      solved: true,
      feedback: "That connects the mechanism to population change.",
      nextQuestion: "",
    }));

    expect(final.session.completed).toBe(true);
    expect(final.session.plan.verifiedFacts.length).toBe(3);
    expect(final.session.concepts.find((item) => item.id === "population-change")?.evidenceCount).toBeGreaterThan(0);
  });

  it("blocks a history source-conflicting oversimplification before accepting a repaired causal explanation", async () => {
    const concepts = [
      concept("trigger-vs-cause", "Trigger versus underlying cause"),
      concept("multi-causal-reasoning", "Multi-causal reasoning", "trigger-vs-cause"),
      concept("source-grounding", "Source grounding", "multi-causal-reasoning"),
    ];
    let session = createTestSession({
      subject: "History",
      topic: "causes of World War I",
      objective: "Explain the assassination as a trigger within broader causes.",
      concepts,
      plan: plan({
        canonicalTask: "Using the provided notes, explain why the assassination of Archduke Franz Ferdinand was a trigger rather than the only cause of World War I.",
        sourceFacts: ["The notes list militarism, alliances, imperialism and nationalism as underlying causes.", "The assassination is identified as a trigger.", "The answer should distinguish trigger from broader causes."],
        completionCriteria: ["The learner distinguishes the assassination trigger from the listed underlying causes."],
        strategyId: "causal-explanation",
        strategyLabel: "Causal explanation from notes",
        steps: [
          step("identify-source-claims", "Identify source claims", "Identify the trigger and at least one underlying cause from the notes.", ["source-grounding"], 0),
          step("distinguish-trigger", "Distinguish trigger", "Explain why a trigger is not the same as the only cause.", ["trigger-vs-cause"], 1),
          step("build-multi-causal-answer", "Build multi-causal answer", "Combine trigger and underlying causes into a concise explanation.", ["multi-causal-reasoning"], 2),
        ],
      }),
    });

    ({ session } = await sendTurn(session, "The assassination was the only cause.", rawTurn({
      responseStatus: "incorrect",
      currentStrategyId: "causal-explanation",
      currentStepId: "identify-source-claims",
      recommendedStrategyId: "causal-explanation",
      recommendedStepId: "identify-source-claims",
      stepStatus: "blocked",
      stepEvidence: "The learner contradicted the notes by treating the trigger as the only cause.",
      sourceConflict: true,
      sourceConflictNote: "The source lists underlying causes as well as the assassination trigger.",
      misconception: {
        id: "single-cause-oversimplification",
        label: "Single-cause oversimplification",
        description: "The learner treats a trigger as the only cause despite source evidence of underlying causes.",
        severity: "medium",
      },
      nextQuestion: "Check the notes again: besides the assassination, which underlying causes are listed?",
    })));
    expect(session.plan.blockedStepIds).toContain("identify-source-claims");
    expect(session.evidenceLedger).toHaveLength(0);

    const final = await sendTurn(session, "The notes list militarism and alliances as underlying causes, while the assassination triggered the crisis that set them off.", rawTurn({
      currentStrategyId: "causal-explanation",
      currentStepId: "identify-source-claims",
      recommendedStrategyId: "causal-explanation",
      recommendedStepId: "build-multi-causal-answer",
      stepEvidence: "The learner used source claims and distinguished trigger from underlying causes.",
      verifiedFacts: [{ statement: "The assassination was a trigger, while militarism and alliances were underlying causes in the notes.", kind: "final", confidence: 0.9, relatedConceptIds: ["source-grounding", "trigger-vs-cause", "multi-causal-reasoning"] }],
      solved: true,
      feedback: "That repair uses the source distinction correctly.",
      nextQuestion: "",
    }));

    expect(final.session.completed).toBe(true);
    expect(final.session.plan.blockedStepIds).not.toContain("identify-source-claims");
    expect(final.session.evidenceLedger.length).toBeGreaterThan(0);
    expect(final.session.plan.verifiedFacts[0].statement).toContain("assassination was a trigger");
  });
});
