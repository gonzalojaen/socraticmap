import { beforeEach, describe, expect, it, vi } from "vitest";
import { liveTurn } from "@/lib/groq";
import { createTestSession } from "./fixtures";
import type { ChatMessage, SessionState } from "@/lib/types";

const openAiMock = vi.hoisted(() => ({
  create: vi.fn(),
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

function response(raw: any, usage = {}) {
  return {
    choices: [{ message: { content: JSON.stringify(raw) } }],
    usage: {
      prompt_tokens: 900,
      completion_tokens: 160,
      prompt_tokens_details: { cached_tokens: 300 },
      completion_tokens_details: { reasoning_tokens: 40 },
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

function liveSession(): SessionState {
  const session = createTestSession();
  const student: ChatMessage = {
    id: "student-latency",
    role: "student",
    content: "I think factoring is a good route.",
    createdAt: new Date().toISOString(),
  };
  return {
    ...session,
    mode: "live",
    messages: [...session.messages, student],
  };
}

describe("Groq latency policy", () => {
  beforeEach(() => {
    openAiMock.create.mockReset();
    vi.stubEnv("GROQ_API_KEY", "test-key");
  });

  it("uses the fast tutor model for a normal one-call turn", async () => {
    openAiMock.create.mockResolvedValueOnce(response(rawTurn()));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(openAiMock.create).toHaveBeenCalledTimes(1);
    expect(openAiMock.create.mock.calls[0][0].model).toBe("openai/gpt-oss-20b");
    expect(openAiMock.create.mock.calls[0][0].reasoning_effort).toBe("low");
    expect(result.telemetry.calls?.[0].inputTokens).toBe(900);
    expect(result.telemetry.calls?.[0].cachedTokens).toBe(300);
    expect(result.telemetry.calls?.[0].cacheHitRatio).toBeCloseTo(1 / 3);
  });

  it("does not retry schema errors with the same strict request", async () => {
    openAiMock.create
      .mockRejectedValueOnce(Object.assign(new Error("json schema validation failed"), {
        status: 400,
        code: "json_validate_failed",
      }))
      .mockRejectedValueOnce(new Error("json object fallback failed"));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(openAiMock.create).toHaveBeenCalledTimes(2);
    expect(openAiMock.create.mock.calls[0][0].response_format.type).toBe("json_schema");
    expect(openAiMock.create.mock.calls[1][0].response_format.type).toBe("json_object");
    expect(result.telemetry.provider).toBe("provider-unavailable");
    expect(result.telemetry.calls?.[0].fallbackReason).toBe("schema_error");
    expect(result.evidenceLedgerEntries).toEqual([]);
    expect(result.tutorMessage).toContain("temporarily unavailable");
  });

  it("salvages parseable schema failures without another model call", async () => {
    const partial = rawTurn();
    delete (partial as any).confidence;
    openAiMock.create.mockRejectedValueOnce(Object.assign(new Error("json schema validation failed"), {
      status: 400,
      code: "json_validate_failed",
      error: { failed_generation: JSON.stringify(partial) },
    }));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(openAiMock.create).toHaveBeenCalledTimes(1);
    expect(result.telemetry.provider).toBe("GroqCloud");
    expect(result.telemetry.calls?.[0].fallbackReason).toBe("schema_salvaged");
  });

  it("uses one JSON-object alternate when strict schema validation fails without salvageable output", async () => {
    openAiMock.create
      .mockRejectedValueOnce(Object.assign(new Error("json schema validation failed"), {
        status: 400,
        code: "json_validate_failed",
      }))
      .mockResolvedValueOnce(response(rawTurn()));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(openAiMock.create).toHaveBeenCalledTimes(2);
    expect(openAiMock.create.mock.calls[1][0].response_format.type).toBe("json_object");
    expect(result.telemetry.provider).toBe("GroqCloud");
    expect(result.telemetry.degraded).toBe(true);
  });

  it("does not wait through long 429 token windows", async () => {
    openAiMock.create.mockRejectedValueOnce(Object.assign(new Error("rate limit"), {
      status: 429,
      code: "rate_limit_exceeded",
      headers: new Map([
        ["retry-after", "17"],
        ["x-ratelimit-remaining-tokens", "786"],
      ]),
    }));

    const started = Date.now();
    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(openAiMock.create).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(result.telemetry.provider).toBe("provider-unavailable");
    expect(result.telemetry.calls?.[0].retryAfterMs).toBe(17_000);
    expect(result.telemetry.calls?.[0].rateLimitRemainingTokens).toBe(786);
  });

  it("escalates to the expert model only when confidence is low", async () => {
    openAiMock.create
      .mockResolvedValueOnce(response(rawTurn({ confidence: 0.4, reasoningQuality: 0.5 })))
      .mockResolvedValueOnce(response(rawTurn({ confidence: 0.93 })));

    const result = await liveTurn(liveSession(), "I think factoring is a good route.");

    expect(openAiMock.create).toHaveBeenCalledTimes(2);
    expect(openAiMock.create.mock.calls[0][0].model).toBe("openai/gpt-oss-20b");
    expect(openAiMock.create.mock.calls[1][0].model).toBe("openai/gpt-oss-120b");
    expect(result.telemetry.model).toBe("openai/gpt-oss-120b");
  });
});
