import { describe, expect, it } from "vitest";
import { applyAnalysis, choosePedagogicalMove, masteryStatus } from "@/lib/mastery-engine";
import type { ConceptState, StudentTurnAnalysis } from "@/lib/types";

const concept: ConceptState = {
  id: "factorization",
  label: "Factorization",
  mastery: 30,
  initialMastery: 30,
  status: "fragile",
  evidence: [],
  confidence: 0.4,
  evidenceCount: 0,
};

function analysis(overrides: Partial<StudentTurnAnalysis> = {}): StudentTurnAnalysis {
  return {
    responseStatus: "unclear",
    feedback: "",
    stepStatus: "not_yet",
    stepEvidence: "",
    verifiedResult: "",
    verifiedFacts: [],
    sourceConflict: false,
    sourceConflictNote: "",
    assessments: [],
    misconception: null,
    helpReliance: "none",
    reasoningQuality: 0.8,
    confidence: 0.8,
    solved: false,
    transferDemonstrated: false,
    pedagogicalSummary: "Test summary.",
    ...overrides,
  };
}

it("maps mastery into interpretable statuses", () => {
  expect(masteryStatus(0)).toBe("unknown");
  expect(masteryStatus(20)).toBe("fragile");
  expect(masteryStatus(50)).toBe("developing");
  expect(masteryStatus(75)).toBe("strong");
  expect(masteryStatus(90)).toBe("mastered");
});

describe("evidence-based mastery updates", () => {
  it("increases mastery for independent explanations", () => {
    const result = analysis({
      assessments: [{
        conceptId: "factorization",
        label: "Factorization",
        evidenceType: "explanation",
        confidence: 0.9,
        rationale: "Explained why the chosen factors match both coefficients.",
      }],
      reasoningQuality: 0.9,
    });
    const [updated] = applyAnalysis([concept], result);
    expect(updated.mastery).toBeGreaterThan(concept.mastery);
    expect(updated.evidence[0]).toContain("Explained why");
    expect(updated.evidenceCount).toBe(1);
  });

  it("discounts positive evidence when heavy help was required", () => {
    const base = analysis({
      assessments: [{
        conceptId: "factorization",
        label: "Factorization",
        evidenceType: "correct",
        confidence: 1,
        rationale: "Found the factor pair.",
      }],
      helpReliance: "none",
      reasoningQuality: 1,
    });
    const independent = applyAnalysis([concept], base)[0].mastery;
    const helped = applyAnalysis([concept], { ...base, helpReliance: "heavy" })[0].mastery;
    expect(independent).toBeGreaterThan(helped);
  });

  it("does not soften incorrect evidence when heavy help was needed", () => {
    const base = analysis({
      assessments: [{
        conceptId: "factorization",
        label: "Factorization",
        evidenceType: "incorrect",
        confidence: 1,
        rationale: "Used an incompatible rule.",
      }],
      reasoningQuality: 1,
    });
    const independent = applyAnalysis([concept], { ...base, helpReliance: "none" })[0].mastery;
    const helped = applyAnalysis([concept], { ...base, helpReliance: "heavy" })[0].mastery;
    expect(helped).toBeLessThanOrEqual(independent);
  });

  it("ignores concept IDs that are not in the established map", () => {
    const result = analysis({
      assessments: [{
        conceptId: "invented-concept",
        label: "Invented concept",
        evidenceType: "correct",
        confidence: 1,
        rationale: "Should be ignored.",
      }],
    });
    const updated = applyAnalysis([concept], result);
    expect(updated).toHaveLength(1);
    expect(updated[0].id).toBe("factorization");
  });
});

describe("pedagogical policy", () => {
  it("targets the weakest evidenced concept", () => {
    const concepts: ConceptState[] = [
      { ...concept, id: "factorization", mastery: 70, evidenceCount: 1 },
      { ...concept, id: "zero-product", label: "Zero product", mastery: 20, evidenceCount: 1 },
    ];
    const result = analysis({
      assessments: [
        { conceptId: "factorization", label: "Factorization", evidenceType: "correct", confidence: 0.8, rationale: "Correct." },
        { conceptId: "zero-product", label: "Zero product", evidenceType: "partial", confidence: 0.8, rationale: "Partial." },
      ],
    });
    expect(choosePedagogicalMove(concepts, result).targetConceptId).toBe("zero-product");
  });
});
