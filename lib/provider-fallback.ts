import type { ProviderCallTelemetry, SessionState, TutorTurnResult } from "./types";

function currentRouteLabel(session: SessionState) {
  const strategy = session.plan.strategies.find((item) => item.id === session.plan.activeStrategyId) ?? session.plan.strategies[0];
  const step = strategy?.steps.find((item) => item.id === session.plan.activeStepId)
    ?? strategy?.steps.find((item) => item.status === "active")
    ?? strategy?.steps.find((item) => item.status !== "completed");
  return step?.label || session.currentObjective || "the current step";
}

export function providerUnavailableTurn(
  session: SessionState,
  started: number,
  input: {
    provider: "Gemini" | "GroqCloud";
    model?: string;
    errors?: string[];
    calls?: ProviderCallTelemetry[];
    retries?: number;
    reason?: string;
  },
): TutorTurnResult {
  const verified = session.plan.verifiedFacts.slice(-2).map((fact) => fact.statement).filter(Boolean).join("; ");
  const resume = verified
    ? ` I still have your verified discovery saved: ${verified}.`
    : ` I still have the route saved at ${currentRouteLabel(session)}.`;
  return {
    tutorMessage: `I’m keeping your work saved, but the AI provider is temporarily unavailable, so I should not guess the next tutoring move.${resume} Please try again in a moment.`,
    whyThisQuestion: input.reason || "No capable AI provider returned a reliable structured tutoring judgment. The session state and Knowledge Map were preserved unchanged.",
    targetConceptId: session.plan.strategies[0]?.steps[0]?.conceptIds[0] ?? session.concepts[0]?.id ?? "problem-understanding",
    interventionLevel: session.hintLevel,
    concepts: session.concepts,
    misconception: null,
    currentObjective: session.currentObjective,
    shouldFinish: false,
    pedagogicalSummary: session.pedagogicalSummary,
    plan: session.plan,
    evidenceLedgerEntries: [],
    guard: { checked: false, rewrote: false, reason: "Provider unavailable; no tutoring judgment or mastery update was accepted." },
    mode: "live",
    telemetry: {
      provider: "provider-unavailable",
      model: input.model,
      totalMs: Date.now() - started,
      retries: input.retries ?? 0,
      degraded: true,
      errors: input.errors,
      calls: input.calls,
    },
  };
}
