import type { ConceptState, PedagogicalDecision, SessionState } from "./types";

function recentConversation(session: SessionState, count = 3, excludeLatestStudent = false) {
  const messages = excludeLatestStudent && session.messages.at(-1)?.role === "student"
    ? session.messages.slice(0, -1)
    : session.messages;
  return messages
    .slice(-count)
    .map((m) => {
      const attachments = m.attachments?.length ? ` [attachments: ${m.attachments.map((a) => a.name).join(", ")}]` : "";
      return `${m.role.toUpperCase()}${m.interventionLevel !== undefined ? ` [L${m.interventionLevel}]` : ""}${attachments}: ${m.content}`;
    })
    .join("\n");
}

function recentTutorQuestions(session: SessionState, count = 3) {
  return session.messages
    .filter((message) => message.role === "tutor")
    .slice(-count)
    .map((message, index) => `${index + 1}. ${message.content}`)
    .join("\n");
}

function compactList(items: string[], fallback: string, max = 6) {
  const selected = items.map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, max);
  return selected.length ? selected.map((item) => `- ${item}`).join("\n") : `- ${fallback}`;
}

function compactPlanSummary(session: SessionState) {
  const plan = session.plan;
  const strategy = plan.strategies.find((item) => item.id === plan.activeStrategyId) ?? plan.strategies[0];
  const activeStep = strategy?.steps.find((step) => step.id === plan.activeStepId)
    ?? strategy?.steps.find((step) => step.status === "active")
    ?? strategy?.steps.find((step) => step.status !== "completed");
  const completed = new Set(plan.completedStepIds);
  const lines: string[] = [];
  lines.push(`Canonical task: ${plan.canonicalTask.slice(0, 600)}`);
  lines.push(`Source facts:\n${compactList(plan.sourceFacts, "none recorded", 5)}`);
  if (plan.uncertainties.length) lines.push(`Uncertainties:\n${compactList(plan.uncertainties, "none", 2)}`);
  lines.push(`Completion criteria:\n${compactList(plan.completionCriteria, "route completion or verified final result", 3)}`);
  lines.push(`Active strategy: ${strategy?.label ?? "unknown"} (${strategy?.id ?? "unknown"})`);
  lines.push(`Active step: ${activeStep?.label ?? "unknown"} (${activeStep?.id ?? "unknown"})`);
  lines.push(`Active objective: ${activeStep?.objective ?? session.currentObjective}`);
  lines.push(`Active success criteria:\n${compactList(activeStep?.successCriteria ?? [], "next justified step", 4)}`);
  lines.push(`Active concept ids: ${(activeStep?.conceptIds ?? []).join(", ") || "none"}`);
  const nearby = strategy?.steps
    .filter((step) => step.id === activeStep?.id || completed.has(step.id) || step.order <= (activeStep?.order ?? 0) + 1)
    .map((step) => `${step.id}:${step.status}:${step.label}`)
    .join(" | ");
  if (nearby) lines.push(`Route window: ${nearby}`);
  if (session.phase === "orientation" && plan.strategies.length > 1) {
    lines.push(`Valid strategies: ${plan.strategies.map((item) => `${item.id}:${item.label}`).join(" | ")}`);
  }
  lines.push(`Verified learner facts:\n${compactList(plan.verifiedFacts.slice(-6).map((fact) => fact.statement), "none yet", 6)}`);
  return lines.join("\n");
}

