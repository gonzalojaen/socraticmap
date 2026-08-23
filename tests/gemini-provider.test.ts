import { beforeEach, describe, expect, it, vi } from "vitest";
import { detectLearningContext, inspectStudyImage, liveTurn, resetGeminiCircuitForTests, toGeminiJsonSchema } from "@/lib/gemini";
import { contextSchema, turnSchema } from "@/lib/groq";
import { defaultProfile } from "@/lib/initial-state";
import { createTestSession } from "./fixtures";
import type { ChatMessage, SessionState } from "@/lib/types";

const geminiMock = vi.hoisted(() => ({
  generateContent: vi.fn(),
  clients: [] as any[],
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn().mockImplementation((options) => {
    geminiMock.clients.push(options);
    return {
      models: {
        generateContent: geminiMock.generateContent,
      },
    };
  }),
}));

function response(raw: any, usage = {}) {
  return {
    text: JSON.stringify(raw),
    usageMetadata: {
      promptTokenCount: 1_120,
      cachedContentTokenCount: 280,
      candidatesTokenCount: 180,
      thoughtsTokenCount: 60,
      ...usage,
    },
  };
}

function rawTurn(overrides: Record<string, unknown> = {}) {
  return {
    responseStatus: "correct",
    feedback: "Good.",
    currentStrategyId: "factorization",
    currentStepId: "recognize-structure",
    recommendedStrategyId: "factorization",
    recommendedStepId: "find-factor-pair",
    stepStatus: "completed",
    stepEvidence: "The learner recognized the structure.",
    verifiedResult: "Factoring is a valid route.",
    verifiedFacts: [],
    sourceConflict: false,
    sourceConflictNote: "",
    assessments: [],
    misconception: null,
    helpReliance: "none",
    reasoningQuality: 0.92,
    confidence: 0.94,
    solved: false,
    transferDemonstrated: false,
    pedagogicalSummary: "The learner is following the route.",
    recommendedTargetConceptId: "factorization",
    recommendedObjective: "Find a factor pair.",
    interventionLevel: 1,
    nextQuestion: "Which factor pair should we test next?",
    whyThisQuestion: "The active route moved to factor pairs.",
    ...overrides,
  };
}

function genericContext() {
  return {
    subject: "Study",
    topic: "Learning task",
    task_type: "educational-task",
    level: "Unspecified",
    objective: "Reason through the task step by step.",
    normalized_problem: "Explain antibiotic resistance.",
    material_summary: "A biology task.",
    source_facts: [],
    uncertainties: [],
    reference_solution: "",
    completion_criteria: ["The learner satisfies the requested output or explanation."],
    key_intermediate_facts: [],
    common_misconceptions: [],
    evaluation_rubric: [],
    opening_question: "How would you approach it?",
    concepts: [
      { id: "problem-understanding", label: "Problem understanding", parentId: null },
      { id: "method-selection", label: "Method selection", parentId: "problem-understanding" },
      { id: "reasoning", label: "Reasoning and explanation", parentId: "method-selection" },
      { id: "concept-4", label: "Concept 4", parentId: "reasoning" },
    ],
    strategies: [
      {
        id: "strategy-1",
        label: "Strategy 1",
        when_useful: "A valid route for this task.",
        steps: [
          { id: "step-1", label: "Step 1", objective: "Establish the next justified part of the reasoning.", conceptIds: ["problem-understanding"], success_criteria: [] },
          { id: "step-2", label: "Step 2", objective: "Continue the reasoning.", conceptIds: ["reasoning"], success_criteria: [] },
        ],
      },
    ],
  };
}

