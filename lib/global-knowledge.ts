import type { SessionState } from "./types";
import type { StudyPlanState } from "./study-plan";
import type { QuizAttempt, QuizSet } from "./quizzes";

export type GlobalKnowledgeStatus = "planned" | "exploring" | "emerging" | "developing" | "strong" | "mastered";

export type KnowledgeObservation = {
  sessionId: string;
  mastery: number;
  confidence: number;
  evidenceCount: number;
  lastEvidence: string;
  updatedAt: string;
};

export type GlobalKnowledgeConcept = {
  id: string;
  key: string;
  label: string;
  subject: string;
  parentKey: string;
  observations: KnowledgeObservation[];
  mastery: number;
  confidence: number;
  evidenceCount: number;
  status: GlobalKnowledgeStatus;
  planned: boolean;
  studyTopicId: string;
  ordinal: number | null;
  complexity: 1 | 2 | 3 | null;
  lastEvidence: string;
  lastStudiedAt: string;
};

export type GlobalKnowledgeSubject = {
  id: string;
  key: string;
  name: string;
  studySubjectId: string;
  hasSyllabus: boolean;
  topicCount: number;
  updatedAt: string;
};

export type GlobalKnowledgeMapState = {
  version: 1;
  subjects: GlobalKnowledgeSubject[];
  concepts: GlobalKnowledgeConcept[];
  updatedAt: string;
};

export type KnowledgeMapDelta = {
  source: "session" | "practice-generated" | "practice-completed" | "study-plan";
  updatedAt: string;
  newSubjects: Array<{ key: string; name: string }>;
  newConcepts: Array<{ key: string; label: string; subject: string }>;
  strengthenedConcepts: Array<{ key: string; label: string; subject: string }>;
  highlightKeys: string[];
};

const MAX_CONCEPTS = 520;
const MAX_OBSERVATIONS_PER_CONCEPT = 64;

const SUBJECT_ALIASES: Record<string, string> = {
  math: "Mathematics",
  maths: "Mathematics",
  mathematics: "Mathematics",
  mathematical: "Mathematics",
  algebra: "Mathematics",
  "linear algebra": "Mathematics",
  calculus: "Mathematics",
  geometry: "Mathematics",
  trigonometry: "Mathematics",
  arithmetic: "Mathematics",
  probability: "Mathematics",
  statistics: "Mathematics",
  stats: "Mathematics",
  matematica: "Mathematics",
  matematicas: "Mathematics",
  calculo: "Mathematics",
  geometria: "Mathematics",
  trigonometria: "Mathematics",
  physics: "Physics",
  phys: "Physics",
  fisica: "Physics",
  mechanics: "Physics",
  waves: "Physics",
  electromagnetism: "Physics",
  optics: "Physics",
  thermodynamics: "Physics",
  chemistry: "Chemistry",
  chem: "Chemistry",
  quimica: "Chemistry",
  "organic chemistry": "Chemistry",
  biology: "Biology",
  bio: "Biology",
  biologia: "Biology",
  ecology: "Biology",
  evolution: "Biology",
  genetics: "Biology",
  "natural selection": "Biology",
  "computer science": "Computer Science",
  computing: "Computer Science",
  cs: "Computer Science",
  history: "History",
  geography: "Geography",
  economics: "Economics",
  econ: "Economics",
  english: "English",
  "english language": "English Language",
  "english literature": "English Literature",
  literature: "Literature",
  spanish: "Spanish",
  espanol: "Spanish",
  castellano: "Spanish",
  french: "French",
  frances: "French",
  german: "German",
  aleman: "German",
  italian: "Italian",
  italiano: "Italian",
  portuguese: "Portuguese",
  portugues: "Portuguese",
  japanese: "Japanese",
  japones: "Japanese",
  chinese: "Chinese",
  mandarin: "Chinese",
  chino: "Chinese",
  arabic: "Arabic",
  arabe: "Arabic",
  korean: "Korean",
  coreano: "Korean",
  latin: "Latin",
  historia: "History",
  geografia: "Geography",
  ingles: "English",
  philosophy: "Philosophy",
  psychology: "Psychology",
};

