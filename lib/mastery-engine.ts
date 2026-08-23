import type {
  ConceptAssessment,
  ConceptState,
  HelpReliance,
  MasteryStatus,
  PedagogicalDecision,
  StudentTurnAnalysis,
} from "./types";

export function clamp(value: number, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value));
}

export function masteryStatus(mastery: number): MasteryStatus {
  if (mastery <= 5) return "unknown";
  if (mastery < 35) return "fragile";
  if (mastery < 65) return "developing";
  if (mastery < 85) return "strong";
  return "mastered";
}

function evidenceBase(type: ConceptAssessment["evidenceType"]) {
  switch (type) {
    case "incorrect":
      return -9;
    case "partial":
      return 6;
    case "correct":
      return 12;
    case "explanation":
      return 16;
    case "transfer":
      return 22;
  }
}

function helpMultiplier(help: HelpReliance, evidenceType: ConceptAssessment["evidenceType"]) {
  // Help should reduce how much positive evidence moves an estimate. For incorrect
  // reasoning, heavy help should not soften the negative evidence; if anything it
  // makes the observation slightly more informative.
  if (evidenceType === "incorrect") {
    if (help === "heavy") return 1.15;
    if (help === "light") return 1.05;
    return 1;
  }
  if (help === "heavy") return 0.45;
  if (help === "light") return 0.72;
  return 1;
}

export function applyAnalysis(
  current: ConceptState[],
  analysis: StudentTurnAnalysis,
): ConceptState[] {
  const next = new Map(current.map((concept) => [concept.id, { ...concept, evidence: [...concept.evidence] }]));

  for (const assessment of analysis.assessments) {
    // The diagnostic model is not allowed to silently create or rename the curriculum.
    // Concepts are established when the session starts; unknown IDs are ignored.
    const baseline = next.get(assessment.conceptId);
    if (!baseline) continue;

    const qualityMultiplier = 0.65 + 0.35 * clamp(analysis.reasoningQuality, 0, 1);
    const delta =
      evidenceBase(assessment.evidenceType) *
      assessment.confidence *
      qualityMultiplier *
      helpMultiplier(analysis.helpReliance, assessment.evidenceType);

    const mastery = clamp(Math.round((baseline.mastery + delta) * 10) / 10);
    const evidence = [assessment.rationale, ...baseline.evidence].filter(Boolean).slice(0, 6);
    const evidenceCount = baseline.evidenceCount + 1;
    // Confidence grows with evidence, but stays conservative in short sessions.
    const confidence = clamp(
      baseline.confidence * 0.72 + assessment.confidence * 0.2 + Math.min(0.08, evidenceCount * 0.01),
      0,
      0.96,
    );

    next.set(assessment.conceptId, {
      ...baseline,
      mastery,
      status: masteryStatus(mastery),
      confidence,
      evidenceCount,
      lastEvidence: assessment.rationale,
      evidence,
    });
  }

  return current.map((concept) => next.get(concept.id) ?? concept);
}

export function choosePedagogicalMove(
  concepts: ConceptState[],
  analysis: StudentTurnAnalysis,
): PedagogicalDecision {
  const recommended = analysis.recommendedTargetConceptId
    ? concepts.find((concept) => concept.id === analysis.recommendedTargetConceptId)
    : undefined;
  const assessedIds = new Set(analysis.assessments.map((a) => a.conceptId));
  const assessed = concepts.filter((c) => assessedIds.has(c.id));
  const candidates = assessed.length ? assessed : concepts;
  const heuristicTarget = [...candidates].sort((a, b) => {
    const evidencePriority = a.evidenceCount - b.evidenceCount;
    if (Math.abs(evidencePriority) >= 2) return evidencePriority;
    return a.mastery - b.mastery;
  })[0];
  const target = recommended ?? heuristicTarget ?? {
    id: "problem-understanding",
    label: "Problem understanding",
    mastery: 20,
    evidenceCount: 0,
  };

  const transferReady =
    analysis.solved &&
    concepts.filter((c) => c.mastery >= 70 && c.evidenceCount >= 1).length >=
      Math.max(1, Math.ceil(concepts.length / 2));

  let interventionLevel = 1;
  if (analysis.misconception?.severity === "high" || target.mastery < 25) interventionLevel = 3;
  else if (target.mastery < 45) interventionLevel = 2;
  else if (transferReady) interventionLevel = 4;

  const objective = transferReady
    ? `Test transfer of ${target.label} on a nearby problem without revealing the method.`
    : analysis.recommendedObjective || `Strengthen ${target.label} by eliciting the student's next reasoning step.`;

  return {
    targetConceptId: target.id,
    targetLabel: target.label,
    objective,
    interventionLevel,
    transferReady,
    reason: analysis.misconception
      ? `A misconception was detected: ${analysis.misconception.description}`
      : recommended
        ? `The diagnostic model identified ${target.label} as the learner's current reasoning bottleneck.`
        : `${target.label} currently has the weakest or least-supported evidence in this session.`,
  };
}

export function shouldFinishSession(concepts: ConceptState[], analysis: StudentTurnAnalysis) {
  const evidenced = concepts.filter((c) => c.evidenceCount > 0);
  if (!evidenced.length) return false;
  const average = evidenced.reduce((sum, c) => sum + c.mastery, 0) / evidenced.length;
  return analysis.transferDemonstrated && average >= 70 && evidenced.some((c) => c.evidenceCount >= 2);
}
