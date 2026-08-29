import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestSession } from "./fixtures";
import { signSession, verifySessionSignature } from "@/lib/session-security";
import type { SessionState, TutorTurnResult } from "@/lib/types";

const routeMocks = vi.hoisted(() => ({
  liveTurn: vi.fn(),
  streamTutorChat: vi.fn(),
}));

vi.mock("@/lib/ai-provider", () => ({
  liveTurn: routeMocks.liveTurn,
}));

vi.mock("@/lib/gemini", () => ({
  GEMINI_CHAT_MODEL: "gemini-stream-test",
  streamTutorChat: routeMocks.streamTutorChat,
}));

function withVerifiedX(): SessionState {
  const session = createTestSession();
  const stepId = session.plan.activeStepId;
  const conceptId = session.concepts[0].id;
  return {
    ...session,
    plan: {
      ...session.plan,
      canonicalTask: "Solve x + y = 1 and x - y = 3. Find x and y.",
      sourceFacts: ["x + y = 1", "x - y = 3", "Find x and y."],
      verifiedFacts: [{
        id: "fact-x",
        statement: "x = 2",
        kind: "intermediate",
        confidence: 0.95,
        source: "model-verified",
        relatedStepIds: [stepId],
        relatedConceptIds: [conceptId],
        createdAt: new Date().toISOString(),
      }],
      lastVerifiedResult: "x = 2",
    },
    referenceModel: {
      ...session.referenceModel,
      canonicalTask: "Solve x + y = 1 and x - y = 3. Find x and y.",
      sourceFacts: ["x + y = 1", "x - y = 3", "Find x and y."],
      keyIntermediateFacts: ["x = 2"],
    },
  };
}

function analysisResult(session: SessionState, overrides: Partial<TutorTurnResult> = {}): TutorTurnResult {
  const concept = {
    ...session.concepts[0],
    mastery: 18,
    status: "fragile" as const,
    evidence: ["The learner used an original equation after preserving x = 2."],
    evidenceCount: 1,
    lastEvidence: "The learner used an original equation after preserving x = 2.",
  };
  return {
    tutorMessage: "This non-streamed analysis text must not be shown.",
    whyThisQuestion: "The learner is ready to solve for y using an original equation.",
    targetConceptId: concept.id,
    interventionLevel: 1,
    concepts: [concept, ...session.concepts.slice(1)],
    misconception: null,
    currentObjective: "Solve for y using an original equation.",
    shouldFinish: false,
    pedagogicalSummary: "The learner preserved x = 2 and returned to a source-grounded equation.",
    plan: {
      ...session.plan,
      revision: session.plan.revision + 1,
      lastVerifiedResult: "x = 2; substituted into x + y = 1",
    },
    evidenceLedgerEntries: [{
      id: "e-stream-1",
      conceptId: concept.id,
      conceptLabel: concept.label,
      evidenceType: "correct",
      confidence: 0.86,
      rationale: "The learner used an original equation after preserving x = 2.",
      relatedStepId: session.plan.activeStepId,
      relatedFactId: "fact-x",
      helpReliance: "none",
      createdAt: new Date().toISOString(),
    }],
    guard: { checked: false, rewrote: false },
    mode: "live",
    telemetry: { provider: "Gemini", model: "gemini-analysis-test", totalMs: 40, retries: 0 },
    ...overrides,
  };
}

async function* chunks(...values: string[]) {
  for (const value of values) yield value;
}

function formRequest(session: SessionState, latestUserMessage: string, file?: File) {
  const form = new FormData();
  form.append("session", JSON.stringify(session));
  form.append("signature", signSession(session));
  form.append("latestUserMessage", latestUserMessage);
  form.append("attachments", JSON.stringify(file ? [{
    id: "image-turn-1",
    name: file.name,
    mimeType: file.type,
    size: file.size,
    kind: "image",
    previewUrl: "blob:http://localhost/image-turn-1",
  }] : []));
  if (file) form.append("images", file, file.name);
  return new Request("http://localhost/api/tutor/turn", { method: "POST", body: form });
}

