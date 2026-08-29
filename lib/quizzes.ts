export type QuizMode = "smart" | "flashcards" | "quick" | "challenge" | "game" | "sprint";
export type QuizItemType = "multiple_choice" | "true_false" | "flashcard" | "short_answer" | "code_answer" | "matching" | "ordering";

export type QuizPair = {
  left: string;
  right: string;
};

export type QuizKnowledgeConcept = {
  label: string;
  parentLabel: string;
};

export type QuizItem = {
  id: string;
  type: QuizItemType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  hint: string;
  pairs: QuizPair[];
  codeLanguage: string;
};

export type QuizSet = {
  id: string;
  title: string;
  subtitle: string;
  subject: string;
  topic: string;
  mode: QuizMode;
  request: string;
  rationale: string;
  estimatedMinutes: number;
  createdAt: string;
  knowledgeConcepts: QuizKnowledgeConcept[];
  items: QuizItem[];
};

export type QuizAttempt = {
  quizId: string;
  completedAt: string;
  correct: number;
  total: number;
  reviewedItemIds: string[];
  missedItemIds: string[];
};

export type SavedQuiz = {
  id: string;
  quiz: QuizSet;
  attempt?: QuizAttempt | null;
  updatedAt: string;
};

export type PracticeSuggestion = {
  id: string;
  subject: string;
  topic: string;
  label: string;
  reason: string;
  mode: QuizMode;
  request: string;
  mastery?: number;
};

function normalizedKey(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function uniqueStrings(values: unknown[], limit: number, maxLength: number) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = String(raw ?? "").trim().slice(0, maxLength);
    if (!value) continue;
    const key = normalizedKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
    if (result.length >= limit) break;
  }
  return result;
}

function uniquePairs(values: unknown[], limit = 8): QuizPair[] {
  const seenLeft = new Set<string>();
  const seenRight = new Set<string>();
  const result: QuizPair[] = [];
  for (const raw of values) {
    const pair = raw as any;
    const left = String(pair?.left ?? "").trim().slice(0, 400);
    const right = String(pair?.right ?? "").trim().slice(0, 400);
    if (!left || !right) continue;
    const leftKey = normalizedKey(left);
    const rightKey = normalizedKey(right);
    if (seenLeft.has(leftKey) || seenRight.has(rightKey)) continue;
    seenLeft.add(leftKey);
    seenRight.add(rightKey);
    result.push({ left, right });
    if (result.length >= limit) break;
  }
  return result;
}

function uniqueKnowledgeConcepts(values: unknown[], topic: string): QuizKnowledgeConcept[] {
  const seen = new Set<string>();
  const result: QuizKnowledgeConcept[] = [];
  for (const raw of values.slice(0, 10)) {
    const item = raw as any;
    const label = String(item?.label || "").trim().replace(/\s+/g, " ").slice(0, 140);
    const parentLabel = String(item?.parentLabel || "").trim().replace(/\s+/g, " ").slice(0, 140);
    if (!label) continue;
    const key = normalizedKey(label);
    if (seen.has(key) || key === normalizedKey(topic)) continue;
    seen.add(key);
    result.push({ label, parentLabel });
  }
  return result;
}

export function normalizeQuizSet(input: any): QuizSet | null {
  if (!input || typeof input !== "object" || !Array.isArray(input.items)) return null;
  const mode: QuizMode = ["smart", "flashcards", "quick", "challenge", "game", "sprint"].includes(input.mode) ? input.mode : "smart";
  const usedItemIds = new Set<string>();
  const items: QuizItem[] = input.items.slice(0, 16).flatMap((item: any, index: number) => {
    const type = ["multiple_choice", "true_false", "flashcard", "short_answer", "code_answer", "matching", "ordering"].includes(item?.type)
      ? item.type as QuizItemType
      : "multiple_choice";
    const prompt = String(item?.prompt || "").trim().slice(0, 1800);
    if (!prompt) return [];

    const requestedId = String(item?.id || `q-${index + 1}`).trim().slice(0, 100) || `q-${index + 1}`;
    let id = requestedId;
    let suffix = 2;
    while (usedItemIds.has(id)) {
      id = `${requestedId}-${suffix}`.slice(0, 100);
      suffix += 1;
    }
    usedItemIds.add(id);

    return [{
      id,
      type,
      prompt,
      options: Array.isArray(item?.options) ? uniqueStrings(item.options, 8, 500) : [],
      answer: String(item?.answer || "").slice(0, 1800),
      explanation: String(item?.explanation || "").slice(0, 2200),
      hint: String(item?.hint || "").slice(0, 700),
      pairs: Array.isArray(item?.pairs) ? uniquePairs(item.pairs) : [],
      codeLanguage: String(item?.codeLanguage || "").trim().slice(0, 40),
    }];
  });
  if (!items.length) return null;
  const topic = String(input.topic || "Mixed practice").slice(0, 140);
  return {
    id: String(input.id || crypto.randomUUID()).slice(0, 120),
    title: String(input.title || "Practice set").slice(0, 120),
    subtitle: String(input.subtitle || "Adaptive practice").slice(0, 220),
    subject: String(input.subject || "General").slice(0, 100),
    topic,
    mode,
    request: String(input.request || "").slice(0, 1800),
    rationale: String(input.rationale || "").slice(0, 1000),
    estimatedMinutes: Math.max(3, Math.min(60, Math.round(Number(input.estimatedMinutes) || Math.max(5, items.length * 2)))),
    createdAt: typeof input.createdAt === "string" ? input.createdAt : new Date().toISOString(),
    knowledgeConcepts: Array.isArray(input.knowledgeConcepts) ? uniqueKnowledgeConcepts(input.knowledgeConcepts, topic) : [],
    items,
  };
}