const TOKEN_ALIASES: Record<string, string> = {
  derivatives: "derivative",
  differentiation: "derivative",
  integrals: "integral",
  integration: "integral",
  functions: "function",
  limits: "limit",
  matrices: "matrix",
  equations: "equation",
  inequalities: "inequality",
  vectors: "vector",
  logarithms: "logarithm",
  quadratics: "quadratic",
  probabilities: "probability",
  sequences: "sequence",
  indices: "index",
  vertices: "vertex",
};

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value: unknown, fallback = "", max = 180) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : fallback;
}

export function normalizeKnowledgeKey(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function titleCase(value: string) {
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function canonicalKnowledgeSubject(value: string) {
  const raw = cleanText(value, "General", 100) || "General";
  const normalized = normalizeKnowledgeKey(raw);
  if (!normalized || normalized === "general") return "General";
  return SUBJECT_ALIASES[normalized] || titleCase(normalized);
}

function semanticConceptLabel(value: string) {
  let normalized = normalizeKnowledgeKey(value || "concept");
  normalized = normalized
    .replace(/^(?:an?\s+)?(?:introduction|intro|overview)\s+(?:to|of)\s+/, "")
    .replace(/^(?:the\s+)?basics\s+of\s+/, "")
    .replace(/^(?:understanding|learning|studying|solving|solve|using)\s+/, "")
    .replace(/^working\s+with\s+/, "")
    .trim();
  const tokens = normalized.split(" ").filter(Boolean).map((token) => {
    if (TOKEN_ALIASES[token]) return TOKEN_ALIASES[token];
    if (token.length > 5 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
    if (token.length > 5 && token.endsWith("s") && !token.endsWith("ss") && !["series", "analysis", "physics"].includes(token)) return token.slice(0, -1);
    return token;
  });
  return tokens.join(" ") || "concept";
}

function hashKey(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function subjectKey(name: string) {
  return normalizeKnowledgeKey(canonicalKnowledgeSubject(name)) || "general";
}

function quizKnowledgeSubject(quiz: QuizSet) {
  const direct = canonicalKnowledgeSubject(cleanText(quiz.subject, "General", 100) || "General");
  const directKey = normalizeKnowledgeKey(direct);
  if (!["general", "language", "languages", "foreign language", "foreign languages"].includes(directKey)) return direct;
  const haystack = ` ${normalizeKnowledgeKey([quiz.request, quiz.topic, quiz.title].filter(Boolean).join(" "))} `;
  const aliases = Object.entries(SUBJECT_ALIASES).sort((a, b) => b[0].length - a[0].length);
  for (const [alias, subject] of aliases) {
    const needle = ` ${normalizeKnowledgeKey(alias)} `;
    if (needle.trim() && haystack.includes(needle)) return subject;
  }
  return direct;
}

function conceptKey(subject: string, label: string) {
  return `${subjectKey(subject)}::${semanticConceptLabel(label)}`;
}

function canonicalParentKey(parentKey: string, subject: string) {
  const cleaned = cleanText(parentKey, "", 260);
  if (!cleaned) return "";
  const separator = cleaned.indexOf("::");
  const parentLabel = separator >= 0 ? cleaned.slice(separator + 2) : cleaned;
  return `${subjectKey(subject)}::${semanticConceptLabel(parentLabel)}`;
}

function subjectId(key: string) {
  return `subject-${hashKey(key)}`;
}

function conceptId(key: string) {
  return `concept-${hashKey(key)}`;
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function statusFromConcept(concept: Pick<GlobalKnowledgeConcept, "observations" | "mastery" | "planned" | "evidenceCount">): GlobalKnowledgeStatus {
  if (!concept.observations.length && concept.planned) return "planned";
  if (!concept.evidenceCount) return "exploring";
  if (concept.mastery < 38) return "emerging";
  if (concept.mastery < 65) return "developing";
  if (concept.mastery < 84) return "strong";
  return "mastered";
}

function dedupeObservations(observations: KnowledgeObservation[]) {
  const bySession = new Map<string, KnowledgeObservation>();
  for (const observation of observations) {
    const existing = bySession.get(observation.sessionId);
    if (!existing || observation.updatedAt > existing.updatedAt || observation.evidenceCount > existing.evidenceCount) {
      bySession.set(observation.sessionId, observation);
    }
  }
  return [...bySession.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_OBSERVATIONS_PER_CONCEPT);
}

function recomputeConcept(concept: GlobalKnowledgeConcept): GlobalKnowledgeConcept {
  const observations = dedupeObservations(concept.observations);
  const weighted = observations.reduce((sum, observation) => sum + Math.max(1, observation.evidenceCount), 0);
  const mastery = weighted
    ? observations.reduce((sum, observation) => sum + observation.mastery * Math.max(1, observation.evidenceCount), 0) / weighted
    : 0;
  const confidence = weighted
    ? observations.reduce((sum, observation) => sum + observation.confidence * Math.max(1, observation.evidenceCount), 0) / weighted
    : 0;
  const evidenceCount = observations.reduce((sum, observation) => sum + observation.evidenceCount, 0);
  const latestWithEvidence = observations.find((observation) => observation.lastEvidence);
  const lastStudiedAt = observations[0]?.updatedAt || "";
  const next = {
    ...concept,
    observations,
    mastery: Math.round(mastery * 10) / 10,
    confidence: Math.round(confidence * 1000) / 1000,
    evidenceCount,
    lastEvidence: latestWithEvidence?.lastEvidence || "",
    lastStudiedAt,
  };
  return { ...next, status: statusFromConcept(next) };
}

function safeObservation(input: any): KnowledgeObservation | null {
  const sessionId = cleanText(input?.sessionId, "", 140);
  if (!sessionId) return null;
  return {
    sessionId,
    mastery: clamp(input?.mastery, 0, 100, 0),
    confidence: clamp(input?.confidence, 0, 1, 0),
    evidenceCount: Math.round(clamp(input?.evidenceCount, 0, 500, 0)),
    lastEvidence: cleanText(input?.lastEvidence, "", 420),
    updatedAt: cleanText(input?.updatedAt, nowIso(), 60),
  };
}

function mergeConceptRecords(existing: GlobalKnowledgeConcept | undefined, incoming: GlobalKnowledgeConcept) {
  if (!existing) return recomputeConcept(incoming);
  const preferIncomingLabel = incoming.planned && !existing.planned;
  const parentKey = existing.parentKey || incoming.parentKey;
  return recomputeConcept({
    ...existing,
    key: incoming.key,
    id: conceptId(incoming.key),
    label: preferIncomingLabel ? incoming.label : existing.label || incoming.label,
    subject: incoming.subject,
    parentKey: parentKey === incoming.key ? "" : parentKey,
    observations: [...existing.observations, ...incoming.observations],
    planned: existing.planned || incoming.planned,
    studyTopicId: incoming.studyTopicId || existing.studyTopicId,
    ordinal: incoming.ordinal ?? existing.ordinal,
    complexity: incoming.complexity ?? existing.complexity,
  });
}

const STATUS_RANK: Record<GlobalKnowledgeStatus, number> = {
  planned: 0,
  exploring: 1,
  emerging: 2,
  developing: 3,
  strong: 4,
  mastered: 5,
};

export function knowledgeMapDelta(
  beforeInput: GlobalKnowledgeMapState | null | undefined,
  afterInput: GlobalKnowledgeMapState | null | undefined,
  source: KnowledgeMapDelta["source"],
): KnowledgeMapDelta {
  const before = normalizeGlobalKnowledgeMap(beforeInput);
  const after = normalizeGlobalKnowledgeMap(afterInput);
  const beforeSubjects = new Map(before.subjects.map((subject) => [subject.key, subject]));
  const beforeConcepts = new Map(before.concepts.map((concept) => [concept.key, concept]));
  const newSubjects = after.subjects.filter((subject) => !beforeSubjects.has(subject.key)).map((subject) => ({ key: subject.key, name: subject.name }));
  const newConcepts = after.concepts.filter((concept) => !beforeConcepts.has(concept.key)).map((concept) => ({ key: concept.key, label: concept.label, subject: concept.subject }));
  const strengthenedConcepts = after.concepts.flatMap((concept) => {
    const previous = beforeConcepts.get(concept.key);
    if (!previous) return [];
    const statusImproved = STATUS_RANK[concept.status] > STATUS_RANK[previous.status];
    const masteryImproved = concept.mastery - previous.mastery >= 8;
    const evidenceImproved = concept.evidenceCount - previous.evidenceCount >= 2;
    if (!statusImproved && !masteryImproved && !evidenceImproved) return [];
    return [{ key: concept.key, label: concept.label, subject: concept.subject }];
  });
  return {
    source,
    updatedAt: after.updatedAt || nowIso(),
    newSubjects,
    newConcepts,
    strengthenedConcepts,
    highlightKeys: [...new Set([
      ...newSubjects.map((item) => item.key),
      ...newConcepts.map((item) => item.key),
      ...strengthenedConcepts.map((item) => item.key),
    ])],
  };
}

export function isNoteworthyKnowledgeDelta(delta: KnowledgeMapDelta) {
  return Boolean(delta.newSubjects.length || delta.newConcepts.length || delta.strengthenedConcepts.length);
}

export function emptyGlobalKnowledgeMap(): GlobalKnowledgeMapState {
  return { version: 1, subjects: [], concepts: [], updatedAt: nowIso() };
}

export function normalizeGlobalKnowledgeMap(input: any): GlobalKnowledgeMapState {
  if (!input || typeof input !== "object") return emptyGlobalKnowledgeMap();

  const subjectMap = new Map<string, GlobalKnowledgeSubject>();
  if (Array.isArray(input.subjects)) {
    for (const subject of input.subjects.slice(0, 100)) {
      const name = canonicalKnowledgeSubject(cleanText(subject?.name, "General", 100) || "General");
      const key = subjectKey(name);
      const existing = subjectMap.get(key);
      subjectMap.set(key, {
        id: subjectId(key),
        key,
        name,
        studySubjectId: cleanText(subject?.studySubjectId, "", 140) || existing?.studySubjectId || "",
        hasSyllabus: Boolean(subject?.hasSyllabus) || Boolean(existing?.hasSyllabus),
        topicCount: Math.max(existing?.topicCount || 0, Math.round(clamp(subject?.topicCount, 0, 300, 0))),
        updatedAt: [cleanText(subject?.updatedAt, "", 60), existing?.updatedAt || ""].sort().at(-1) || nowIso(),
      });
    }
  }

  const conceptMap = new Map<string, GlobalKnowledgeConcept>();
  if (Array.isArray(input.concepts)) {
    for (const concept of input.concepts.slice(0, MAX_CONCEPTS * 2)) {
      const subject = canonicalKnowledgeSubject(cleanText(concept?.subject, "General", 100) || "General");
      const label = cleanText(concept?.label, "Concept", 180) || "Concept";
      const key = conceptKey(subject, label);
      const observations = Array.isArray(concept?.observations)
        ? concept.observations.map(safeObservation).filter(Boolean) as KnowledgeObservation[]
        : [];
      const incoming: GlobalKnowledgeConcept = {
        id: conceptId(key),
        key,
        label,
        subject,
        parentKey: canonicalParentKey(cleanText(concept?.parentKey, "", 260), subject),
        observations,
        mastery: 0,
        confidence: 0,
        evidenceCount: 0,
        status: "planned",
        planned: Boolean(concept?.planned),
        studyTopicId: cleanText(concept?.studyTopicId, "", 140),
        ordinal: concept?.ordinal == null ? null : Math.round(clamp(concept.ordinal, 1, 300, 1)),
        complexity: [1, 2, 3].includes(Number(concept?.complexity)) ? Number(concept.complexity) as 1 | 2 | 3 : null,
        lastEvidence: "",
        lastStudiedAt: "",
      };
      conceptMap.set(key, mergeConceptRecords(conceptMap.get(key), incoming));
      if (!subjectMap.has(subjectKey(subject))) {
        subjectMap.set(subjectKey(subject), {
          id: subjectId(subjectKey(subject)), key: subjectKey(subject), name: subject,
          studySubjectId: "", hasSyllabus: false, topicCount: 0, updatedAt: nowIso(),
        });
      }
    }
  }

  // After aliases have been merged, only keep parent links that still refer to a real node.
  for (const [key, concept] of conceptMap.entries()) {
    if (concept.parentKey && (!conceptMap.has(concept.parentKey) || concept.parentKey === key)) {
      conceptMap.set(key, { ...concept, parentKey: "" });
    }
  }

  return compactState(subjectMap, conceptMap, cleanText(input.updatedAt, nowIso(), 60));
}

function ensureSubject(subjects: Map<string, GlobalKnowledgeSubject>, name: string, patch: Partial<GlobalKnowledgeSubject> = {}) {
  const resolvedName = canonicalKnowledgeSubject(cleanText(name, "General", 100) || "General");
  const key = subjectKey(resolvedName);
  const existing = subjects.get(key);
  subjects.set(key, {
    id: existing?.id || subjectId(key),
    key,
    name: resolvedName,
    studySubjectId: patch.studySubjectId ?? existing?.studySubjectId ?? "",
    hasSyllabus: patch.hasSyllabus ?? existing?.hasSyllabus ?? false,
    topicCount: patch.topicCount ?? existing?.topicCount ?? 0,
    updatedAt: patch.updatedAt ?? existing?.updatedAt ?? nowIso(),
  });
  return subjects.get(key)!;
}

function compactState(
  subjects: Map<string, GlobalKnowledgeSubject>,
  concepts: Map<string, GlobalKnowledgeConcept>,
  updatedAt = nowIso(),
): GlobalKnowledgeMapState {
  const normalizedConcepts = new Map<string, GlobalKnowledgeConcept>();
  for (const concept of concepts.values()) {
    const subject = canonicalKnowledgeSubject(concept.subject);
    const key = conceptKey(subject, concept.label);
    const incoming = recomputeConcept({
      ...concept,
      id: conceptId(key),
      key,
      subject,
      parentKey: canonicalParentKey(concept.parentKey, subject),
    });
    normalizedConcepts.set(key, mergeConceptRecords(normalizedConcepts.get(key), incoming));
  }

  for (const [key, concept] of normalizedConcepts.entries()) {
    if (concept.parentKey && (!normalizedConcepts.has(concept.parentKey) || concept.parentKey === key)) {
      normalizedConcepts.set(key, { ...concept, parentKey: "" });
    }
  }

  const conceptList = [...normalizedConcepts.values()]
    .filter((concept) => concept.planned || concept.observations.length)
    .map(recomputeConcept)
    .sort((a, b) => {
      const subjectCompare = a.subject.localeCompare(b.subject);
      if (subjectCompare) return subjectCompare;
      if (a.ordinal != null && b.ordinal != null) return a.ordinal - b.ordinal;
      if (a.ordinal != null) return -1;
      if (b.ordinal != null) return 1;
      return b.lastStudiedAt.localeCompare(a.lastStudiedAt) || a.label.localeCompare(b.label);
    })
    .slice(0, MAX_CONCEPTS);

  const activeSubjectKeys = new Set(conceptList.map((concept) => subjectKey(concept.subject)));
  for (const [key, subject] of subjects.entries()) if (subject.studySubjectId) activeSubjectKeys.add(subjectKey(subject.name || key));

  const normalizedSubjects = new Map<string, GlobalKnowledgeSubject>();
  for (const subject of subjects.values()) {
    const name = canonicalKnowledgeSubject(subject.name);
    const key = subjectKey(name);
    const existing = normalizedSubjects.get(key);
    normalizedSubjects.set(key, {
      id: subjectId(key),
      key,
      name,
      studySubjectId: subject.studySubjectId || existing?.studySubjectId || "",
      hasSyllabus: subject.hasSyllabus || Boolean(existing?.hasSyllabus),
      topicCount: Math.max(subject.topicCount, existing?.topicCount || 0),
      updatedAt: [subject.updatedAt, existing?.updatedAt || ""].sort().at(-1) || nowIso(),
    });
  }

  return {
    version: 1,
    subjects: [...normalizedSubjects.values()].filter((subject) => activeSubjectKeys.has(subject.key)).sort((a, b) => a.name.localeCompare(b.name)),
    concepts: conceptList,
    updatedAt,
  };
}

export function mergeSessionIntoKnowledgeMap(input: GlobalKnowledgeMapState | null | undefined, session: SessionState): GlobalKnowledgeMapState {
  const current = normalizeGlobalKnowledgeMap(input);
  const subjects = new Map(current.subjects.map((subject) => [subject.key, { ...subject }]));
  const concepts = new Map(current.concepts.map((concept) => [concept.key, { ...concept, observations: [...concept.observations] }]));
  const sessionSubject = canonicalKnowledgeSubject(cleanText(session.subject, "General", 100) || "General");
  ensureSubject(subjects, sessionSubject, { updatedAt: session.updatedAt });

  const sessionKeyById = new Map<string, string>();
  session.concepts.forEach((concept) => sessionKeyById.set(concept.id, conceptKey(sessionSubject, concept.label)));

  session.concepts.forEach((sessionConcept) => {
    const key = sessionKeyById.get(sessionConcept.id)!;
    const existing = concepts.get(key);
    const observation: KnowledgeObservation = {
      sessionId: session.id,
      mastery: clamp(sessionConcept.mastery, 0, 100, 0),
      confidence: clamp(sessionConcept.confidence, 0, 1, 0),
      evidenceCount: Math.round(clamp(sessionConcept.evidenceCount, 0, 500, 0)),
      lastEvidence: cleanText(sessionConcept.lastEvidence || sessionConcept.evidence?.slice(-1)[0] || "", "", 420),
      updatedAt: session.updatedAt,
    };
    const parentKey = sessionConcept.parentId
      ? (sessionKeyById.get(sessionConcept.parentId) || existing?.parentKey || "")
      : (existing?.parentKey || "");
    const incoming: GlobalKnowledgeConcept = {
      id: existing?.id || conceptId(key),
      key,
      label: cleanText(sessionConcept.label, existing?.label || "Concept", 180) || "Concept",
      subject: sessionSubject,
      parentKey,
      observations: [observation],
      mastery: 0,
      confidence: 0,
      evidenceCount: 0,
      status: existing?.status || "exploring",
      planned: existing?.planned || false,
      studyTopicId: existing?.studyTopicId || "",
      ordinal: existing?.ordinal ?? null,
      complexity: existing?.complexity ?? null,
      lastEvidence: "",
      lastStudiedAt: "",
    };
    concepts.set(key, mergeConceptRecords(existing, incoming));
  });

  return compactState(subjects, concepts);
}

export function mergeQuizIntoKnowledgeMap(
  input: GlobalKnowledgeMapState | null | undefined,
  quiz: QuizSet,
  attempt?: QuizAttempt | null,
): GlobalKnowledgeMapState {
  const current = normalizeGlobalKnowledgeMap(input);
  const subjects = new Map(current.subjects.map((subject) => [subject.key, { ...subject }]));
  const concepts = new Map(current.concepts.map((concept) => [concept.key, { ...concept, observations: [...concept.observations] }]));
  const subject = quizKnowledgeSubject(quiz);
  const updatedAt = attempt?.completedAt || quiz.createdAt || nowIso();
  ensureSubject(subjects, subject, { updatedAt });

  const score = attempt?.total ? clamp((attempt.correct / attempt.total) * 100, 0, 100, 0) : 0;
  const confidence = attempt ? clamp(0.5 + (score / 100) * 0.45, 0, 1, 0.5) : 0;
  const conceptSpecs = [
    { label: cleanText(quiz.topic || quiz.title, "Practice topic", 180), parentLabel: "" },
    ...((quiz.knowledgeConcepts || []).map((concept) => ({
      label: cleanText(concept.label, "", 180),
      parentLabel: cleanText(concept.parentLabel, quiz.topic, 180),
    })).filter((concept) => Boolean(concept.label))),
  ];
  const knownLabels = new Set(conceptSpecs.map((concept) => semanticConceptLabel(concept.label)));
  const topicLabel = conceptSpecs[0].label;
  const topicKey = conceptKey(subject, topicLabel);
  const evidencePerConcept = attempt ? Math.max(1, Math.round(attempt.total / Math.max(1, conceptSpecs.length))) : 0;

  for (const spec of conceptSpecs) {
    const key = conceptKey(subject, spec.label);
    const existing = concepts.get(key);
    let parentKey = "";
    if (key !== topicKey) {
      const requestedParent = semanticConceptLabel(spec.parentLabel || topicLabel);
      parentKey = knownLabels.has(requestedParent) ? conceptKey(subject, spec.parentLabel || topicLabel) : topicKey;
      if (parentKey === key) parentKey = topicKey === key ? "" : topicKey;
    }
    const observations: KnowledgeObservation[] = attempt ? [{
      sessionId: `quiz:${quiz.id}`,
      mastery: score,
      confidence,
      evidenceCount: evidencePerConcept,
      lastEvidence: `Practice completed: ${quiz.title} · ${Math.round(score)}%`,
      updatedAt,
    }] : [];
    const incoming: GlobalKnowledgeConcept = {
      id: existing?.id || conceptId(key),
      key,
      label: spec.label,
      subject,
      parentKey: existing?.parentKey || parentKey,
      observations,
      mastery: 0,
      confidence: 0,
      evidenceCount: 0,
      status: existing?.status || (attempt ? "exploring" : "planned"),
      planned: existing?.planned || !attempt,
      studyTopicId: existing?.studyTopicId || "",
      ordinal: existing?.ordinal ?? null,
      complexity: existing?.complexity ?? null,
      lastEvidence: "",
      lastStudiedAt: "",
    };
    concepts.set(key, mergeConceptRecords(existing, incoming));
  }

  return compactState(subjects, concepts, updatedAt);
}

/**
 * Knowledge is intentionally durable. Deleting a chat removes the transcript,
 * but does not erase the concept-level learning memory that has already been
 * distilled into the global map.
 */
export function removeSessionFromKnowledgeMap(input: GlobalKnowledgeMapState | null | undefined, _sessionId: string): GlobalKnowledgeMapState {
  return normalizeGlobalKnowledgeMap(input);
}

export function mergeStudyPlanIntoKnowledgeMap(input: GlobalKnowledgeMapState | null | undefined, plan: StudyPlanState): GlobalKnowledgeMapState {
  const current = normalizeGlobalKnowledgeMap(input);
  const subjects = new Map(current.subjects.map((subject) => [subject.key, { ...subject, studySubjectId: "", hasSyllabus: false, topicCount: 0 }]));
  const concepts = new Map<string, GlobalKnowledgeConcept>(current.concepts.map((concept) => [concept.key, {
    ...concept,
    observations: [...concept.observations],
    planned: false,
    studyTopicId: "",
    ordinal: null,
    complexity: null,
  }]));

  plan.subjects.forEach((studySubject) => {
    const name = canonicalKnowledgeSubject(cleanText(studySubject.name, "Subject", 100) || "Subject");
    ensureSubject(subjects, name, {
      studySubjectId: studySubject.id,
      hasSyllabus: studySubject.topics.length > 0,
      topicCount: studySubject.topics.length,
      updatedAt: plan.updatedAt,
    });
    studySubject.topics.forEach((topic, index) => {
      const key = conceptKey(name, topic.title);
      const existing = concepts.get(key);
      const incoming: GlobalKnowledgeConcept = {
        id: existing?.id || conceptId(key),
        key,
        label: cleanText(topic.title, "Topic", 180) || "Topic",
        subject: name,
        parentKey: existing?.parentKey || "",
        observations: [],
        mastery: 0,
        confidence: 0,
        evidenceCount: 0,
        status: existing?.status || "planned",
        planned: true,
        studyTopicId: topic.id,
        ordinal: index + 1,
        complexity: topic.complexity,
        lastEvidence: "",
        lastStudiedAt: "",
      };
      concepts.set(key, mergeConceptRecords(existing, incoming));
    });
  });

  return compactState(subjects, concepts);
}

export function globalKnowledgeSummary(state: GlobalKnowledgeMapState) {
  const concepts = state.concepts;
  const studied = concepts.filter((concept) => concept.observations.some((item) => item.evidenceCount > 0));
  const toStudy = concepts.filter((concept) => concept.status === "planned");
  const strong = concepts.filter((concept) => concept.status === "strong" || concept.status === "mastered");
  const sessionIds = new Set<string>();
  concepts.forEach((concept) => concept.observations.forEach((observation) => sessionIds.add(observation.sessionId)));
  return {
    subjects: state.subjects.length,
    concepts: concepts.length,
    studied: studied.length,
    toStudy: toStudy.length,
    strong: strong.length,
    sessions: sessionIds.size,
  };
}
