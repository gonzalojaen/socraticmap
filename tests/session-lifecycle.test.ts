import { describe, expect, it } from "vitest";
import { contextualOpening, coreTaskComplete, nextPhase, routeProgress } from "../lib/session-lifecycle";
import type { LearningPlan } from "../lib/types";

function plan(statuses: Array<"not_started" | "active" | "completed" | "blocked">): LearningPlan {
  return {
    canonicalTask: "Solve the system",
    sourceFacts: [],
    uncertainties: [],
    strategies: [{
      id: "elimination",
      label: "Elimination",
      whenUseful: "Useful here",
      steps: statuses.map((status, index) => ({
        id: `s${index}`,
        label: `Step ${index}`,
        objective: "Do the next step",
        conceptIds: ["linear"],
        successCriteria: ["correct"],
        status,
        evidence: [],
        order: index,
      })),
    }],
    activeStrategyId: "elimination",
    activeStepId: "s0",
    completedStepIds: [],
    blockedStepIds: [],
    verifiedFacts: [],
    completionCriteria: ["All route steps are complete."],
    lastVerifiedResult: "",
    revision: 0,
  };
}

describe("session lifecycle", () => {
  it("uses a context-aware opening instead of the old generic wording", () => {
    const opening = contextualOpening({
      subject: "Mathematics",
      topic: "simultaneous linear equations",
      objective: "Find x and y using a valid method.",
      candidate: "What do you notice first in the material, and what part feels most uncertain?",
    });
    expect(opening).toContain("simultaneous linear equations");
    expect(opening).toContain("how would you approach it");
  });

  it("marks the core task complete when the route is complete or the final result is verified", () => {
    expect(coreTaskComplete(plan(["completed", "completed"]), false)).toBe(true);
    expect(coreTaskComplete(plan(["completed", "active"]), true)).toBe(true);
    expect(coreTaskComplete(plan(["completed", "active"]), false)).toBe(false);
  });

  it("moves orientation into working after the first real turn", () => {
    expect(nextPhase("orientation", false)).toBe("working");
    expect(routeProgress(plan(["completed", "active", "not_started"])) .percent).toBe(33);
  });
});