function biologyContext() {
  return {
    subject: "Biology",
    topic: "natural selection and antibiotic resistance",
    task_type: "conceptual-explanation",
    level: "High school",
    objective: "Explain how antibiotic selection pressure changes the frequency of resistant bacteria.",
    normalized_problem: "Explain why bacterial populations can become antibiotic resistant over generations.",
    material_summary: "The learner asks for a conceptual explanation of antibiotic resistance.",
    source_facts: [
      "Some bacteria have heritable variation in antibiotic resistance.",
      "Antibiotics create selection pressure by killing susceptible bacteria.",
      "Resistant survivors reproduce and pass resistance traits on.",
    ],
    uncertainties: [],
    reference_solution: "A correct explanation connects pre-existing heritable variation, antibiotic selection pressure, differential survival, reproduction, and increased resistance frequency in the population.",
    completion_criteria: [
      "The learner explains variation, antibiotic selection pressure, differential survival, reproduction, and population-level resistance frequency change.",
    ],
    key_intermediate_facts: ["Antibiotics select among existing variation.", "Resistant bacteria leave more offspring."],
    common_misconceptions: ["Individual bacteria become resistant because they need to survive."],
    evaluation_rubric: ["Uses population-level reasoning.", "Connects differential survival to reproduction."],
    opening_question: "We're looking at antibiotic resistance. How would you explain why resistance becomes more common?",
    concepts: [
      { id: "heritable-variation", label: "Heritable variation", parentId: null },
      { id: "selection-pressure", label: "Antibiotic selection pressure", parentId: "heritable-variation" },
      { id: "differential-survival", label: "Differential survival", parentId: "selection-pressure" },
      { id: "reproduction-frequency", label: "Population trait frequency change", parentId: "differential-survival" },
    ],
    strategies: [
      {
        id: "selection-explanation",
        label: "Explain selection pressure",
        when_useful: "Use when the learner must explain why resistance becomes more common in a bacterial population.",
        steps: [
          {
            id: "identify-variation",
            label: "Identify resistant variation",
            objective: "State that some bacteria already differ in resistance before antibiotic exposure.",
            conceptIds: ["heritable-variation"],
            success_criteria: ["The learner names pre-existing heritable variation in resistance."],
          },
          {
            id: "connect-survival",
            label: "Connect selection to survival",
            objective: "Explain that antibiotics kill susceptible bacteria more often than resistant bacteria.",
            conceptIds: ["selection-pressure", "differential-survival"],
            success_criteria: ["The learner connects antibiotic pressure to differential survival."],
          },
          {
            id: "explain-frequency",
            label: "Explain frequency change",
            objective: "Connect survivor reproduction to resistance becoming more common over generations.",
            conceptIds: ["reproduction-frequency"],
            success_criteria: ["The learner explains population-level trait frequency change."],
          },
        ],
      },
    ],
  };
}

function liveSession(phase: SessionState["phase"] = "working"): SessionState {
  const session = createTestSession();
  const student: ChatMessage = {
    id: "student-gemini",
    role: "student",
    content: "I think factoring is a good route.",
    createdAt: new Date().toISOString(),
  };
  return {
    ...session,
    mode: "live",
    phase,
    messages: [...session.messages, student],
  };
}

