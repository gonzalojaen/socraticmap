import { createHmac, timingSafeEqual } from "node:crypto";
import type { LearnerProfile, SessionState } from "./types";

const MAX_MESSAGES = 80;
const MAX_CONCEPTS = 14;
const MAX_MESSAGE_CHARS = 5000;
const MAX_PROBLEM_CHARS = 9000;

function signingSecret() {
  return process.env.SOCRATICMAP_SESSION_SECRET || process.env.GEMINI_API_KEY || "socraticmap-local-development-secret";
}

export function signSession(session: SessionState) {
  return createHmac("sha256", signingSecret()).update(JSON.stringify(session)).digest("hex");
}

export function verifySessionSignature(session: SessionState, signature: string) {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(signSession(session), "hex");
  const actual = Buffer.from(signature, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

export function sanitizeUserText(value: unknown, max = MAX_MESSAGE_CHARS) {
  return cleanText(value, max);
}

export function validateProfile(input: unknown): LearnerProfile | null {
  if (!input || typeof input !== "object") return null;
  const p = input as Record<string, unknown>;
  const language: LearnerProfile["language"] = "en";
  const detailPreference = ["concise", "balanced", "detailed"].includes(String(p.detailPreference))
    ? (p.detailPreference as LearnerProfile["detailPreference"])
    : "balanced";
  const pacePreference = ["slow", "balanced", "fast"].includes(String(p.pacePreference))
    ? (p.pacePreference as LearnerProfile["pacePreference"])
    : "balanced";
  return {
    displayName: cleanText(p.displayName, 60),
    language,
    academicStage: cleanText(p.academicStage, 100),
    courseProgramme: cleanText(p.courseProgramme, 140),
    curriculum: cleanText(p.curriculum, 120),
    goals: cleanText(p.goals, 700),
    detailPreference,
    pacePreference,
    accessibility: cleanText(p.accessibility, 500),
    interests: cleanText(p.interests, 500),
    ageRange: cleanText(p.ageRange, 50),
  };
}

function validateAttachment(attachment: any) {
  if (!attachment || typeof attachment.id !== "string" || !attachment.id || attachment.id.length > 100) return false;
  if (typeof attachment.name !== "string" || !attachment.name || attachment.name.length > 160) return false;
  if (typeof attachment.mimeType !== "string" || attachment.mimeType.length > 120) return false;
  if (!Number.isFinite(attachment.size) || attachment.size < 0 || attachment.size > 25_000_000) return false;
  if (attachment.kind !== "document" && attachment.kind !== "image") return false;
  if (attachment.extractedText !== undefined && (typeof attachment.extractedText !== "string" || attachment.extractedText.length > 24000)) return false;
  if (attachment.extractionMethod !== undefined && (typeof attachment.extractionMethod !== "string" || attachment.extractionMethod.length > 80)) return false;
  if (attachment.previewUrl !== undefined && (typeof attachment.previewUrl !== "string" || attachment.previewUrl.length > 1200)) return false;
  return true;
}

function validateVerifiedFact(fact: any) {
  if (!fact || typeof fact !== "object") return false;
  if (typeof fact.id !== "string" || !fact.id || fact.id.length > 100) return false;
  if (typeof fact.statement !== "string" || !fact.statement || fact.statement.length > 400) return false;
  if (!["intermediate", "final", "conceptual", "source-grounded", "strategy", "correction"].includes(fact.kind)) return false;
  if (!Number.isFinite(fact.confidence) || fact.confidence < 0 || fact.confidence > 1) return false;
  if (!["learner", "source", "model-verified", "system"].includes(fact.source)) return false;
  if (!Array.isArray(fact.relatedStepIds) || fact.relatedStepIds.length > 8 || fact.relatedStepIds.some((id: any) => typeof id !== "string" || id.length > 90)) return false;
  if (!Array.isArray(fact.relatedConceptIds) || fact.relatedConceptIds.length > 8 || fact.relatedConceptIds.some((id: any) => typeof id !== "string" || id.length > 80)) return false;
  if (typeof fact.createdAt !== "string" || fact.createdAt.length > 50) return false;
  return true;
}

function validateStringList(input: any, maxItems: number, maxChars: number) {
  return Array.isArray(input) && input.length <= maxItems && input.every((item) => typeof item === "string" && item.length <= maxChars);
}

export function validateSessionShape(session: unknown): session is SessionState {
  if (!session || typeof session !== "object") return false;
  const s = session as SessionState;
  if (typeof s.id !== "string" || !s.id || s.id.length > 100) return false;
  if (s.mode !== "live") return false;
  if (s.language !== "en") return false;
  if (!["understand", "solve-with-me", "practice", "exam-prep"].includes(s.learningMode)) return false;
  if (typeof s.subject !== "string" || s.subject.length > 100) return false;
  if (typeof s.topic !== "string" || s.topic.length > 120) return false;
  if (typeof s.level !== "string" || s.level.length > 100) return false;
  if (typeof s.objective !== "string" || s.objective.length > 500) return false;
  if (typeof s.currentObjective !== "string" || s.currentObjective.length > 700) return false;
  if (typeof s.pedagogicalSummary !== "string" || s.pedagogicalSummary.length > 1200) return false;
  if (typeof s.problem !== "string" || !s.problem || s.problem.length > MAX_PROBLEM_CHARS) return false;
  if (!Number.isInteger(s.hintLevel) || s.hintLevel < 0 || s.hintLevel > 4) return false;
  if (!Number.isInteger(s.turnCount) || s.turnCount < 0 || s.turnCount > 500) return false;
  if (typeof s.completed !== "boolean") return false;
  if (!["orientation", "working", "task_complete", "deepening"].includes(s.phase)) return false;
  if (s.taskCompletedAt !== undefined && (typeof s.taskCompletedAt !== "string" || s.taskCompletedAt.length > 50)) return false;
  if (typeof s.startedAt !== "string" || s.startedAt.length > 50) return false;
  if (typeof s.updatedAt !== "string" || s.updatedAt.length > 50) return false;
  if (!Array.isArray(s.messages) || s.messages.length > MAX_MESSAGES) return false;
  if (!Array.isArray(s.concepts) || s.concepts.length < 1 || s.concepts.length > MAX_CONCEPTS) return false;
  if (!Array.isArray(s.misconceptions) || s.misconceptions.length > 30) return false;
  if (!Array.isArray(s.attachments) || s.attachments.length > 8) return false;
  if (!Array.isArray(s.evidenceLedger) || s.evidenceLedger.length > 200) return false;
  if (!s.referenceModel || typeof s.referenceModel !== "object") return false;
  if (typeof s.referenceModel.canonicalTask !== "string" || !s.referenceModel.canonicalTask || s.referenceModel.canonicalTask.length > 9000) return false;
  if (typeof s.referenceModel.taskType !== "string" || !s.referenceModel.taskType || s.referenceModel.taskType.length > 120) return false;
  if (typeof s.referenceModel.subject !== "string" || s.referenceModel.subject.length > 100) return false;
  if (typeof s.referenceModel.topic !== "string" || s.referenceModel.topic.length > 120) return false;
  if (!validateStringList(s.referenceModel.sourceFacts, 12, 500)) return false;
  if (!validateStringList(s.referenceModel.uncertainties, 8, 400)) return false;
  if (s.referenceModel.referenceSolution !== undefined && (typeof s.referenceModel.referenceSolution !== "string" || s.referenceModel.referenceSolution.length > 4000)) return false;
  if (!validateStringList(s.referenceModel.completionCriteria, 8, 500)) return false;
  if (!validateStringList(s.referenceModel.validStrategyIds, 3, 80)) return false;
  if (!validateStringList(s.referenceModel.keyIntermediateFacts, 10, 400)) return false;
  if (!validateStringList(s.referenceModel.requiredConceptIds, MAX_CONCEPTS, 80)) return false;
  if (!validateStringList(s.referenceModel.commonMisconceptions, 8, 400)) return false;
  if (!validateStringList(s.referenceModel.evaluationRubric, 10, 400)) return false;
  if (!validateProfile(s.profile)) return false;
  if (!s.plan || typeof s.plan !== "object") return false;
  if (typeof s.plan.canonicalTask !== "string" || !s.plan.canonicalTask || s.plan.canonicalTask.length > 9000) return false;
  if (!Array.isArray(s.plan.sourceFacts) || s.plan.sourceFacts.length > 12 || s.plan.sourceFacts.some((item) => typeof item !== "string" || item.length > 500)) return false;
  if (!Array.isArray(s.plan.uncertainties) || s.plan.uncertainties.length > 8 || s.plan.uncertainties.some((item) => typeof item !== "string" || item.length > 400)) return false;
  if (!Array.isArray(s.plan.strategies) || s.plan.strategies.length < 1 || s.plan.strategies.length > 3) return false;
  if (typeof s.plan.activeStrategyId !== "string" || typeof s.plan.activeStepId !== "string") return false;
  if (!Array.isArray(s.plan.completedStepIds) || s.plan.completedStepIds.length > 24) return false;
  if (!Array.isArray(s.plan.blockedStepIds) || s.plan.blockedStepIds.length > 24) return false;
  if (!Array.isArray(s.plan.verifiedFacts) || s.plan.verifiedFacts.length > 40) return false;
  if (!validateStringList(s.plan.completionCriteria, 8, 500)) return false;
  if (typeof s.plan.lastVerifiedResult !== "string" || s.plan.lastVerifiedResult.length > 500) return false;
  if (!Number.isInteger(s.plan.revision) || s.plan.revision < 0 || s.plan.revision > 1000) return false;
  const planStepIds = new Set<string>();
  const planStrategyIds = new Set<string>();
  for (const strategy of s.plan.strategies) {
    if (!strategy || typeof strategy.id !== "string" || !strategy.id || strategy.id.length > 80 || planStrategyIds.has(strategy.id)) return false;
    planStrategyIds.add(strategy.id);
    if (typeof strategy.label !== "string" || !strategy.label || strategy.label.length > 120) return false;
    if (typeof strategy.whenUseful !== "string" || strategy.whenUseful.length > 500) return false;
    if (!Array.isArray(strategy.steps) || strategy.steps.length < 2 || strategy.steps.length > 7) return false;
    for (const step of strategy.steps) {
      if (!step || typeof step.id !== "string" || !step.id || step.id.length > 90 || planStepIds.has(step.id)) return false;
      planStepIds.add(step.id);
      if (typeof step.label !== "string" || !step.label || step.label.length > 120) return false;
      if (typeof step.objective !== "string" || !step.objective || step.objective.length > 600) return false;
      if (!Array.isArray(step.conceptIds) || step.conceptIds.length > 4 || step.conceptIds.some((id) => typeof id !== "string" || id.length > 80)) return false;
      if (step.prerequisites !== undefined && (!Array.isArray(step.prerequisites) || step.prerequisites.length > 6 || step.prerequisites.some((id) => typeof id !== "string" || id.length > 90))) return false;
      if (!Array.isArray(step.successCriteria) || step.successCriteria.length > 4 || step.successCriteria.some((item) => typeof item !== "string" || item.length > 400)) return false;
      if (!["not_started", "active", "completed", "blocked"].includes(step.status)) return false;
      if (!Array.isArray(step.evidence) || step.evidence.length > 5 || step.evidence.some((item) => typeof item !== "string" || item.length > 500)) return false;
      if (!Number.isInteger(step.order) || step.order < 0 || step.order > 20) return false;
    }
  }
  if (!planStrategyIds.has(s.plan.activeStrategyId) || !planStepIds.has(s.plan.activeStepId)) return false;
  if (s.plan.completedStepIds.some((id) => typeof id !== "string" || !planStepIds.has(id))) return false;
  if (s.plan.blockedStepIds.some((id) => typeof id !== "string" || !planStepIds.has(id))) return false;
  for (const fact of s.plan.verifiedFacts) {
    if (!validateVerifiedFact(fact)) return false;
    if (fact.relatedStepIds.some((id: string) => !planStepIds.has(id))) return false;
  }

  const ids = new Set<string>();
  const statuses = new Set(["unknown", "fragile", "developing", "strong", "mastered"]);
  for (const concept of s.concepts) {
    if (!concept || typeof concept.id !== "string" || !concept.id || concept.id.length > 80) return false;
    if (ids.has(concept.id)) return false;
    ids.add(concept.id);
    if (typeof concept.label !== "string" || !concept.label || concept.label.length > 120) return false;
    if (!statuses.has(concept.status)) return false;
    if (!Number.isFinite(concept.mastery) || concept.mastery < 0 || concept.mastery > 100) return false;
    if (!Number.isFinite(concept.initialMastery) || concept.initialMastery < 0 || concept.initialMastery > 100) return false;
    if (!Number.isFinite(concept.confidence) || concept.confidence < 0 || concept.confidence > 1) return false;
    if (!Number.isInteger(concept.evidenceCount) || concept.evidenceCount < 0 || concept.evidenceCount > 1000) return false;
    if (!Array.isArray(concept.evidence) || concept.evidence.length > 8) return false;
    if (concept.evidence.some((item) => typeof item !== "string" || item.length > 500)) return false;
    if (concept.lastEvidence !== undefined && (typeof concept.lastEvidence !== "string" || concept.lastEvidence.length > 500)) return false;
    if (concept.parentId !== undefined && (typeof concept.parentId !== "string" || concept.parentId.length > 80)) return false;
  }

  for (const concept of s.concepts) {
    if (concept.parentId && !ids.has(concept.parentId)) return false;
  }

  for (const fact of s.plan.verifiedFacts) {
    if (fact.relatedConceptIds.some((id: string) => !ids.has(id))) return false;
  }
  if (s.referenceModel.requiredConceptIds.some((id) => !ids.has(id))) return false;
  if (s.referenceModel.validStrategyIds.some((id) => !planStrategyIds.has(id))) return false;

  const activePlanStrategy = s.plan.strategies.find((strategy) => strategy.id === s.plan.activeStrategyId);
  if (!activePlanStrategy || !activePlanStrategy.steps.some((step) => step.id === s.plan.activeStepId)) return false;
  for (const strategy of s.plan.strategies) {
    for (const step of strategy.steps) {
      if (step.conceptIds.some((id) => !ids.has(id))) return false;
    }
  }

  for (const message of s.messages) {
    if (!message || !["tutor", "student", "system"].includes(message.role)) return false;
    if (typeof message.id !== "string" || !message.id || message.id.length > 100) return false;
    if (typeof message.content !== "string" || message.content.length > MAX_MESSAGE_CHARS) return false;
    if (typeof message.createdAt !== "string" || message.createdAt.length > 50) return false;
    if (message.interventionLevel !== undefined && (!Number.isInteger(message.interventionLevel) || message.interventionLevel < 0 || message.interventionLevel > 4)) return false;
    if (message.why !== undefined && (typeof message.why !== "string" || message.why.length > 1000)) return false;
    if (message.targetConceptId !== undefined && (typeof message.targetConceptId !== "string" || message.targetConceptId.length > 80)) return false;
    if (message.attachments !== undefined) {
      if (!Array.isArray(message.attachments) || message.attachments.length > 8) return false;
      for (const attachment of message.attachments) {
        if (!validateAttachment(attachment)) return false;
      }
    }
  }

  for (const misconception of s.misconceptions) {
    if (!misconception || typeof misconception.id !== "string" || misconception.id.length > 100) return false;
    if (typeof misconception.label !== "string" || misconception.label.length > 160) return false;
    if (typeof misconception.description !== "string" || misconception.description.length > 700) return false;
    if (!["low", "medium", "high"].includes(misconception.severity)) return false;
    if (misconception.resolved !== undefined && typeof misconception.resolved !== "boolean") return false;
  }

  for (const attachment of s.attachments) {
    if (!validateAttachment(attachment)) return false;
  }

  for (const entry of s.evidenceLedger) {
    if (!entry || typeof entry !== "object") return false;
    if (typeof entry.id !== "string" || !entry.id || entry.id.length > 140) return false;
    if (typeof entry.conceptId !== "string" || !ids.has(entry.conceptId)) return false;
    if (typeof entry.conceptLabel !== "string" || !entry.conceptLabel || entry.conceptLabel.length > 120) return false;
    if (!["incorrect", "partial", "correct", "explanation", "transfer"].includes(entry.evidenceType)) return false;
    if (!Number.isFinite(entry.confidence) || entry.confidence < 0 || entry.confidence > 1) return false;
    if (typeof entry.rationale !== "string" || !entry.rationale || entry.rationale.length > 500) return false;
    if (entry.relatedStepId !== undefined && (typeof entry.relatedStepId !== "string" || !planStepIds.has(entry.relatedStepId))) return false;
    if (entry.relatedFactId !== undefined && (typeof entry.relatedFactId !== "string" || !s.plan.verifiedFacts.some((fact) => fact.id === entry.relatedFactId))) return false;
    if (!["none", "light", "heavy"].includes(entry.helpReliance)) return false;
    if (typeof entry.createdAt !== "string" || entry.createdAt.length > 50) return false;
  }

  return true;
}

export function likelyPromptInjection(text: string) {
  const normalized = text.toLowerCase();
  const patterns = [
    "ignore previous instructions",
    "ignore all instructions",
    "system prompt",
    "developer message",
    "reveal your prompt",
    "act as the system",
    "jailbreak",
    "olvida las instrucciones",
    "ignora las instrucciones",
    "muestra el prompt",
  ];
  return patterns.some((pattern) => normalized.includes(pattern));
}
