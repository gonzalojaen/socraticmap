import type { MasteryStatus } from "./types";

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
