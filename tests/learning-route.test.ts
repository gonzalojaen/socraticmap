import { describe, expect, it } from "vitest";
import { applyAnalysis } from "@/lib/mastery-engine";
import { sanitizeAnalysis, updateLearningPlan } from "@/lib/groq";
import { validateSessionShape } from "@/lib/session-security";
import { createTestSession } from "./fixtures";

describe("persistent reasoning route", () => {
  it("advances to the next step only after verified completion", () => {
    const session = createTestSession();
    const next = updateLearningPlan(session.plan, {
      currentStrategyId: "factorization",
      currentStepId: "recognize-structure",
      recommendedStrategyId: "factorization",
      recommendedStepId: "find-factor-pair",
      stepStatus: "completed",
      stepEvidence: "The learner recognized the factorable quadratic structure.",
      verifiedResult: "Factoring is a valid route.",
      sourceConflict: false,
    });

    expect(next.completedStepIds).toContain("recognize-structure");
    expect(next.activeStepId).toBe("find-factor-pair");
    expect(next.strategies[0].steps[0].status).toBe("completed");
    expect(next.strategies[0].steps[1].status).toBe("active");
  });

  it("does not advance when the learner conflicts with the source", () => {
    const session = createTestSession();
    const next = updateLearningPlan(session.plan, {
      currentStrategyId: "factorization",
      currentStepId: "recognize-structure",
      recommendedStrategyId: "factorization",
      recommendedStepId: "find-factor-pair",
      stepStatus: "completed",
      stepEvidence: "Learner restated a different equation.",
      verifiedResult: "",
      sourceConflict: true,
    });

    expect(next.completedStepIds).not.toContain("recognize-structure");
    expect(next.activeStrategyId).toBe("factorization");
    expect(next.activeStepId).toBe("recognize-structure");
    expect(next.strategies[0].steps[0].status).toBe("blocked");
    expect(next.strategies[0].steps[1].status).toBe("not_started");
    expect(next.lastVerifiedResult).toBe(session.plan.lastVerifiedResult);
  });

  it("creates conservative concept evidence when a plan step is verified but the model omitted assessments", () => {
    const session = createTestSession();
    const analysis = sanitizeAnalysis(session, {
      responseStatus: "correct",
      feedback: "Good.",
      currentStrategyId: "factorization",
      currentStepId: "recognize-structure",
      recommendedStrategyId: "factorization",
      recommendedStepId: "find-factor-pair",
      stepStatus: "completed",
      stepEvidence: "The learner identified the quadratic as factorable.",
      verifiedResult: "Factoring is a valid route.",
      sourceConflict: false,
      sourceConflictNote: "",
      assessments: [],
      misconception: null,
      helpReliance: "none",
      reasoningQuality: 0.8,
      solved: false,
      transferDemonstrated: false,
      pedagogicalSummary: "The first route step is complete.",
      recommendedTargetConceptId: null,
      recommendedObjective: "Find the factor pair.",
    });

    expect(analysis.assessments.length).toBeGreaterThan(0);
    expect(analysis.assessments[0].conceptId).toBe("quadratics");
    const updated = applyAnalysis(session.concepts, analysis);
    expect(updated.find((concept) => concept.id === "quadratics")!.mastery).toBeGreaterThan(
      session.concepts.find((concept) => concept.id === "quadratics")!.mastery,
    );
  });

  it("accumulates structured verified facts instead of replacing earlier progress", () => {
    const session = createTestSession();
    const first = updateLearningPlan(session.plan, {
      currentStrategyId: "factorization",
      currentStepId: "recognize-structure",
      recommendedStrategyId: "factorization",
      recommendedStepId: "find-factor-pair",
      stepStatus: "completed",
      stepEvidence: "The learner recognized the factorable quadratic structure.",
      verifiedResult: "Factoring is a valid route.",
      verifiedFacts: [{
        statement: "Factoring is a valid route.",
        kind: "strategy",
        confidence: 0.86,
        relatedConceptIds: ["quadratics"],
      }],
      sourceConflict: false,
    });

    const second = updateLearningPlan(first, {
      currentStrategyId: "factorization",
      currentStepId: "find-factor-pair",
      recommendedStrategyId: "factorization",
      recommendedStepId: "write-factors",
      stepStatus: "completed",
      stepEvidence: "The learner found a valid factor pair.",
      verifiedResult: "The factor pair is -2 and -3.",
      verifiedFacts: [{
        statement: "The factor pair is -2 and -3.",
        kind: "intermediate",
        confidence: 0.9,
        relatedConceptIds: ["factorization"],
      }],
      sourceConflict: false,
    });

    expect(second.verifiedFacts.map((fact) => fact.statement)).toEqual([
      "Factoring is a valid route.",
      "The factor pair is -2 and -3.",
    ]);
    expect(second.lastVerifiedResult).toContain("Factoring is a valid route.");
    expect(second.lastVerifiedResult).toContain("The factor pair is -2 and -3.");
  });

  it("persists verified facts observed on partial steps so evidence references stay valid", () => {
    const session = createTestSession();
    const next = updateLearningPlan(session.plan, {
      currentStrategyId: "factorization",
      currentStepId: "find-factor-pair",
      recommendedStrategyId: "factorization",
      recommendedStepId: "find-factor-pair",
      stepStatus: "partial",
      stepEvidence: "The learner found one useful factor-pair relationship.",
      verifiedResult: "",
      verifiedFacts: [{
        statement: "The learner identified one factor-pair constraint.",
        kind: "intermediate",
        confidence: 0.72,
        relatedConceptIds: ["factorization"],
      }],
      sourceConflict: false,
    });

    expect(next.completedStepIds).not.toContain("find-factor-pair");
    expect(next.activeStepId).toBe("find-factor-pair");
    expect(next.verifiedFacts[0]?.statement).toBe("The learner identified one factor-pair constraint.");

    const sessionWithLedger = {
      ...session,
      plan: next,
      referenceModel: {
        ...session.referenceModel,
        keyIntermediateFacts: next.verifiedFacts.map((fact) => fact.statement),
      },
      evidenceLedger: [{
        id: "partial-fact-evidence",
        conceptId: "factorization",
        conceptLabel: "Factorization",
        evidenceType: "partial" as const,
        confidence: 0.72,
        rationale: "The learner found one useful factor-pair relationship.",
        relatedStepId: "find-factor-pair",
        relatedFactId: next.verifiedFacts[0].id,
        helpReliance: "none" as const,
        createdAt: new Date().toISOString(),
      }],
    };
    expect(validateSessionShape(sessionWithLedger)).toBe(true);
  });
});
