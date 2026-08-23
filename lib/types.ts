export type Language = "en" | "es";
export type MasteryStatus = "unknown" | "fragile" | "developing" | "strong" | "mastered";
export type EvidenceType = "incorrect" | "partial" | "correct" | "explanation" | "transfer";
export type HelpReliance = "none" | "light" | "heavy";
export type LearningMode = "understand" | "solve-with-me" | "practice" | "exam-prep";
export type StepStatus = "not_started" | "active" | "completed" | "blocked";
export type SessionPhase = "orientation" | "working" | "task_complete" | "deepening";
export type VerifiedFactKind = "intermediate" | "final" | "conceptual" | "source-grounded" | "strategy" | "correction";
export type VerifiedFactSource = "learner" | "source" | "model-verified" | "system";

export interface ReasoningStep {
  id: string;
  label: string;
  objective: string;
  conceptIds: string[];
  prerequisites?: string[];
  successCriteria: string[];
  status: StepStatus;
  evidence: string[];
  order: number;
}

export interface ReasoningStrategy {
  id: string;
  label: string;
  whenUseful: string;
  steps: ReasoningStep[];
}

export interface VerifiedFact {
  id: string;
  statement: string;
  kind: VerifiedFactKind;
  confidence: number;
  source: VerifiedFactSource;
  relatedStepIds: string[];
  relatedConceptIds: string[];
  createdAt: string;
}

export interface ReferenceModel {
  canonicalTask: string;
  taskType: string;
  subject: string;
  topic: string;
  sourceFacts: string[];
  uncertainties: string[];
  referenceSolution?: string;
  completionCriteria: string[];
  validStrategyIds: string[];
  keyIntermediateFacts: string[];
  requiredConceptIds: string[];
  commonMisconceptions: string[];
  evaluationRubric: string[];
}

export interface LearningPlan {
  canonicalTask: string;
  sourceFacts: string[];
  uncertainties: string[];
  strategies: ReasoningStrategy[];
  activeStrategyId: string;
  activeStepId: string;
  completedStepIds: string[];
  blockedStepIds: string[];
  verifiedFacts: VerifiedFact[];
  completionCriteria: string[];
  lastVerifiedResult: string;
  revision: number;
}

export interface ConceptState {
  id: string;
  label: string;
  mastery: number;
  initialMastery: number;
  status: MasteryStatus;
  parentId?: string;
  evidence: string[];
  lastEvidence?: string;
  confidence: number;
  evidenceCount: number;
}

export interface EvidenceLedgerEntry {
  id: string;
  conceptId: string;
  conceptLabel: string;
  evidenceType: EvidenceType;
  confidence: number;
  rationale: string;
  relatedStepId?: string;
  relatedFactId?: string;
  helpReliance: HelpReliance;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: "tutor" | "student" | "system";
  content: string;
  createdAt: string;
  why?: string;
  targetConceptId?: string;
  interventionLevel?: number;
  attachments?: AttachmentRef[];
}

export interface Misconception {
  id: string;
  label: string;
  description: string;
  severity: "low" | "medium" | "high";
  resolved?: boolean;
}

export interface LearnerProfile {
  displayName: string;
  language: Language;
  academicStage: string;
  curriculum: string;
  goals: string;
  detailPreference: "concise" | "balanced" | "detailed";
  pacePreference: "slow" | "balanced" | "fast";
  accessibility: string;
  interests: string;
  ageRange: string;
}

export interface AttachmentRef {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: "document" | "image";
  extractedText?: string;
  extractionMethod?: string;
  previewUrl?: string;
}

export interface SessionState {
  id: string;
  subject: string;
  topic: string;
  level: string;
  objective: string;
  language: Language;
  problem: string;
  learningMode: LearningMode;
  mode: "live";
  messages: ChatMessage[];
  concepts: ConceptState[];
  misconceptions: Misconception[];
  currentObjective: string;
  hintLevel: number;
  turnCount: number;
  startedAt: string;
  updatedAt: string;
  completed: boolean;
  phase: SessionPhase;
  taskCompletedAt?: string;
  pedagogicalSummary: string;
  profile: LearnerProfile;
  attachments: AttachmentRef[];
  plan: LearningPlan;
  referenceModel: ReferenceModel;
  evidenceLedger: EvidenceLedgerEntry[];
}

export interface ConceptAssessment {
  conceptId: string;
  label: string;
  parentId?: string;
  evidenceType: EvidenceType;
  confidence: number;
  rationale: string;
}

export interface StudentTurnAnalysis {
  responseStatus: "correct" | "partially_correct" | "incorrect" | "unclear" | "irrelevant";
  feedback: string;
  stepStatus: "completed" | "partial" | "not_yet" | "blocked";
  currentStrategyId?: string;
  currentStepId?: string;
  recommendedStrategyId?: string;
  recommendedStepId?: string;
  stepEvidence: string;
  verifiedResult: string;
  verifiedFacts: VerifiedFact[];
  sourceConflict: boolean;
  sourceConflictNote: string;
  assessments: ConceptAssessment[];
  misconception: Misconception | null;
  helpReliance: HelpReliance;
  reasoningQuality: number;
  confidence: number;
  solved: boolean;
  transferDemonstrated: boolean;
  pedagogicalSummary: string;
  recommendedTargetConceptId?: string;
  recommendedObjective?: string;
}

export interface PedagogicalDecision {
  targetConceptId: string;
  targetLabel: string;
  objective: string;
  interventionLevel: number;
  reason: string;
  transferReady: boolean;
}

export interface ProviderCallTelemetry {
  provider?: "Gemini" | "GroqCloud";
  operation: string;
  model: string;
  thinkingLevel?: "low" | "medium" | "high";
  status: "success" | "error";
  inputTokens?: number;
  cachedTokens?: number;
  cacheHitRatio?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  promptTokenEstimate: number;
  apiLatencyMs: number;
  retryAfterMs?: number;
  rateLimitRemainingTokens?: number;
  retryNumber: number;
  fallbackReason?: string;
  errorCategory?: string;
}

export interface TutorTelemetry {
  provider: "Gemini" | "GroqCloud" | "provider-unavailable" | "local-fallback";
  model?: string;
  analysisMs?: number;
  tutorMs?: number;
  guardMs?: number;
  totalMs: number;
  retries: number;
  degraded?: boolean;
  errors?: string[];
  calls?: ProviderCallTelemetry[];
}

export interface TutorTurnResult {
  tutorMessage: string;
  whyThisQuestion: string;
  targetConceptId: string;
  interventionLevel: number;
  concepts: ConceptState[];
  misconception: Misconception | null;
  currentObjective: string;
  shouldFinish: boolean;
  pedagogicalSummary: string;
  plan: LearningPlan;
  evidenceLedgerEntries: EvidenceLedgerEntry[];
  guard: {
    checked: boolean;
    rewrote: boolean;
    reason?: string;
  };
  mode: "live";
  telemetry: TutorTelemetry;
}

export interface SignedSessionPayload {
  session: SessionState;
  signature: string;
}
