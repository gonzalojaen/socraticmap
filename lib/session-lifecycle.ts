import type { LearningPlan, SessionPhase } from "./types";

export function activeStrategy(plan: LearningPlan) {
  return plan.strategies.find((strategy) => strategy.id === plan.activeStrategyId) ?? plan.strategies[0];
}

export function routeProgress(plan: LearningPlan) {
  const strategy = activeStrategy(plan);
  const total = strategy?.steps.length ?? 0;
  const completed = strategy?.steps.filter((step) => step.status === "completed").length ?? 0;
  return {
    total,
    completed,
    percent: total ? Math.round((completed / total) * 100) : 0,
    isComplete: total > 0 && completed === total,
  };
}

export function coreTaskComplete(plan: LearningPlan, solved: boolean) {
  const progress = routeProgress(plan);
  return solved || progress.isComplete;
}

export function nextPhase(current: SessionPhase, taskComplete: boolean): SessionPhase {
  if (taskComplete) return "task_complete";
  if (current === "orientation") return "working";
  return current === "task_complete" ? "task_complete" : current;
}

export function contextualOpening(input: {
  topic: string;
  objective: string;
  subject: string;
  candidate?: string;
}) {
  const topic = String(input.topic || input.subject || "this task").trim();
  let objective = String(input.objective || "work through the task").trim().replace(/[.?!]+$/, "");
  objective = objective.charAt(0).toLowerCase() + objective.slice(1);
  return `We’re looking at ${topic}. The goal is to ${objective}. Before we work through it step by step, how would you approach it?`;
}