async function events(response: Response) {
  const text = await response.text();
  return text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe("streaming tutor turn route", () => {
  beforeEach(() => {
    routeMocks.liveTurn.mockReset();
    routeMocks.streamTutorChat.mockReset();
  });

  it("streams chat, sends current-turn image bytes to Gemini, signs messages, and preserves the map if analysis fails", async () => {
    const { POST } = await import("../app/api/tutor/turn/route");
    const session = withVerifiedX();
    const file = new File(["fake image"], "simultaneous-equations.webp", { type: "image/webp" });
    const imageBase64 = Buffer.from("fake image").toString("base64");
    routeMocks.liveTurn.mockRejectedValueOnce(new Error("analysis boom"));
    routeMocks.streamTutorChat.mockImplementationOnce(() => chunks("Keep x = 2. ", "Which original equation gives y?"));

    const response = await POST(formRequest(session, "Use x + y = 1, so 2 + y = 1.", file));
    const parsed = await events(response);
    const deltas = parsed.filter((event) => event.type === "assistant_delta").map((event) => event.delta).join("");
    const done = parsed.find((event) => event.type === "done");

    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    expect(parsed.map((event) => event.type)).toEqual(expect.arrayContaining(["assistant_start", "assistant_delta", "recoverable_error", "state_update", "telemetry", "done"]));
    expect(deltas).toBe("Keep x = 2. Which original equation gives y?");
    expect(routeMocks.streamTutorChat).toHaveBeenCalledWith(expect.objectContaining({
      latestUserMessage: "Use x + y = 1, so 2 + y = 1.",
      images: [expect.objectContaining({ mimeType: "image/webp", data: imageBase64 })],
    }));
    expect(JSON.stringify(done.session)).not.toContain(imageBase64);
    expect(done.session.plan.verifiedFacts).toEqual(session.plan.verifiedFacts);
    expect(done.session.plan.sourceFacts).toEqual(session.plan.sourceFacts);
    expect(done.session.plan.lastVerifiedResult).toBe("x = 2");
    expect(done.session.messages.slice(-2).map((message: any) => message.role)).toEqual(["student", "tutor"]);
    expect(done.session.messages.at(-1).content).toBe(deltas);
    expect(done.result.telemetry.degraded).toBe(true);
    expect(verifySessionSignature(done.session, done.signature)).toBe(true);
  });

  it("applies successful state updates while preserving the streamed tutor text", async () => {
    const { POST } = await import("../app/api/tutor/turn/route");
    const session = withVerifiedX();
    const result = analysisResult(session);
    routeMocks.liveTurn.mockResolvedValueOnce(result);
    routeMocks.streamTutorChat.mockImplementationOnce(() => chunks("Good, x = 2 is verified. ", "What does that make y?"));

    const response = await POST(formRequest(session, "Use x + y = 1, so 2 + y = 1."));
    const parsed = await events(response);
    const done = parsed.find((event) => event.type === "done");

    expect(parsed.map((event) => event.type)).not.toContain("recoverable_error");
    expect(done.session.plan.lastVerifiedResult).toBe("x = 2; substituted into x + y = 1");
    expect(done.session.concepts[0].evidenceCount).toBe(1);
    expect(done.session.evidenceLedger).toHaveLength(1);
    expect(done.session.messages.at(-1).content).toBe("Good, x = 2 is verified. What does that make y?");
    expect(done.session.messages.at(-1).content).not.toContain("non-streamed analysis");
    expect(verifySessionSignature(done.session, done.signature)).toBe(true);
  });

  it("rejects unsupported document files before tutoring", async () => {
    const { POST } = await import("../app/api/tutor/turn/route");
    const session = withVerifiedX();
    const response = await POST(formRequest(session, "Please read this.", new File(["notes"], "notes.txt", { type: "text/plain" })));
    const payload = await response.json();

    expect(response.status).toBe(415);
    expect(payload.error).toMatch(/Only JPG, PNG, or WebP/);
    expect(routeMocks.streamTutorChat).not.toHaveBeenCalled();
    expect(routeMocks.liveTurn).not.toHaveBeenCalled();
  });
});
