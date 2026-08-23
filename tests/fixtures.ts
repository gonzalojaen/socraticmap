import { createSession, defaultProfile } from "@/lib/initial-state";
import { masteryStatus } from "@/lib/mastery-engine";
import type { ConceptState, LearnerProfile, LearningPlan, SessionState } from "@/lib/types";

const quadraticProblem = "Solve x^2 - 5x + 6 = 0 and explain your reasoning.";

function concept(input: {
  id: string;
  label: string;
  mastery?: number;
  parentId?: string;
  confidence?: number;
  evidence?: string[];
}): ConceptState {
  const mastery = input.mastery ?? 0;
  const evidence = input.evidence ?? [];
  return {
    id: input.id,
    label: input.label,
    mastery,
    initialMastery: mastery,
    status: masteryStatus(mastery),
    parentId: input.parentId,
    evidence,
    confidence: input.confidence ?? 0.08,
    evidenceCount: evidence.length,
    lastEvidence: evidence.at(0),
  };
}

export const quadraticConcepts: ConceptState[] = [
  concept({ id: "quadratics", label: "Quadratic structure", mastery: 0 }),
  concept({ id: "factorization", label: "Factorization", mastery: 0, parentId: "quadratics" }),
  concept({ id: "zero-product", label: "Zero-product property", mastery: 0, parentId: "factorization" }),
  concept({ id: "roots", label: "Roots", mastery: 0, parentId: "zero-product" }),
];

export function quadraticPlan(): LearningPlan {
  return {
    canonicalTask: quadraticProblem,
    sourceFacts: ["The expression is x^2 - 5x + 6 = 0."],
    uncertainties: [],
    strategies: [
      {
        id: "factorization",
        label: "Factorization",
        whenUseful: "Use when the quadratic factors cleanly into two binomials.",
        steps: [
          { id: "recognize-structure", label: "Recognize the structure", objective: "Recognize a factorable quadratic and connect coefficients to factor pairs.", conceptIds: ["quadratics"], successCriteria: ["Learner recognizes the quadratic structure."], status: "active", evidence: [], order: 0 },
          { id: "find-factor-pair", label: "Find a factor pair", objective: "Identify two values whose product and sum match the required coefficients.", conceptIds: ["factorization"], successCriteria: ["Learner identifies a valid factor pair and explains the product/sum relationship."], status: "not_started", evidence: [], order: 1 },
          { id: "write-factors", label: "Write the factors", objective: "Express the quadratic as a product of two factors.", conceptIds: ["factorization"], successCriteria: ["Learner writes the correct factored form."], status: "not_started", evidence: [], order: 2 },
          { id: "apply-zero-product", label: "Use zero-product reasoning", objective: "Connect a zero product to the possible roots.", conceptIds: ["zero-product", "roots"], successCriteria: ["Learner explains why a factor must be zero and derives roots."], status: "not_started", evidence: [], order: 3 },
        ],
      },
    ],
    activeStrategyId: "factorization",
    activeStepId: "recognize-structure",
    completedStepIds: [],
    blockedStepIds: [],
    verifiedFacts: [],
    completionCriteria: ["The learner derives the roots and explains the zero-product reasoning."],
    lastVerifiedResult: "",
    revision: 0,
  };
}

export function createTestSession(profile?: LearnerProfile): SessionState {
  return createSession({
    subject: "Mathematics",
    topic: "Factoring quadratics",
    level: "High school",
    objective: "Understand how factorization connects a quadratic to its roots.",
    language: "en",
    problem: quadraticProblem,
    learningMode: "solve-with-me",
    profile: profile ?? { ...defaultProfile, language: "en" },
    concepts: quadraticConcepts,
    opening: "What would you try first to solve x^2 - 5x + 6 = 0, and why?",
    pedagogicalSummary: "Test fixture starts from a predefined quadratic route.",
    plan: quadraticPlan(),
  });
}
