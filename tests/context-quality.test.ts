import { describe, expect, it } from "vitest";
import { assertPedagogyQuality, pedagogyQualityIssues } from "@/lib/context-quality";

function validBiologyContext() {
  return {
    subject: "Biology",
    topic: "natural selection and antibiotic resistance",
    task_type: "conceptual-explanation",
    level: "High school",
    objective: "Explain how antibiotic selection pressure changes the frequency of resistant bacteria.",
    normalized_problem: "Explain why bacterial populations can become antibiotic resistant over generations.",
    material_summary: "The source asks for a conceptual explanation of antibiotic resistance.",
    source_facts: [
      "Some bacteria have heritable variation in antibiotic resistance.",
      "Antibiotics create selection pressure by killing susceptible bacteria.",
      "Resistant survivors reproduce and pass resistance traits on.",
    ],
    uncertainties: [],
    reference_solution: "A strong answer connects inherited variation, selection pressure, differential survival, reproduction, and increased resistance frequency without saying individuals choose to adapt.",
    completion_criteria: [
      "The learner explains variation, selection pressure, survival, reproduction, and trait frequency change in the bacterial population.",
    ],
    key_intermediate_facts: ["Antibiotics select among existing variation.", "Resistant bacteria leave more offspring."],
    common_misconceptions: ["Individual bacteria become resistant because they need to survive."],
    evaluation_rubric: ["Uses population-level reasoning.", "Connects survival to reproduction."],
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
        when_useful: "Use when the task asks why resistance becomes more common in a bacterial population.",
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
            objective: "Explain that antibiotics kill susceptible bacteria more often than resistant ones.",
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

describe("learning context quality gates", () => {
  it("rejects placeholder route and map labels", () => {
    const generic = {
      subject: "Study",
      topic: "Learning task",
      objective: "Reason through the task step by step.",
      source_facts: [],
      completion_criteria: ["The learner satisfies the requested output or explanation."],
      concepts: [
        { id: "problem-understanding", label: "Problem understanding" },
        { id: "method-selection", label: "Method selection" },
        { id: "reasoning", label: "Reasoning and explanation" },
        { id: "concept-4", label: "Concept 4" },
      ],
      strategies: [
        {
          id: "strategy-1",
          label: "Strategy 1",
          when_useful: "A valid route for this task.",
          steps: [
            { id: "step-1", label: "Step 1", objective: "Establish the next justified part of the reasoning.", success_criteria: [] },
            { id: "step-2", label: "Step 2", objective: "Continue the reasoning.", success_criteria: [] },
          ],
        },
      ],
    };

    const issues = pedagogyQualityIssues(generic, "Explain natural selection in antibiotic resistance.");

    expect(issues.join(" ")).toMatch(/generic concept labels|primary strategy label|step 1 label/i);
    expect(() => assertPedagogyQuality(generic, "Explain natural selection in antibiotic resistance.")).toThrow(/too generic/i);
  });

  it("accepts a task-specific conceptual route and map", () => {
    expect(pedagogyQualityIssues(
      validBiologyContext(),
      "Explain why bacterial populations can become antibiotic resistant through natural selection.",
    )).toEqual([]);
  });
});