describe("Gemini provider", () => {
  beforeEach(() => {
    geminiMock.generateContent.mockReset();
    geminiMock.clients.length = 0;
    resetGeminiCircuitForTests();
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
  });

  it("translates nullable JSON Schema forms for Gemini structured output", () => {
    const turn = toGeminiJsonSchema(turnSchema);
    const context = toGeminiJsonSchema(contextSchema);
    const serialized = JSON.stringify({ turn, context });

    expect(serialized).not.toContain('"type":["');
    expect(serialized).not.toContain('"minItems"');
    expect(serialized).not.toContain('"maxItems"');
    expect(serialized).not.toContain('"minimum"');
    expect(serialized).not.toContain('"maximum"');
    expect(turn.properties.currentStrategyId.nullable).toBe(true);
    expect(turn.properties.misconception.nullable).toBe(true);
    expect(context.properties.concepts.items.properties.parentId.nullable).toBe(true);
  });

  it("uses Gemini structured JSON with medium thinking for normal turns", async () => {
    geminiMock.generateContent.mockResolvedValueOnce(response(rawTurn()));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(geminiMock.generateContent).toHaveBeenCalledTimes(1);
    const request = geminiMock.generateContent.mock.calls[0][0];
    expect(request.model).toBe("gemini-3.7-flash");
    expect(request.config.responseMimeType).toBe("application/json");
    expect(request.config.responseJsonSchema).toBeTruthy();
    expect(request.config.thinkingConfig.thinkingBudget).toBe(1_024);
    expect(geminiMock.clients[0].httpOptions.timeout).toBeGreaterThanOrEqual(10_000);
    expect(result.telemetry.provider).toBe("Gemini");
    expect(result.telemetry.calls?.[0].inputTokens).toBe(1_120);
    expect(result.telemetry.calls?.[0].cachedTokens).toBe(280);
  });

  it("uses low thinking for trivial unambiguous selections", async () => {
    geminiMock.generateContent.mockResolvedValueOnce(response(rawTurn({ stepStatus: "partial" })));

    await liveTurn(liveSession("working"), "elimination");

    expect(geminiMock.generateContent.mock.calls[0][0].config.thinkingConfig.thinkingBudget).toBe(256);
  });

  it("escalates to high thinking only when confidence is low", async () => {
    geminiMock.generateContent
      .mockResolvedValueOnce(response(rawTurn({ confidence: 0.4, reasoningQuality: 0.5 })))
      .mockResolvedValueOnce(response(rawTurn({ confidence: 0.93 })));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);
    expect(geminiMock.generateContent.mock.calls[0][0].config.thinkingConfig.thinkingBudget).toBe(1_024);
    expect(geminiMock.generateContent.mock.calls[1][0].config.thinkingConfig.thinkingBudget).toBe(4_096);
    expect(result.telemetry.calls?.[1].operation).toBe("socratic_turn_high_thinking");
  });

  it("does not retry non-retryable daily quota exhaustion", async () => {
    geminiMock.generateContent.mockRejectedValueOnce(Object.assign(
      new Error("Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier"),
      { status: 429 },
    ));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");
    const second = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(geminiMock.generateContent).toHaveBeenCalledTimes(1);
    expect(result.telemetry.provider).toBe("provider-unavailable");
    expect(result.telemetry.calls?.[0].fallbackReason).toBe("rate_limit_budget_exceeded");
    expect(second.telemetry.calls?.[0].fallbackReason).toBe("rate_limit_budget_exceeded");
  });

  it("sends uploaded images as native inline Gemini parts", async () => {
    geminiMock.generateContent.mockResolvedValueOnce(response({
      transcription: "x + y = 1; x - y = 3",
      visual_description: "A screenshot of a simultaneous-equations exercise.",
      educational_context: "Algebra",
      uncertainty: "",
    }));

    const result = await inspectStudyImage("data:image/png;base64,ZmFrZQ==", "exercise.png");

    const contents = geminiMock.generateContent.mock.calls[0][0].contents;
    expect(contents[1].inlineData.mimeType).toBe("image/png");
    expect(contents[1].inlineData.data).toBe("ZmFrZQ==");
    expect(result).toContain("x + y = 1");
  });

  it("repairs generic conceptual context before accepting the right sidebar model", async () => {
    geminiMock.generateContent
      .mockResolvedValueOnce(response(genericContext()))
      .mockResolvedValueOnce(response(biologyContext()));

    const result = await detectLearningContext({
      text: "Explain why bacterial populations can become antibiotic resistant through natural selection.",
      learningMode: "solve-with-me",
      profile: { ...defaultProfile, language: "en" },
      attachments: [],
    });

    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);
    expect(geminiMock.generateContent.mock.calls[1][0].contents).toContain("PLAN REPAIR REQUIRED");
    expect(result.subject).toBe("Biology");
    expect(result.concepts?.map((concept) => concept.label)).toEqual([
      "Heritable variation",
      "Antibiotic selection pressure",
      "Differential survival",
      "Population trait frequency change",
    ]);
    expect(result.plan?.strategies[0].label).toBe("Explain selection pressure");
    expect(result.plan?.strategies[0].steps.map((step) => step.label)).not.toContain("Step 1");
    expect(result.referenceModel?.completionCriteria[0]).toContain("population-level resistance frequency change");
  });
});