export function turnPrompt(session: SessionState, latestUserMessage: string) {
  const allowedIds = session.concepts.map((c) => c.id).join(", ");
  const activeStrategy = session.plan.strategies.find((strategy) => strategy.id === session.plan.activeStrategyId) ?? session.plan.strategies[0];
  const allowedStepIds = activeStrategy?.steps.map((step) => step.id).join(", ") || session.plan.activeStepId;

  return `SOCRATICMAP TURN CONTROLLER

Stable policy:
- Tutor in English with one short feedback sentence plus one concrete question unless solved=true.
- Track the learner on the existing route; never restart completed work unless new evidence invalidates it.
- Stable source facts override learner typos. If the learner conflicts with source facts, set sourceConflict=true and do not advance.
- Do not reveal the final answer or a worked solution. You may acknowledge learner-generated verified facts.
- Knowledge evidence must come only from the latest learner reasoning, not from uploaded material alone.
- If the original task is complete, set solved=true and nextQuestion="".
- Return every required JSON field. Use "" for empty strings, [] for empty arrays, and null for nullable fields.
- misconception is null when there is no specific misconception; otherwise use the required object fields.

Judgment rules:
1. Evaluate the active step using the latest learner response.
2. stepStatus is completed only with concrete learner evidence.
3. If completed, recommend the next incomplete step in the same active strategy.
4. If the learner uses a valid different strategy, recommend that strategy only if it exists in the plan.
5. Preserve verified facts and use them in later questions.
6. confidence is your confidence in this whole structured judgment, from 0 to 1.

${session.phase === "orientation" ? `ORIENTATION PHASE — THIS IS THE FIRST LEARNER RESPONSE AFTER THE INTRODUCTION.
- The opening asked the learner how THEY would approach the task. First interpret that proposed approach.
- If it matches one of the valid strategies, switch/recommend that strategy and continue from its earliest relevant incomplete step.
- If the learner has only named a plausible method, acknowledge it but do not pretend they completed a calculation step. Ask the first concrete question needed to apply that method.
- If their first response already contains valid work, credit every clearly demonstrated part and move forward accordingly.
` : ""}${session.phase === "deepening" ? `OPTIONAL DEEPENING PHASE — THE ORIGINAL TASK IS ALREADY COMPLETE.
- Do not reopen the solving route or imply the learner still needs to finish the original exercise.
- React to what the learner wants to understand more deeply and ask one conceptual, explanatory, or transfer question at a time.
- You may add knowledge evidence if the learner demonstrates understanding, but the completed core route stays completed.
- Never say the task is incomplete.
` : ""}

SESSION
Subject: ${session.subject}
Topic: ${session.topic}
Session phase: ${session.phase}
Current objective: ${session.currentObjective}
Summary: ${session.pedagogicalSummary.slice(0, 360)}

REFERENCE MODEL SUMMARY
Task type: ${session.referenceModel.taskType}
Completion criteria:
${compactList(session.referenceModel.completionCriteria, "use the route success criteria", 3)}
Key intermediate facts:
${compactList(session.referenceModel.keyIntermediateFacts, "none listed", 4)}

ROUTE STATE
${compactPlanSummary(session)}

ALLOWED IDS
Concept IDs: ${allowedIds}
Active strategy ID: ${session.plan.activeStrategyId}
Allowed step IDs in active strategy: ${allowedStepIds}

RECENT CONVERSATION
${recentConversation(session, 3, true) || "No previous messages."}

RECENT TUTOR QUESTIONS - DO NOT REPEAT
${recentTutorQuestions(session, 3) || "None"}

LATEST LEARNER MESSAGE
--- LEARNER DATA START ---
${latestUserMessage}
--- LEARNER DATA END ---

OUTPUT SEMANTICS
Use only allowed concept/step/strategy IDs. assessments should usually target active step concept IDs. nextQuestion under 45 words. No LaTeX delimiters; write equations as plain text.

Do not reveal hidden chain-of-thought. Return only the requested structured output.`;
}

export function analysisPrompt(session: SessionState, latestUserMessage: string) {
  return turnPrompt(session, latestUserMessage);
}

export function tutorPrompt(
  session: SessionState,
  latestUserMessage: string,
  concepts: ConceptState[],
  decision: PedagogicalDecision,
) {
  return `${turnPrompt(session, latestUserMessage)}\n\nValidated target concept: ${decision.targetLabel} (${decision.targetConceptId})\nValidated objective: ${decision.objective}\nUpdated map:\n${concepts.map((c) => `- ${c.id}: ${c.label}; ${c.status}; ${Math.round(c.mastery)}%`).join("\n")}`;
}

export function guardPrompt(problem: string, candidateQuestion: string) {
  return `You are the answer-leakage guard for a Socratic tutor.
Problem: ${problem}
Candidate tutor turn: ${candidateQuestion}

Determine whether the candidate gives away the final answer, an essential intermediate result the learner has NOT already stated, or a disguised worked solution.
Briefly acknowledging an intermediate result the learner already supplied and the tutor verified is SAFE.
Briefly correcting a misconception without completing the exercise is SAFE.
If unsafe, rewrite it into a concise response containing at most one short feedback sentence and ONE Socratic question that preserves the pedagogical intent.
If safe, return it unchanged.
Do not solve the problem in the reason field.`;
}
