import type { AttachmentRef } from "./types";

const PLACEHOLDER_LABELS = new Set([
  "concept",
  "concept 1",
  "concept 2",
  "concept 3",
  "problem understanding",
  "method selection",
  "reasoning",
  "reasoning and explanation",
  "guided reasoning",
  "strategy",
  "strategy 1",
  "step",
  "step 1",
  "step 2",
  "step 3",
  "understand the task",
  "choose an approach",
  "apply the reasoning",
  "verify and explain",
  "learning task",
]);

const STOP_WORDS = new Set([
  "about", "after", "again", "against", "also", "before", "being", "both", "could", "does", "from", "have",
  "into", "learn", "learner", "material", "must", "need", "needs", "next", "only", "original", "part", "reason",
  "reasoning", "requested", "should", "source", "step", "task", "that", "their", "there", "this", "through",
  "useful", "using", "valid", "what", "when", "where", "which", "with", "would",
]);

function text(value: unknown) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalized(value: unknown) {
  return text(value).toLowerCase().replace(/[_-]+/g, " ");
}

function isPlaceholder(value: unknown) {
  const label = normalized(value);
  if (!label) return true;
  if (PLACEHOLDER_LABELS.has(label)) return true;
  if (/^(concept|strategy|step|phase|part|section)\s*\d+$/i.test(label)) return true;
  if (/^step\s+\d+\s*[:.-]?\s*$/.test(label)) return true;
  if (/^strategy\s+\d+\s*[:.-]?\s*$/.test(label)) return true;
  if (/establish the next justified part of the reasoning/i.test(label)) return true;
  if (/satisf(?:y|ies) the requested output or explanation/i.test(label)) return true;
  if (/valid route for this task/i.test(label)) return true;
  return false;
}

function tokens(value: string) {
  return new Set(
    value
      .toLowerCase()
      .match(/[a-z0-9][a-z0-9_-]*/g)
      ?.map((token) => token.replace(/[_-]+/g, ""))
      .filter((token) => token.length >= 4 && !STOP_WORDS.has(token)) ?? [],
  );
}

function overlapCount(candidate: string, sourceTokens: Set<string>) {
  let count = 0;
  for (const token of tokens(candidate)) {
    if (sourceTokens.has(token)) count += 1;
  }
  return count;
}

export function learningContextSourceText(input: {
  text: string;
  attachments: AttachmentRef[];
}) {
  return [
    input.text,
    ...input.attachments
      .map((attachment) => attachment.extractedText || "")
      .filter(Boolean),
  ].join("\n").slice(0, 18_000);
}

export function pedagogyQualityIssues(raw: any, sourceText: string) {
  const issues: string[] = [];
  const sourceTokens = tokens(sourceText);
  const concepts = Array.isArray(raw?.concepts) ? raw.concepts : [];
  const strategies = Array.isArray(raw?.strategies) ? raw.strategies : [];
  const sourceFacts = Array.isArray(raw?.source_facts) ? raw.source_facts.map(text).filter(Boolean) : [];
  const completionCriteria = Array.isArray(raw?.completion_criteria) ? raw.completion_criteria.map(text).filter(Boolean) : [];

  if (isPlaceholder(raw?.subject)) issues.push("subject is generic");
  if (isPlaceholder(raw?.topic)) issues.push("topic is generic");
  if (isPlaceholder(raw?.objective)) issues.push("objective is generic");
  if (concepts.length < 4) issues.push("fewer than four traceable concepts");
  if (!sourceFacts.length && sourceTokens.size >= 3) issues.push("no stable source facts extracted");
  if (!completionCriteria.length || completionCriteria.some(isPlaceholder)) issues.push("completion criteria are missing or generic");

  const genericConceptLabels = concepts
    .map((item: any) => text(item?.label))
    .filter((label: string) => isPlaceholder(label));
  if (genericConceptLabels.length) issues.push(`generic concept labels: ${genericConceptLabels.slice(0, 3).join(", ")}`);

  const conceptText = concepts.map((item: any) => `${item?.label || ""} ${item?.id || ""}`).join(" ");
  if (sourceTokens.size >= 4 && overlapCount(conceptText, sourceTokens) < 1) {
    issues.push("concept graph does not reflect source-specific vocabulary");
  }

  if (!strategies.length) issues.push("no reasoning strategy produced");
  const firstStrategy = strategies[0];
  if (firstStrategy && isPlaceholder(firstStrategy.label)) issues.push("primary strategy label is generic");
  const firstSteps = Array.isArray(firstStrategy?.steps) ? firstStrategy.steps : [];
  if (firstStrategy && firstSteps.length < 2) issues.push("primary strategy has fewer than two steps");

  firstSteps.forEach((step: any, index: number) => {
    if (isPlaceholder(step?.label)) issues.push(`step ${index + 1} label is generic`);
    if (isPlaceholder(step?.objective)) issues.push(`step ${index + 1} objective is generic`);
    const criteria = Array.isArray(step?.success_criteria) ? step.success_criteria.map(text).filter(Boolean) : [];
    if (!criteria.length || criteria.every(isPlaceholder)) issues.push(`step ${index + 1} success criteria are missing or generic`);
  });

  const routeText = strategies
    .map((strategy: any) => `${strategy?.label || ""} ${strategy?.when_useful || ""} ${(strategy?.steps ?? []).map((step: any) => `${step?.label || ""} ${step?.objective || ""}`).join(" ")}`)
    .join(" ");
  if (sourceTokens.size >= 4 && overlapCount(routeText, sourceTokens) < 1) {
    issues.push("reasoning route does not reflect source-specific vocabulary");
  }

  return [...new Set(issues)].slice(0, 10);
}

export function assertPedagogyQuality(raw: any, sourceText: string) {
  const issues = pedagogyQualityIssues(raw, sourceText);
  if (issues.length) {
    throw new Error(`Learning context was too generic or incomplete: ${issues.join("; ")}`);
  }
}

export function buildLearningContextRepairPrompt(originalPrompt: string, raw: any, issues: string[]) {
  const previous = JSON.stringify(raw ?? {}).slice(0, 7_000);
  return `${originalPrompt}

PLAN REPAIR REQUIRED
The previous structured draft failed these production quality checks:
${issues.map((issue) => `- ${issue}`).join("\n")}

Regenerate the FULL JSON object from the original learner/source data. Requirements:
- Do not reuse generic labels such as "Problem understanding", "Method selection", "Reasoning and explanation", "Strategy 1", or "Step 1".
- Concepts, route labels, step objectives, success criteria, completion criteria, source facts, and rubric entries must be task-specific.
- The route must contain only steps needed to complete the original task; optional transfer or review belongs after completion.
- Keep the opening as orientation: identify the task type briefly, then ask how the learner would approach it.

Previous failed draft, for contrast only:
${previous}`;
}
