import { masteryStatus } from "./mastery-engine";
import type {
  AttachmentRef,
  ConceptState,
  Language,
  LearnerProfile,
  LearningMode,
  LearningPlan,
  ReferenceModel,
  SessionState,
} from "./types";

export const defaultProfile: LearnerProfile = {
  displayName: "",
  language: "en",
  academicStage: "High school",
  courseProgramme: "",
  curriculum: "",
  goals: "",
  detailPreference: "balanced",
  pacePreference: "balanced",
  accessibility: "",
  interests: "",
  ageRange: "",
};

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

export const genericConcepts: ConceptState[] = [
  concept({ id: "problem-understanding", label: "Problem understanding" }),
  concept({ id: "method-selection", label: "Method selection", parentId: "problem-understanding" }),
  concept({ id: "reasoning", label: "Reasoning and explanation", parentId: "method-selection" }),
];

function sourceFactsFromProblem(problem: string) {
  const seen = new Set<string>();
  return problem
    .split(/\r?\n|(?<=[.;:!?])\s+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 3 && line.length <= 260)
    .filter((line) => !/^source material$/i.test(line) && !/^transcription:?$/i.test(line))
    .filter((line) => {
      const key = line.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 12);
}

function genericPlan(problem: string, concepts: ConceptState[]): LearningPlan {
  const conceptIds = concepts.slice(0, 3).map((item) => item.id);
  const sourceFacts = sourceFactsFromProblem(problem);
  return {
    canonicalTask: problem,
    sourceFacts,
    uncertainties: [],
    strategies: [
      {
        id: "guided-reasoning",
        label: "Guided reasoning",
        whenUseful: "Use when the learner wants to understand the task step by step.",
        steps: [
          { id: "understand-task", label: "Understand the task", objective: "Identify what is given and what must be found or explained.", conceptIds: conceptIds.slice(0, 1), successCriteria: ["The learner identifies the goal and relevant givens."], status: "active", evidence: [], order: 0 },
          { id: "choose-approach", label: "Choose an approach", objective: "Select a defensible method or line of reasoning.", conceptIds: conceptIds.slice(1, 2), successCriteria: ["The learner selects and justifies a suitable approach."], status: "not_started", evidence: [], order: 1 },
          { id: "apply-reasoning", label: "Apply the reasoning", objective: "Carry out the next justified reasoning steps without skipping dependencies.", conceptIds: conceptIds.slice(2, 3), successCriteria: ["The learner applies the chosen approach correctly."], status: "not_started", evidence: [], order: 2 },
          { id: "verify-result", label: "Verify and explain", objective: "Check the result or explanation against the original task.", conceptIds: conceptIds.slice(0, 3), successCriteria: ["The learner verifies the result and can explain why it is valid."], status: "not_started", evidence: [], order: 3 },
        ],
      },
    ],
    activeStrategyId: "guided-reasoning",
    activeStepId: "understand-task",
    completedStepIds: [],
    blockedStepIds: [],
    verifiedFacts: [],
    completionCriteria: ["The learner has addressed the requested task with source-grounded reasoning."],
    lastVerifiedResult: "",
    revision: 0,
  };
}

export function cloneConcepts(concepts: ConceptState[]) {
  return concepts.map((item) => ({ ...item, evidence: [...item.evidence] }));
}

export function referenceModelFromPlan(input: {
  subject: string;
  topic: string;
  problem: string;
  objective: string;
  concepts: ConceptState[];
  plan: LearningPlan;
  taskType?: string;
  referenceSolution?: string;
  commonMisconceptions?: string[];
  evaluationRubric?: string[];
}): ReferenceModel {
  return {
    canonicalTask: input.plan.canonicalTask || input.problem,
    taskType: input.taskType || "educational-task",
    subject: input.subject,
    topic: input.topic,
    sourceFacts: [...input.plan.sourceFacts],
    uncertainties: [...input.plan.uncertainties],
    referenceSolution: input.referenceSolution,
    completionCriteria: input.plan.completionCriteria.length
      ? [...input.plan.completionCriteria]
      : [input.objective],
    validStrategyIds: input.plan.strategies.map((strategy) => strategy.id),
    keyIntermediateFacts: input.plan.verifiedFacts.map((fact) => fact.statement),
    requiredConceptIds: input.concepts.map((item) => item.id),
    commonMisconceptions: input.commonMisconceptions ?? [],
    evaluationRubric: input.evaluationRubric ?? [
      "The learner uses authoritative source facts.",
      "The learner demonstrates the active reasoning step.",
      "The learner reaches the requested output or explanation.",
    ],
  };
}

export function createSession(input: {
  subject: string;
  topic: string;
  level: string;
  objective: string;
  language: Language;
  problem: string;
  learningMode: LearningMode;
  mode?: "live";
  profile?: LearnerProfile;
  attachments?: AttachmentRef[];
  concepts?: ConceptState[];
  opening?: string;
  pedagogicalSummary?: string;
  plan?: LearningPlan;
  referenceModel?: ReferenceModel;
}): SessionState {
  const now = new Date().toISOString();
  const profile = { ...defaultProfile, ...(input.profile ?? {}), language: input.language };
  const concepts = cloneConcepts(input.concepts ?? genericConcepts);
  const plan = input.plan ?? genericPlan(input.problem, concepts);
  const referenceModel = input.referenceModel ?? referenceModelFromPlan({
    subject: input.subject,
    topic: input.topic,
    problem: input.problem,
    objective: input.objective,
    concepts,
    plan,
  });
  const opening = input.opening ?? "Tell me how you would start. I will adapt the next question or hint to your reasoning.";

  return {
    id: crypto.randomUUID(),
    subject: input.subject,
    topic: input.topic,
    level: input.level,
    objective: input.objective,
    language: input.language,
    problem: input.problem,
    learningMode: input.learningMode,
    mode: "live",
    messages: [
      {
        id: crypto.randomUUID(),
        role: "tutor",
        content: opening,
        createdAt: now,
        why: "I need a baseline of your strategy before deciding which prompt, hint, or explanation will help most.",
        targetConceptId: concepts[0]?.id ?? "problem-understanding",
        interventionLevel: 0,
      },
    ],
    concepts,
    misconceptions: [],
    currentObjective: `Understand how the learner would approach ${input.topic} before guiding the first concrete step.`,
    hintLevel: 0,
    turnCount: 0,
    startedAt: now,
    updatedAt: now,
    completed: false,
    phase: "orientation",
    taskCompletedAt: undefined,
    pedagogicalSummary: input.pedagogicalSummary ?? "No diagnostic evidence yet.",
    profile,
    attachments: input.attachments ?? [],
    plan,
    referenceModel,
    evidenceLedger: [],
  };
}
