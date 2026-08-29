"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent } from "react";
import MathText from "./MathText";
import {
  deleteCloudQuiz,
  loadCloudQuizzes,
  loadCloudStudyPlan,
  mergeCloudKnowledgeQuiz,
  saveCloudQuiz,
  type SignedInUser,
} from "@/lib/firebase-client";
import { defaultStudyPlan, normalizeStudyPlan, type StudyPlanState } from "@/lib/study-plan";
import { normalizeQuizSet, type PracticeSuggestion, type QuizAttempt, type QuizItem, type QuizMode, type QuizSet, type SavedQuiz } from "@/lib/quizzes";
import type { LearnerProfile, SessionState } from "@/lib/types";
import { emptyGlobalKnowledgeMap, isNoteworthyKnowledgeDelta, knowledgeMapDelta, mergeQuizIntoKnowledgeMap, normalizeGlobalKnowledgeMap, type KnowledgeMapDelta } from "@/lib/global-knowledge";

const GUEST_QUIZZES_KEY = "socraticmap-guest-quizzes-v1";
const GUEST_PLAN_KEY = "socraticmap-guest-study-plan-v2";
const OLD_GUEST_PLAN_KEY = "socraticmap-guest-study-plan-v1";
const GUEST_MAP_KEY = "socraticmap-guest-knowledge-map-v1";

type SessionSource = {
  id: string;
  title: string;
  updatedAt: string;
  session: SessionState;
};

type Props = {
  authUser: SignedInUser | null;
  profile: LearnerProfile;
  sessions: SessionSource[];
  onKnowledgeUpdate?: (delta: KnowledgeMapDelta) => void;
};

const MODE_COPY: Record<QuizMode, { label: string; detail: string; icon: string }> = {
  smart: { label: "Smart mix", detail: "A balanced mix that adapts to what you know", icon: "✦" },
  flashcards: { label: "Flashcards", detail: "Flip, recall and self-mark key ideas", icon: "▱" },
  quick: { label: "Quick quiz", detail: "Fast multiple-choice and true / false", icon: "✓" },
  challenge: { label: "Write & solve", detail: "Full written answers, reasoning and code", icon: "✎" },
  game: { label: "Mini games", detail: "Connect matching boxes and put steps in the right order", icon: "◇" },
  sprint: { label: "Recall sprint", detail: "8 rapid-fire questions with instant feedback", icon: "" },
};

type PracticeSource = "knowledge" | "material" | "custom";
type AiWrittenGrade = { score: 0 | 0.5 | 1; verdict: "correct" | "partial" | "review"; feedback: string };

function RecallSprintIcon() {
  return (
    <svg className="recall-sprint-icon" viewBox="0 0 28 28" aria-hidden="true">
      <path className="recall-sprint-track" d="M5.2 17.7c1.6 4.2 6.7 6.1 11 4.1 3.6-1.7 5.6-5.6 4.8-9.4" />
      <path className="recall-sprint-speed" d="M3.8 10.2h5.1M2.8 13.5h4.3M5.1 6.9h3.3" />
      <path className="recall-sprint-link" d="M11 9.8l4.1-2.2 4.1 2.4-1.1 4.5-4.4.8-2.7-3.4z" />
      <circle className="recall-sprint-node recall-sprint-node--core" cx="15.1" cy="7.6" r="1.65" />
      <circle className="recall-sprint-node" cx="19.2" cy="10" r="1.35" />
      <circle className="recall-sprint-node" cx="18.1" cy="14.5" r="1.35" />
      <circle className="recall-sprint-node" cx="13.7" cy="15.3" r="1.35" />
      <circle className="recall-sprint-node" cx="11" cy="11.9" r="1.35" />
    </svg>
  );
}

function quizModeIcon(mode: QuizMode) {
  return mode === "sprint" ? <RecallSprintIcon /> : MODE_COPY[mode].icon;
}

function cleanKey(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function attemptScore(record: SavedQuiz) {
  const attempt = record.attempt;
  if (!attempt?.total) return null;
  return Math.round((attempt.correct / attempt.total) * 100);
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

const GENERATION_STAGES = [
  "Reading your context",
  "Building the questions",
  "Finishing the quiz",
] as const;

function generationStageIndex(seconds: number) {
  if (seconds < 3) return 0;
  if (seconds < 8) return 1;
  return 2;
}

function generationStage(seconds: number) {
  return `${GENERATION_STAGES[generationStageIndex(seconds)]}…`;
}

function generationProgress(seconds: number) {
  if (seconds < 3) return 18 + seconds * 8;
  if (seconds < 8) return 42 + (seconds - 3) * 7;
  return Math.min(92, 77 + (seconds - 8) * 1.5);
}

function shuffleStable(values: string[], seed: string) {
  return [...values].sort((a, b) => {
    const hash = (text: string) => [...`${seed}:${text}`].reduce((sum, char) => ((sum * 31) + char.charCodeAt(0)) >>> 0, 7);
    return hash(a) - hash(b);
  });
}

function localDayNumber(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

function practiceStreak(records: SavedQuiz[]) {
  const days = new Set<number>();
  for (const record of records) {
    if (!record.attempt?.completedAt) continue;
    const day = localDayNumber(record.attempt.completedAt);
    if (day != null) days.add(day);
  }
  if (!days.size) return 0;
  const today = localDayNumber(new Date())!;
  let cursor = days.has(today) ? today : days.has(today - 1) ? today - 1 : -1;
  if (cursor < 0) return 0;
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}

function itemTypeLabel(type: QuizItem["type"]) {
  if (type === "short_answer") return "written response";
  if (type === "code_answer") return "code response";
  if (type === "true_false") return "true / false";
  if (type === "ordering") return "put in order";
  return type.replace(/_/g, " ");
}

type MatchLine = { left: string; right: string; x1: number; y1: number; x2: number; y2: number };

function MatchingGame({
  item,
  selectedLeft,
  answers,
  revealed,
  checkMessage,
  onSelectLeft,
  onSelectRight,
  onCheck,
  onReveal,
}: {
  item: QuizItem;
  selectedLeft: string;
  answers: Record<string, string>;
  revealed: boolean;
  checkMessage: string;
  onSelectLeft: (left: string) => void;
  onSelectRight: (right: string) => void;
  onCheck: () => void;
  onReveal: () => void;
}) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const leftRefs = useRef(new Map<string, HTMLButtonElement>());
  const rightRefs = useRef(new Map<string, HTMLButtonElement>());
  const [lines, setLines] = useState<MatchLine[]>([]);
  const rightOptions = useMemo(() => shuffleStable(item.pairs.map((pair) => pair.right), item.id), [item.id, item.pairs]);

  useEffect(() => {
    const update = () => {
      const board = boardRef.current;
      if (!board) return;
      const bounds = board.getBoundingClientRect();
      const next: MatchLine[] = [];
      for (const [left, right] of Object.entries(answers)) {
        const leftNode = leftRefs.current.get(left);
        const rightNode = rightRefs.current.get(right);
        if (!leftNode || !rightNode) continue;
        const a = leftNode.getBoundingClientRect();
        const b = rightNode.getBoundingClientRect();
        next.push({
          left,
          right,
          x1: a.right - bounds.left,
          y1: a.top + a.height / 2 - bounds.top,
          x2: b.left - bounds.left,
          y2: b.top + b.height / 2 - bounds.top,
        });
      }
      setLines(next);
    };

    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (boardRef.current) observer?.observe(boardRef.current);
    leftRefs.current.forEach((node) => observer?.observe(node));
    rightRefs.current.forEach((node) => observer?.observe(node));
    window.addEventListener("resize", update);
    const frame = window.requestAnimationFrame(update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.cancelAnimationFrame(frame);
    };
  }, [answers, item.id]);

  const complete = Object.keys(answers).length === item.pairs.length;

  return (
    <div className="quiz-matching">
      <div className="quiz-match-board" ref={boardRef}>
        <svg className="quiz-match-thread-layer" aria-hidden="true">
          {lines.map((line, index) => {
            const bend = Math.max(28, (line.x2 - line.x1) * .44);
            return <path key={`${line.left}:${line.right}`} className={`thread-${index % 5}`} d={`M ${line.x1} ${line.y1} C ${line.x1 + bend} ${line.y1}, ${line.x2 - bend} ${line.y2}, ${line.x2} ${line.y2}`} />;
          })}
        </svg>
        <div className="quiz-match-column quiz-match-column--left">
          <span>Choose a term</span>
          {item.pairs.map((pair, pairIndex) => {
            const selected = selectedLeft === pair.left;
            const matched = Boolean(answers[pair.left]);
            return (
              <button
                type="button"
                ref={(node) => { if (node) leftRefs.current.set(pair.left, node); else leftRefs.current.delete(pair.left); }}
                key={`${item.id}:left:${pairIndex}:${pair.left}`}
                className={`${selected ? "selected" : ""} ${matched ? "matched" : ""}`}
                onClick={() => !revealed && onSelectLeft(pair.left)}
                disabled={revealed}
                title={matched ? "Click to change this connection" : "Select this term"}
              >
                <MathText compactProse>{pair.left}</MathText>
                {matched ? <small>Connected · click to change</small> : null}
              </button>
            );
          })}
        </div>
        <div className="quiz-match-column quiz-match-column--right">
          <span>{selectedLeft ? "Choose its match" : "Select a term first"}</span>
          {rightOptions.map((right, rightIndex) => {
            const owner = Object.entries(answers).find(([, value]) => value === right)?.[0] || "";
            const used = Boolean(owner);
            return (
              <button
                type="button"
                ref={(node) => { if (node) rightRefs.current.set(right, node); else rightRefs.current.delete(right); }}
                key={`${item.id}:right:${rightIndex}:${right}`}
                className={`${used ? "used" : ""} ${selectedLeft ? "available" : ""}`}
                onClick={() => selectedLeft && !revealed && onSelectRight(right)}
                disabled={!selectedLeft || revealed}
                title={used && selectedLeft ? "Choose to reassign this match" : undefined}
              >
                <MathText compactProse>{right}</MathText>
                {used ? <small>Linked</small> : null}
              </button>
            );
          })}
        </div>
      </div>
      {checkMessage && !revealed ? <div className="quiz-match-retry"><span>↺</span><div><strong>Not quite yet</strong><small>{checkMessage}</small></div><button type="button" onClick={onReveal}>Show solution</button></div> : null}
      {!revealed ? <button type="button" className="quiz-match-check" disabled={!complete} onClick={onCheck}>{checkMessage ? "Check again" : "Check connections"}</button> : null}
    </div>
  );
}


function OrderingGame({
  item,
  order,
  revealed,
  checkMessage,
  onMove,
  onCheck,
  onReveal,
}: {
  item: QuizItem;
  order: string[];
  revealed: boolean;
  checkMessage: string;
  onMove: (index: number, direction: -1 | 1) => void;
  onCheck: () => void;
  onReveal: () => void;
}) {
  return (
    <div className="quiz-ordering">
      <div className="quiz-ordering-list">
        {order.map((step, index) => (
          <div className="quiz-ordering-card" key={`${item.id}:order:${index}:${step}`}>
            <span>{index + 1}</span>
            <div><MathText compactProse>{step}</MathText></div>
            <div className="quiz-ordering-controls">
              <button type="button" onClick={() => onMove(index, -1)} disabled={revealed || index === 0} aria-label={`Move step ${index + 1} up`}>↑</button>
              <button type="button" onClick={() => onMove(index, 1)} disabled={revealed || index === order.length - 1} aria-label={`Move step ${index + 1} down`}>↓</button>
            </div>
          </div>
        ))}
      </div>
      {checkMessage && !revealed ? <div className="quiz-match-retry"><span>↺</span><div><strong>Almost there</strong><small>{checkMessage}</small></div><button type="button" onClick={onReveal}>Show order</button></div> : null}
      {!revealed ? <button type="button" className="quiz-match-check" onClick={onCheck}>{checkMessage ? "Check again" : "Check order"}</button> : null}
    </div>
  );
}

export default function Quizzes({ authUser, profile, sessions, onKnowledgeUpdate }: Props) {
  const [saved, setSaved] = useState<SavedQuiz[]>([]);
  const [studyPlan, setStudyPlan] = useState<StudyPlanState>(() => defaultStudyPlan(profile.academicStage));
  const [ready, setReady] = useState(false);
  const [sectionVisible, setSectionVisible] = useState(false);
  const [request, setRequest] = useState("");
  const [mode, setMode] = useState<QuizMode>("smart");
  const [practiceSource, setPracticeSource] = useState<PracticeSource>("knowledge");
  const [studyFiles, setStudyFiles] = useState<File[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busySeconds, setBusySeconds] = useState(0);
  const [generationSummary, setGenerationSummary] = useState("");
  const [error, setError] = useState("");
  const [activeQuiz, setActiveQuiz] = useState<QuizSet | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, boolean>>({});
  const [scores, setScores] = useState<Record<string, number>>({});
  const [aiGrades, setAiGrades] = useState<Record<string, AiWrittenGrade>>({});
  const [gradingItemId, setGradingItemId] = useState("");
  const [choiceAnswers, setChoiceAnswers] = useState<Record<string, string>>({});
  const [shortAnswers, setShortAnswers] = useState<Record<string, string>>({});
  const [hintOpen, setHintOpen] = useState<Record<string, boolean>>({});
  const [matchingLeft, setMatchingLeft] = useState<Record<string, string>>({});
  const [matchingAnswers, setMatchingAnswers] = useState<Record<string, Record<string, string>>>({});
  const [matchingCheckMessage, setMatchingCheckMessage] = useState<Record<string, string>>({});
  const [orderingAnswers, setOrderingAnswers] = useState<Record<string, string[]>>({});
  const [orderingCheckMessage, setOrderingCheckMessage] = useState<Record<string, string>>({});
  const [summaryOpen, setSummaryOpen] = useState(false);
  const loadedIdentity = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const materialDropRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const identity = authUser?.uid || "guest";
    if (loadedIdentity.current === identity) return;
    loadedIdentity.current = identity;
    setSectionVisible(false);
    setReady(false);
    void (async () => {
      try {
        if (authUser) {
          const [cloudQuizzes, cloudPlan] = await Promise.all([
            loadCloudQuizzes(authUser.uid),
            loadCloudStudyPlan(authUser.uid),
          ]);
          setSaved(cloudQuizzes.flatMap((record) => {
            const quiz = normalizeQuizSet(record.quiz);
            return quiz ? [{ ...record, id: record.id || quiz.id, quiz }] : [];
          }).slice(0, 30));
          setStudyPlan(normalizeStudyPlan(cloudPlan, profile.academicStage));
        } else {
          try {
            const raw = localStorage.getItem(GUEST_QUIZZES_KEY);
            const records = raw ? JSON.parse(raw) : [];
            setSaved(Array.isArray(records) ? records.flatMap((record: SavedQuiz) => {
              const quiz = normalizeQuizSet(record.quiz);
              return quiz ? [{ ...record, id: record.id || quiz.id, quiz }] : [];
            }).slice(0, 30) : []);
          } catch { setSaved([]); }
          try {
            const rawPlan = localStorage.getItem(GUEST_PLAN_KEY) || localStorage.getItem(OLD_GUEST_PLAN_KEY);
            setStudyPlan(rawPlan ? normalizeStudyPlan(JSON.parse(rawPlan), profile.academicStage) : defaultStudyPlan(profile.academicStage));
          } catch { setStudyPlan(defaultStudyPlan(profile.academicStage)); }
        }
      } catch {
        setError("Practice history could not be loaded. You can still generate a new quiz.");
      } finally {
        setReady(true);
      }
    })();
  }, [authUser?.uid, profile.academicStage]);

  useEffect(() => {
    if (!ready) {
      setSectionVisible(false);
      return;
    }
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => setSectionVisible(true));
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [ready]);

  useEffect(() => {
    if (!busy) { setBusySeconds(0); return; }
    const started = Date.now();
    const timer = window.setInterval(() => setBusySeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const streakDays = useMemo(() => practiceStreak(saved), [saved]);

  const suggestions = useMemo(() => {
    const candidates: Array<PracticeSuggestion & { score: number }> = [];
    const seen = new Set<string>();
    const recent = [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10);

    for (let sessionIndex = 0; sessionIndex < recent.length; sessionIndex += 1) {
      const source = recent[sessionIndex].session;
      const evidenced = [...source.concepts]
        .filter((concept) => concept.evidenceCount > 0 || concept.lastEvidence)
        .sort((a, b) => a.mastery - b.mastery || b.evidenceCount - a.evidenceCount)
        .slice(0, 4);
      for (const concept of evidenced) {
        const key = `${cleanKey(source.subject)}:${cleanKey(concept.label)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const mastery = Math.round(concept.mastery);
        const mode: QuizMode = mastery >= 72 ? "challenge" : mastery <= 35 ? "flashcards" : "smart";
        candidates.push({
          id: `history:${source.id}:${concept.id}`,
          subject: source.subject,
          topic: concept.label,
          label: concept.label,
          reason: mastery <= 35 ? `Revisit a concept from ${source.topic}` : mastery >= 72 ? `Push this idea into transfer problems` : `Strengthen your recent work in ${source.topic}`,
          mode,
          request: `Create practice on ${source.subject}: ${concept.label}. Base it on my recent work on ${source.topic} and test genuine understanding, not trivia.`,
          mastery,
          score: 120 - mastery - sessionIndex * 5,
        });
      }
      if (!evidenced.length && source.topic) {
        const key = `${cleanKey(source.subject)}:${cleanKey(source.topic)}`;
        if (!seen.has(key)) {
          seen.add(key);
          candidates.push({ id: `topic:${source.id}`, subject: source.subject, topic: source.topic, label: source.topic, reason: "Turn a recent Socratic session into retrieval practice", mode: "smart", request: `Create an adaptive practice set about ${source.subject}: ${source.topic}, based on my recent SocraticMap session.`, score: 80 - sessionIndex * 5 });
        }
      }
    }

    const datedExamTopics = new Set(studyPlan.exams.filter((exam) => exam.date).flatMap((exam) => exam.topicIds));
    for (const subject of studyPlan.subjects) {
      subject.topics.forEach((topic, index) => {
        const key = `${cleanKey(subject.name)}:${cleanKey(topic.title)}`;
        if (seen.has(key)) return;
        seen.add(key);
        const examLinked = datedExamTopics.has(topic.id);
        candidates.push({
          id: `plan:${subject.id}:${topic.id}`,
          subject: subject.name,
          topic: topic.title,
          label: `${index + 1}. ${topic.title}`,
          reason: examLinked ? "This chapter is linked to a dated exam" : "This chapter is in your study plan",
          mode: topic.complexity === 3 ? "challenge" : "smart",
          request: `Create practice for ${subject.name}, chapter ${index + 1}: ${topic.title}. ${examLinked ? "It is part of an upcoming exam, so focus on exam-relevant understanding." : "Use a balanced mix of recall and application."}`,
          score: examLinked ? 75 : 40 - index,
        });
      });
    }

    const missed = saved.flatMap((record) => {
      const ids = new Set(record.attempt?.missedItemIds || []);
      return ids.size ? [{ record, missed: ids.size }] : [];
    }).slice(0, 3);
    for (const { record, missed: count } of missed) {
      const key = `retry:${cleanKey(record.quiz.subject)}:${cleanKey(record.quiz.topic)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({
        id: `quiz:${record.id}`,
        subject: record.quiz.subject,
        topic: record.quiz.topic,
        label: record.quiz.topic,
        reason: `${count} item${count === 1 ? "" : "s"} needed review in a previous set`,
        mode: "smart",
        request: `Create a fresh follow-up practice set on ${record.quiz.subject}: ${record.quiz.topic}. I previously needed review on some questions, so use new examples and focus on the underlying understanding.`,
        score: 105,
      });
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, 6).map(({ score: _score, ...item }) => item);
  }, [sessions, studyPlan, saved]);

  const recentLearning = useMemo(() => sessions.slice(0, 4).map(({ session, updatedAt }) => ({
    subject: session.subject,
    topic: session.topic,
    objective: session.objective,
    updatedAt,
    concepts: session.concepts.filter((concept) => concept.evidenceCount > 0 || concept.lastEvidence).slice(0, 4).map((concept) => ({
      label: concept.label,
      mastery: Math.round(concept.mastery),
      evidenceCount: concept.evidenceCount,
      lastEvidence: concept.lastEvidence || "",
    })),
  })), [sessions]);

  const studyContext = useMemo(() => ({
    subjects: studyPlan.subjects.map((subject) => ({ name: subject.name, topics: subject.topics.slice(0, 24).map((topic, index) => ({ chapter: index + 1, title: topic.title, complexity: topic.complexity })) })),
    exams: studyPlan.exams.map((exam) => {
      const subject = studyPlan.subjects.find((item) => item.id === exam.subjectId);
      return {
        title: exam.title,
        date: exam.date,
        subject: subject?.name || "",
        topics: subject?.topics.filter((topic) => exam.topicIds.includes(topic.id)).map((topic) => topic.title) || [],
      };
    }),
  }), [studyPlan]);

  function addStudyFiles(files: FileList | File[]) {
    const incoming = Array.from(files);
    const allowed = incoming.filter((file) => /^(application\/pdf|image\/(png|jpeg|jpg|webp))$/i.test(file.type) || /\.(pdf|png|jpe?g|webp)$/i.test(file.name));
    if (allowed.length !== incoming.length) setError("Use PDF, PNG, JPG, or WebP study material.");
    const next = [...studyFiles];
    for (const file of allowed) {
      if (file.size > 12 * 1024 * 1024) {
        setError(`${file.name} is over the 12 MB file limit.`);
        continue;
      }
      if (next.some((existing) => existing.name === file.name && existing.size === file.size)) continue;
      if (next.length >= 3) break;
      next.push(file);
    }
    if (next.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) {
      setError("Study material is limited to 20 MB in total.");
      return;
    }
    setStudyFiles(next.slice(0, 3));
    if (next.length) setPracticeSource("material");
  }

  function removeStudyFile(index: number) {
    setStudyFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
  }

  function extractClipboardStudyFiles(data: DataTransfer | null | undefined) {
    if (!data) return [] as File[];
    const imageItems = Array.from(data.items || []).filter((item) => item.kind === "file" && /^image\/(png|jpeg|webp)$/i.test(item.type));
    return imageItems.map((item, index) => {
      const blob = item.getAsFile();
      if (!blob) return null;
      const extension = /png/i.test(blob.type) ? "png" : /webp/i.test(blob.type) ? "webp" : "jpg";
      return new File([blob], `pasted-screenshot-${Date.now()}-${index + 1}.${extension}`, { type: blob.type });
    }).filter(Boolean) as File[];
  }

  function handleMaterialPaste(event: ReactClipboardEvent<HTMLElement>) {
    const files = extractClipboardStudyFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    setError("");
    addStudyFiles(files);
  }

  useEffect(() => {
    if (practiceSource !== "material") return;
    const handleWindowPaste = (event: ClipboardEvent) => {
      const files = extractClipboardStudyFiles(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      setError("");
      addStudyFiles(files);
      materialDropRef.current?.focus();
    };
    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [practiceSource, studyFiles]);

  async function updateKnowledgeFromQuiz(quiz: QuizSet, attempt?: QuizAttempt | null) {
    try {
      let delta: KnowledgeMapDelta;
      if (authUser) {
        delta = await mergeCloudKnowledgeQuiz(authUser.uid, quiz, attempt || null);
      } else {
        let current = emptyGlobalKnowledgeMap();
        try {
          const raw = localStorage.getItem(GUEST_MAP_KEY);
          current = raw ? normalizeGlobalKnowledgeMap(JSON.parse(raw)) : current;
        } catch { /* ignore malformed guest map */ }
        const next = mergeQuizIntoKnowledgeMap(current, quiz, attempt || null);
        localStorage.setItem(GUEST_MAP_KEY, JSON.stringify(next));
        delta = knowledgeMapDelta(current, next, attempt ? "practice-completed" : "practice-generated");
      }
      if (isNoteworthyKnowledgeDelta(delta)) onKnowledgeUpdate?.(delta);
    } catch {
      // Practice remains usable even if the durable map update is temporarily unavailable.
    }
  }

  async function persistRecord(record: SavedQuiz) {
    setSaved((current) => [record, ...current.filter((item) => item.id !== record.id)].slice(0, 30));
    try {
      if (authUser) await saveCloudQuiz(authUser.uid, record);
      else {
        const next = [record, ...saved.filter((item) => item.id !== record.id)].slice(0, 30);
        localStorage.setItem(GUEST_QUIZZES_KEY, JSON.stringify(next));
      }
    } catch {
      setError(authUser ? "The quiz works, but it could not be synced to your account." : "The quiz works, but its history could not be saved locally.");
    }
  }

  async function removeSavedQuiz(record: SavedQuiz) {
    setSaved((current) => current.filter((item) => item.id !== record.id));
    if (activeQuiz?.id === record.id) setActiveQuiz(null);
    try {
      if (authUser) await deleteCloudQuiz(authUser.uid, record.id);
      else localStorage.setItem(GUEST_QUIZZES_KEY, JSON.stringify(saved.filter((item) => item.id !== record.id)));
    } catch { setError("Could not remove that practice set from saved history."); }
  }

  function openQuiz(quiz: QuizSet) {
    const normalized = normalizeQuizSet(quiz);
    if (!normalized) {
      setError("That saved practice set is incomplete. Delete it and generate a fresh one.");
      return;
    }
    setError("");
    setActiveQuiz(normalized);
    setActiveIndex(0);
    setRevealed({});
    setResults({});
    setScores({});
    setAiGrades({});
    setGradingItemId("");
    setChoiceAnswers({});
    setShortAnswers({});
    setHintOpen({});
    setMatchingLeft({});
    setMatchingAnswers({});
    setMatchingCheckMessage({});
    setOrderingAnswers({});
    setOrderingCheckMessage({});
    setSummaryOpen(false);
  }


  async function generatePractice(customRequest = request, requestedMode = mode) {
    const typedRequest = customRequest.trim();
    const activeStudyFiles = practiceSource === "material" ? studyFiles : [];
    const clean = typedRequest || (practiceSource === "material" && activeStudyFiles.length
      ? "Use the attached material intelligently. Infer the topic and most useful practice from what is visible. If it is a map, ask about countries, regions, capitals, borders, or locations. If it is a biology, anatomy, or cell image, ask about structures, parts, and functions. If it contains labels, arrows, callouts, or numbered elements, turn them into identification questions. If it shows notes, formulas, worked examples, or textbook content, create recall and application questions from that visible content. Ground everything in the material itself."
      : "");
    const hasLearningContext = Boolean(suggestions.length || recentLearning.length || studyPlan.subjects.length);
    if (practiceSource === "custom" && !clean) {
      setError("Write what you want to practise first.");
      return;
    }
    if (!clean && !activeStudyFiles.length && !hasLearningContext) {
      setError("Tell SocraticMap what you want to practise or add study material first.");
      return;
    }
    if (practiceSource === "material" && !activeStudyFiles.length) {
      setError("Add a PDF or screenshot to build practice from your material.");
      return;
    }
    setGenerationSummary(clean || (activeStudyFiles.length ? `Practice from ${activeStudyFiles.map((file) => file.name).join(", ")}` : "Personalised practice from your learning history"));
    setBusy(true);
    setError("");
    pageRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 55000);
    try {
      const recentQuizPerformance = saved.slice(0, 4).map((record) => ({
        subject: record.quiz.subject,
        topic: record.quiz.topic,
        mode: record.quiz.mode,
        correct: record.attempt?.correct ?? null,
        total: record.attempt?.total ?? null,
        missed: record.attempt?.missedItemIds?.length ?? 0,
      }));
      const profileContext = {
        academicStage: profile.academicStage,
        courseProgramme: profile.courseProgramme,
        goals: profile.goals,
        detailPreference: profile.detailPreference,
      };
      let response: Response;
      if (activeStudyFiles.length) {
        const form = new FormData();
        form.set("request", clean);
        form.set("mode", requestedMode);
        form.set("profile", JSON.stringify(profileContext));
        form.set("recentLearning", JSON.stringify(recentLearning));
        form.set("studyContext", JSON.stringify(studyContext));
        form.set("recentQuizPerformance", JSON.stringify(recentQuizPerformance));
        activeStudyFiles.forEach((file) => form.append("files", file));
        response = await fetch("/api/quizzes/generate", { method: "POST", signal: controller.signal, body: form });
      } else {
        response = await fetch("/api/quizzes/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ request: clean, mode: requestedMode, profile: profileContext, recentLearning, studyContext, recentQuizPerformance }),
        });
      }
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || "Could not generate practice.");
      const quiz = normalizeQuizSet(payload.quiz);
      if (!quiz) throw new Error("The generated practice set was incomplete. Please try again.");
      const record: SavedQuiz = { id: quiz.id, quiz, attempt: null, updatedAt: quiz.createdAt };
      openQuiz(quiz);
      setRequest("");
      setStudyFiles([]);
      setBusy(false);
      void updateKnowledgeFromQuiz(quiz, null);
      void persistRecord(record);
    } catch (generationError) {
      if (generationError instanceof DOMException && generationError.name === "AbortError") {
        setError("Quiz generation took too long. Try again, or use a shorter request/material selection.");
      } else {
        setError(generationError instanceof Error ? generationError.message : "Could not generate practice.");
      }
    } finally {
      window.clearTimeout(timeout);
      setBusy(false);
    }
  }

  function chooseOption(item: QuizItem, option: string) {
    if (revealed[item.id]) return;
    setChoiceAnswers((current) => ({ ...current, [item.id]: option }));
    const correct = cleanKey(option) === cleanKey(item.answer);
    setResults((current) => ({ ...current, [item.id]: correct }));
    setScores((current) => ({ ...current, [item.id]: correct ? 1 : 0 }));
    setRevealed((current) => ({ ...current, [item.id]: true }));
  }

  function selfMark(item: QuizItem, correct: boolean) {
    setResults((current) => ({ ...current, [item.id]: correct }));
    setScores((current) => ({ ...current, [item.id]: correct ? 1 : 0 }));
    setRevealed((current) => ({ ...current, [item.id]: true }));
  }

  function selectMatchLeft(item: QuizItem, left: string) {
    if (revealed[item.id]) return;
    setMatchingAnswers((current) => {
      const nextForItem = { ...(current[item.id] || {}) };
      delete nextForItem[left];
      return { ...current, [item.id]: nextForItem };
    });
    setMatchingLeft((current) => ({ ...current, [item.id]: left }));
    setMatchingCheckMessage((current) => ({ ...current, [item.id]: "" }));
  }

  function chooseMatch(item: QuizItem, right: string) {
    const selectedLeft = matchingLeft[item.id];
    if (!selectedLeft || revealed[item.id]) return;
    setMatchingAnswers((current) => {
      const nextForItem = { ...(current[item.id] || {}) };
      for (const [left, value] of Object.entries(nextForItem)) {
        if (value === right) delete nextForItem[left];
      }
      nextForItem[selectedLeft] = right;
      return { ...current, [item.id]: nextForItem };
    });
    setMatchingLeft((current) => ({ ...current, [item.id]: "" }));
    setMatchingCheckMessage((current) => ({ ...current, [item.id]: "" }));
  }

  function checkMatching(item: QuizItem) {
    const answers = matchingAnswers[item.id] || {};
    const correct = item.pairs.length > 0 && item.pairs.every((pair) => answers[pair.left] === pair.right);
    if (!correct) {
      setMatchingCheckMessage((current) => ({ ...current, [item.id]: "Adjust any connection you want, then check again." }));
      return;
    }
    setMatchingCheckMessage((current) => ({ ...current, [item.id]: "" }));
    setResults((current) => ({ ...current, [item.id]: true }));
    setScores((current) => ({ ...current, [item.id]: 1 }));
    setRevealed((current) => ({ ...current, [item.id]: true }));
  }

  function revealMatchingSolution(item: QuizItem) {
    setMatchingCheckMessage((current) => ({ ...current, [item.id]: "" }));
    setResults((current) => ({ ...current, [item.id]: false }));
    setScores((current) => ({ ...current, [item.id]: 0 }));
    setRevealed((current) => ({ ...current, [item.id]: true }));
  }

  function initialOrdering(item: QuizItem) {
    const shuffled = shuffleStable(item.options, `${item.id}:ordering`);
    if (shuffled.length > 1 && shuffled.every((step, index) => cleanKey(step) === cleanKey(item.options[index]))) {
      return [...shuffled.slice(1), shuffled[0]];
    }
    return shuffled;
  }

  function moveOrdering(item: QuizItem, index: number, direction: -1 | 1) {
    if (revealed[item.id]) return;
    setOrderingAnswers((current) => {
      const order = [...(current[item.id] || initialOrdering(item))];
      const target = index + direction;
      if (target < 0 || target >= order.length) return current;
      [order[index], order[target]] = [order[target], order[index]];
      return { ...current, [item.id]: order };
    });
    setOrderingCheckMessage((current) => ({ ...current, [item.id]: "" }));
  }

  function checkOrdering(item: QuizItem) {
    const order = orderingAnswers[item.id] || initialOrdering(item);
    const correct = order.length === item.options.length && order.every((step, index) => cleanKey(step) === cleanKey(item.options[index]));
    if (!correct) {
      setOrderingAnswers((current) => current[item.id] ? current : { ...current, [item.id]: order });
      setOrderingCheckMessage((current) => ({ ...current, [item.id]: "Move any step you want, then check again." }));
      return;
    }
    setOrderingCheckMessage((current) => ({ ...current, [item.id]: "" }));
    setResults((current) => ({ ...current, [item.id]: true }));
    setScores((current) => ({ ...current, [item.id]: 1 }));
    setRevealed((current) => ({ ...current, [item.id]: true }));
  }

  function revealOrderingSolution(item: QuizItem) {
    setOrderingAnswers((current) => ({ ...current, [item.id]: [...item.options] }));
    setOrderingCheckMessage((current) => ({ ...current, [item.id]: "" }));
    setResults((current) => ({ ...current, [item.id]: false }));
    setScores((current) => ({ ...current, [item.id]: 0 }));
    setRevealed((current) => ({ ...current, [item.id]: true }));
  }

  async function gradeWrittenAnswer(item: QuizItem) {
    const learnerAnswer = (shortAnswers[item.id] || "").trim();
    if (!learnerAnswer || gradingItemId) return;
    setGradingItemId(item.id);
    setError("");
    try {
      const response = await fetch("/api/quizzes/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: item.type,
          prompt: item.prompt,
          learnerAnswer,
          modelAnswer: item.answer,
          explanation: item.explanation,
          codeLanguage: item.codeLanguage,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || "Could not grade this answer.");
      const rawScore = Number(payload?.grade?.score);
      const score: 0 | 0.5 | 1 = rawScore === 1 ? 1 : rawScore === 0.5 ? 0.5 : 0;
      const grade: AiWrittenGrade = {
        score,
        verdict: score === 1 ? "correct" : score === 0.5 ? "partial" : "review",
        feedback: String(payload?.grade?.feedback || "").trim() || (score === 1 ? "Correct." : score === 0.5 ? "Partly correct." : "This needs another look."),
      };
      setAiGrades((current) => ({ ...current, [item.id]: grade }));
      setScores((current) => ({ ...current, [item.id]: score }));
      setResults((current) => ({ ...current, [item.id]: score === 1 }));
      setRevealed((current) => ({ ...current, [item.id]: true }));
    } catch (gradeError) {
      setError(gradeError instanceof Error ? gradeError.message : "Could not grade this answer.");
    } finally {
      setGradingItemId("");
    }
  }

  function handleCodeTab(item: QuizItem, event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Tab" || revealed[item.id]) return;
    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const current = shortAnswers[item.id] || "";
    const next = `${current.slice(0, start)}  ${current.slice(end)}`;
    setShortAnswers((answers) => ({ ...answers, [item.id]: next }));
    window.requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = start + 2;
    });
  }

  async function finishQuiz() {
    if (!activeQuiz) return;
    const correct = activeQuiz.items.reduce((sum, item) => sum + (scores[item.id] ?? (results[item.id] === true ? 1 : 0)), 0);
    const missedItemIds = activeQuiz.items.filter((item) => (scores[item.id] ?? (results[item.id] === true ? 1 : 0)) < 1).map((item) => item.id);
    const attempt: QuizAttempt = {
      quizId: activeQuiz.id,
      completedAt: new Date().toISOString(),
      correct,
      total: activeQuiz.items.length,
      reviewedItemIds: activeQuiz.items.map((item) => item.id),
      missedItemIds,
    };
    const record: SavedQuiz = { id: activeQuiz.id, quiz: activeQuiz, attempt, updatedAt: attempt.completedAt };
    await persistRecord(record);
    void updateKnowledgeFromQuiz(activeQuiz, attempt);
    setSummaryOpen(true);
  }

  const currentItem = activeQuiz?.items[activeIndex] || null;
  const currentAnswered = currentItem ? scores[currentItem.id] !== undefined : false;
  const currentScore = currentItem ? scores[currentItem.id] : undefined;
  const completedCount = activeQuiz ? activeQuiz.items.filter((item) => scores[item.id] !== undefined).length : 0;
  const correctCount = activeQuiz ? activeQuiz.items.reduce((sum, item) => sum + (scores[item.id] ?? 0), 0) : 0;

  const playerView = activeQuiz ? (
        <section className="quiz-player">
          <header className="quiz-player-head">
            <div><span className="quiz-player-kicker">{activeQuiz.subject} · {MODE_COPY[activeQuiz.mode].label}</span><h2><MathText compactProse>{activeQuiz.title}</MathText></h2><p>{activeQuiz.subtitle}</p></div>
            <div className="quiz-player-meta"><span>~{activeQuiz.estimatedMinutes} min</span><strong>{Math.min(activeIndex + 1, activeQuiz.items.length)} / {activeQuiz.items.length}</strong></div>
          </header>
          <div className="quiz-progress-track"><i style={{ width: `${Math.round((completedCount / activeQuiz.items.length) * 100)}%` }}/></div>

          {summaryOpen ? (
            <div className="quiz-summary">
              <div className="quiz-summary-score"><span>Completed</span><strong>{Number.isInteger(correctCount) ? correctCount : correctCount.toFixed(1)}/{activeQuiz.items.length}</strong><small>{Math.round((correctCount / activeQuiz.items.length) * 100)}%</small></div>
              <div className="quiz-summary-copy"><span className="eyebrow">Practice complete</span><h3>{correctCount === activeQuiz.items.length ? "Clean run." : correctCount >= activeQuiz.items.length * .7 ? "Good work — now consolidate it." : "Useful signal. Let’s strengthen the gaps."}</h3><p>{activeQuiz.rationale}</p><div className="quiz-summary-actions"><button type="button" onClick={() => openQuiz(activeQuiz)}>Retry this set</button><button type="button" className="primary" onClick={() => { setRequest(`Create a fresh follow-up set on ${activeQuiz.subject}: ${activeQuiz.topic}. Focus especially on the ideas I still need to review, using different examples.`); setMode("smart"); setActiveQuiz(null); pageRef.current?.scrollTo({ top: 0, behavior: "smooth" }); }}>Generate follow-up</button></div></div>
            </div>
          ) : currentItem ? (
            <div className="quiz-question-shell" key={`${activeQuiz.id}:${currentItem.id}`}>
              <div className="quiz-question-top"><span>{itemTypeLabel(currentItem.type)}</span><small>Question {activeIndex + 1}</small></div>
              {currentItem.type !== "flashcard" ? <div className="quiz-question-prompt"><MathText compactProse>{currentItem.prompt}</MathText></div> : null}

              {(currentItem.type === "multiple_choice" || currentItem.type === "true_false") ? (
                <div className="quiz-options">{currentItem.options.map((option, index) => {
                  const chosen = choiceAnswers[currentItem.id] === option;
                  const isAnswer = revealed[currentItem.id] && cleanKey(option) === cleanKey(currentItem.answer);
                  const wrong = revealed[currentItem.id] && chosen && !isAnswer;
                  return <button type="button" key={`${option}-${index}`} className={`${chosen ? "chosen" : ""} ${isAnswer ? "correct" : ""} ${wrong ? "wrong" : ""}`} onClick={() => chooseOption(currentItem, option)} disabled={Boolean(revealed[currentItem.id])}><b>{String.fromCharCode(65 + index)}</b><MathText compactProse>{option}</MathText></button>;
                })}</div>
              ) : null}

              {currentItem.type === "flashcard" ? (
                <div className={`quiz-flashcard ${revealed[currentItem.id] ? "flipped" : ""}`}>
                  <button type="button" className="quiz-flashcard-card" aria-label={revealed[currentItem.id] ? "Flashcard answer" : "Flip flashcard to reveal the answer"} onClick={() => { if (!revealed[currentItem.id]) setRevealed((current) => ({ ...current, [currentItem.id]: true })); }}>
                    <span className="quiz-flashcard-inner">
                      <span className="quiz-flashcard-face quiz-flashcard-front"><span>Think first</span><strong><MathText compactProse>{currentItem.prompt}</MathText></strong><small>Click to flip</small></span>
                      <span className="quiz-flashcard-face quiz-flashcard-back"><span>Answer</span><strong><MathText compactProse>{currentItem.answer}</MathText></strong><small>How well did you recall it?</small></span>
                    </span>
                  </button>
                  {revealed[currentItem.id] && results[currentItem.id] === undefined ? <div className="quiz-self-mark"><button type="button" onClick={() => selfMark(currentItem, false)}>Need review</button><button type="button" className="primary" onClick={() => selfMark(currentItem, true)}>Got it</button></div> : null}
                </div>
              ) : null}

              {currentItem.type === "short_answer" ? (
                <div className="quiz-short-answer">
                  <textarea rows={5} placeholder="Write your full answer or reasoning…" value={shortAnswers[currentItem.id] || ""} onChange={(event) => setShortAnswers((current) => ({ ...current, [currentItem.id]: event.target.value }))} disabled={Boolean(revealed[currentItem.id])}/>
                  {!revealed[currentItem.id] ? <button type="button" className="quiz-ai-grade-button" disabled={!shortAnswers[currentItem.id]?.trim() || gradingItemId === currentItem.id} onClick={() => void gradeWrittenAnswer(currentItem)}>{gradingItemId === currentItem.id ? "AI is grading…" : "Check answer with AI"}</button> : <div className="quiz-model-answer"><span>Reference answer</span><MathText compactProse>{currentItem.answer}</MathText></div>}
                </div>
              ) : null}

              {currentItem.type === "code_answer" ? (() => {
                const codeValue = shortAnswers[currentItem.id] || "";
                const lineCount = Math.max(8, codeValue.split("\n").length);
                return <div className="quiz-code-answer">
                  <div className="quiz-code-editor">
                    <div className="quiz-code-toolbar"><span><i/><i/><i/></span><strong>{currentItem.codeLanguage || "code"}</strong><small>Tab inserts spaces</small></div>
                    <div className="quiz-code-body"><pre aria-hidden="true">{Array.from({ length: lineCount }, (_, index) => `${index + 1}`).join("\n")}</pre><textarea rows={Math.min(18, lineCount)} spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="Write your solution here…" value={codeValue} onKeyDown={(event) => handleCodeTab(currentItem, event)} onChange={(event) => setShortAnswers((current) => ({ ...current, [currentItem.id]: event.target.value }))} disabled={Boolean(revealed[currentItem.id])}/></div>
                  </div>
                  {!revealed[currentItem.id] ? <button type="button" className="quiz-code-reveal quiz-ai-grade-button" disabled={!codeValue.trim() || gradingItemId === currentItem.id} onClick={() => void gradeWrittenAnswer(currentItem)}>{gradingItemId === currentItem.id ? "AI is grading…" : "Run AI review"}</button> : <div className="quiz-model-answer quiz-code-model"><span>Reference solution · {currentItem.codeLanguage || "code"}</span><pre><code>{currentItem.answer}</code></pre></div>}
                </div>;
              })() : null}

              {currentItem.type === "matching" ? (
                <MatchingGame item={currentItem} selectedLeft={matchingLeft[currentItem.id] || ""} answers={matchingAnswers[currentItem.id] || {}} revealed={Boolean(revealed[currentItem.id])} checkMessage={matchingCheckMessage[currentItem.id] || ""} onSelectLeft={(left) => selectMatchLeft(currentItem, left)} onSelectRight={(right) => chooseMatch(currentItem, right)} onCheck={() => checkMatching(currentItem)} onReveal={() => revealMatchingSolution(currentItem)} />
              ) : null}

              {currentItem.type === "ordering" ? (
                <OrderingGame item={currentItem} order={orderingAnswers[currentItem.id] || initialOrdering(currentItem)} revealed={Boolean(revealed[currentItem.id])} checkMessage={orderingCheckMessage[currentItem.id] || ""} onMove={(index, direction) => moveOrdering(currentItem, index, direction)} onCheck={() => checkOrdering(currentItem)} onReveal={() => revealOrderingSolution(currentItem)} />
              ) : null}

              {!revealed[currentItem.id] && currentItem.hint ? <div className="quiz-hint"><button type="button" onClick={() => setHintOpen((current) => ({ ...current, [currentItem.id]: !current[currentItem.id] }))}>{hintOpen[currentItem.id] ? "Hide hint" : "Need a hint?"}</button>{hintOpen[currentItem.id] ? <p><MathText compactProse>{currentItem.hint}</MathText></p> : null}</div> : null}

              {revealed[currentItem.id] && currentScore !== undefined ? (() => {
                const aiGrade = aiGrades[currentItem.id];
                const feedbackKind = currentScore === 1 ? "correct" : currentScore === 0.5 ? "partial" : "review";
                const title = aiGrade ? (currentScore === 1 ? "Correct" : currentScore === 0.5 ? "Partly correct" : "Needs review") : (currentScore === 1 ? "Correct" : "Review this one");
                const feedback = aiGrade?.feedback || currentItem.explanation;
                return <div className={`quiz-feedback ${feedbackKind}`}><span>{currentScore === 1 ? "✓" : currentScore === 0.5 ? "½" : "↺"}</span><div><div className="quiz-feedback-title"><strong>{title}</strong><b>{currentScore === 1 ? "+1 point" : currentScore === 0.5 ? "+0.5 point" : "+0 points"}</b></div><p className="quiz-feedback-copy"><MathText compactProse>{feedback}</MathText></p>{currentItem.type === "matching" && currentScore < 1 ? <div className="quiz-match-solution">{currentItem.pairs.map((pair, pairIndex) => <small key={`${currentItem.id}:solution:${pairIndex}:${pair.left}`}><MathText compactProse>{`${pair.left} → ${pair.right}`}</MathText></small>)}</div> : null}{currentItem.type === "ordering" && currentScore < 1 ? <div className="quiz-order-solution"><span>Correct order</span>{currentItem.options.map((step, index) => <small key={`${currentItem.id}:order-solution:${index}`}><b>{index + 1}</b><MathText compactProse>{step}</MathText></small>)}</div> : null}</div></div>;
              })() : null}

              <footer className="quiz-question-footer"><button type="button" onClick={() => setActiveIndex((index) => Math.max(0, index - 1))} disabled={activeIndex === 0}>← Previous</button><span>{currentAnswered ? (currentScore === 1 ? "Correct · 1 point" : currentScore === 0.5 ? "Partly correct · 0.5 point" : "Review · 0 points") : gradingItemId === currentItem.id ? "AI is grading your answer…" : "Answer to continue"}</span>{activeIndex === activeQuiz.items.length - 1 ? <button type="button" className="primary" onClick={() => void finishQuiz()} disabled={!currentAnswered}>Finish</button> : <button type="button" className="primary" onClick={() => setActiveIndex((index) => Math.min(activeQuiz.items.length - 1, index + 1))} disabled={!currentAnswered}>Next →</button>}</footer>
            </div>
          ) : null}
        </section>
      ) : null;

  if (!ready) return <div className="quiz-page quiz-loading"><span className="mic-spinner"/><strong>Loading practice…</strong></div>;

  if (busy) {
    return (
      <div ref={pageRef} className={`quiz-page quiz-generating-page socratic-loaded-section ${sectionVisible ? "is-visible" : ""}`} role="status" aria-live="polite" aria-label="Generating your quiz">
        <section className="quiz-generating-inline">
          <div className="quiz-generating-icon" aria-hidden="true"><span>✦</span></div>
          <span className="eyebrow">Generating quiz</span>
          <h1>{generationStage(busySeconds)}</h1>
          <p>This should usually take only a few seconds. Your quiz will open automatically.</p>
          {generationSummary ? <div className="quiz-generating-topic"><small>Practising</small><strong>{generationSummary.length > 120 ? `${generationSummary.slice(0, 117)}…` : generationSummary}</strong></div> : null}
          <div className="quiz-generating-bar" aria-label={`Generation approximately ${Math.round(generationProgress(busySeconds))}% complete`}><i style={{ width: `${generationProgress(busySeconds)}%` }}/></div>
          <div className="quiz-generating-status"><span>{busySeconds}s</span><strong>{GENERATION_STAGES[generationStageIndex(busySeconds)]}</strong></div>
        </section>
      </div>
    );
  }

  if (activeQuiz) {
    return (
      <div ref={pageRef} className={`quiz-page quiz-play-page socratic-loaded-section ${sectionVisible ? "is-visible" : ""}`}>
        <div className="quiz-play-toolbar">
          <button type="button" onClick={() => { setActiveQuiz(null); setSummaryOpen(false); }}><span>←</span> Practice studio</button>
          <div className="quiz-play-toolbar-right"><div className="quiz-streak-pill" title="Consecutive practice days"><span>🔥</span><strong>{streakDays}</strong><small>day streak</small></div><div className="quiz-play-context"><span>{activeQuiz.subject}</span><strong>{MODE_COPY[activeQuiz.mode]?.label || "Practice"}</strong></div></div>
        </div>
        {playerView}
      </div>
    );
  }

  return (
    <div ref={pageRef} className={`quiz-page socratic-loaded-section ${sectionVisible ? "is-visible" : ""}`}>

      <header className="quiz-header">
        <div>
          <span className="eyebrow">Adaptive practice</span>
          <h1>Quizzes</h1>
          <p>Generate practice from what you have learned, or ask for anything you want to train right now.</p>
        </div>
        <div className="quiz-header-actions">
          <div className="quiz-header-stat">
            <span>Practice history</span>
            <strong>{saved.length}</strong>
            <small>{saved.some((record) => record.attempt) ? `Last score ${attemptScore(saved.find((record) => record.attempt)!) ?? 0}%` : "Ready when you are"}</small>
          </div>
          <div className={`quiz-streak-card ${streakDays ? "active" : ""}`} title="Complete practice on consecutive days to grow your streak">
            <span className="quiz-streak-flame">🔥</span><div><small>Practice streak</small><strong>{streakDays} {streakDays === 1 ? "day" : "days"}</strong><span>{streakDays ? "Keep it alive today" : "Start your streak today"}</span></div>
          </div>
        </div>
      </header>

      {error ? <div className="quiz-error"><strong>Practice note</strong><span>{error}</span><button type="button" onClick={() => setError("")}>×</button></div> : null}

      {suggestions.length ? (
        <section className="quiz-suggestions">
          <div className="quiz-section-heading"><div><span className="eyebrow">Based on your learning</span><h2>Suggested practice</h2></div><small>Uses recent chats, concept evidence, your syllabus and previous quiz results.</small></div>
          <div className="quiz-suggestion-grid">
            {suggestions.map((suggestion, suggestionIndex) => <button type="button" className="quiz-suggestion-card" key={`${suggestion.id}-${suggestionIndex}`} disabled={busy} onClick={() => { setPracticeSource("knowledge"); setMode(suggestion.mode); setRequest(suggestion.request); window.setTimeout(() => document.querySelector(".quiz-builder")?.scrollIntoView({ behavior: "smooth", block: "center" }), 40); }}>
              <span className="quiz-suggestion-subject">{suggestion.subject}</span>
              <strong><MathText compactProse>{suggestion.label}</MathText></strong>
              <small>{suggestion.reason}</small>
              <i>{MODE_COPY[suggestion.mode].label} →</i>
            </button>)}
          </div>
        </section>
      ) : (
        <section className="quiz-no-context"><span>◇</span><div><strong>No learning history yet</strong><p>That is completely fine. Tell SocraticMap what you want to practise and it will build the set from scratch.</p></div></section>
      )}

      <section className="quiz-builder quiz-practice-studio">
        <div className="quiz-builder-copy">
          <span className="eyebrow">Practice studio</span>
          <h2>Build the way you want to study</h2>
          <p>Start from what SocraticMap already knows, upload your own material, or simply type what you want to practise.</p>
        </div>

        <div className="quiz-source-grid" aria-label="Choose practice source">
          <button type="button" className={practiceSource === "knowledge" ? "active" : ""} onClick={() => setPracticeSource("knowledge")}>
            <b>◎</b><span><strong>Your knowledge</strong><small>Recent learning, weak spots, study plan and quiz history</small></span><i>{recentLearning.length || studyPlan.subjects.length ? "Ready" : "No history yet"}</i>
          </button>
          <button type="button" className={practiceSource === "material" ? "active" : ""} onClick={() => { setPracticeSource("material"); window.setTimeout(() => materialDropRef.current?.focus(), 20); }}>
            <b>▤</b><span><strong>PDF or screenshot</strong><small>Turn notes, slides, textbook pages or a capture into practice</small></span><i>{studyFiles.length ? `${studyFiles.length} attached` : "Add material"}</i>
          </button>
          <button type="button" className={practiceSource === "custom" ? "active" : ""} onClick={() => setPracticeSource("custom")}>
            <b>✎</b><span><strong>Ask for anything</strong><small>“I want to practise X”, a chapter, skill or exact exercise style</small></span><i>Free request</i>
          </button>
        </div>

        {practiceSource === "knowledge" && suggestions.length ? (
          <div className="quiz-knowledge-picks">
            <span>Quick pick from your learning</span>
            <div>{suggestions.slice(0, 5).map((suggestion, suggestionIndex) => <button type="button" key={`pick-${suggestion.id}-${suggestionIndex}`} className={request === suggestion.request ? "active" : ""} onClick={() => { setRequest(suggestion.request); setMode(suggestion.mode); }}><strong><MathText compactProse>{suggestion.label}</MathText></strong><small>{suggestion.subject}{suggestion.mastery != null ? ` · ${suggestion.mastery}%` : ""}</small></button>)}</div>
          </div>
        ) : null}

        {practiceSource === "material" ? (
          <div
            ref={materialDropRef}
            tabIndex={0}
            className={`quiz-material-drop ${draggingFiles ? "dragging" : ""} ${studyFiles.length ? "has-files" : ""}`}
            onPaste={handleMaterialPaste}
            onDragEnter={(event) => { event.preventDefault(); setDraggingFiles(true); }}
            onDragOver={(event) => { event.preventDefault(); setDraggingFiles(true); }}
            onDragLeave={(event) => { if (event.currentTarget === event.target) setDraggingFiles(false); }}
            onDrop={(event) => { event.preventDefault(); setDraggingFiles(false); addStudyFiles(event.dataTransfer.files); }}
          >
            <input ref={fileInputRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" multiple onChange={(event) => { if (event.target.files) addStudyFiles(event.target.files); event.currentTarget.value = ""; }} />
            <button type="button" className="quiz-material-add" onClick={() => fileInputRef.current?.click()}>
              <span>＋</span><div><strong>{studyFiles.length ? "Add another file" : "Drop material here, choose files, or paste a screenshot"}</strong><small>PDF, PNG, JPG or WebP · up to 3 files · 20 MB total · Ctrl/Cmd + V supported</small></div>
            </button>
            <small className="quiz-material-paste-hint">Tip: copy a screenshot and press Ctrl/Cmd + V while this section is open.</small>
            {studyFiles.length ? <div className="quiz-material-files">{studyFiles.map((file, index) => <div key={`${file.name}-${file.size}-${index}`}><span>{/pdf/i.test(file.type) || /\.pdf$/i.test(file.name) ? "PDF" : "IMG"}</span><div><strong>{file.name}</strong><small>{(file.size / (1024 * 1024)).toFixed(file.size > 1024 * 1024 ? 1 : 2)} MB</small></div><button type="button" aria-label={`Remove ${file.name}`} onClick={() => removeStudyFile(index)}>×</button></div>)}</div> : null}
          </div>
        ) : null}

        <label className="quiz-request-box quiz-request-box--studio">
          <span className="quiz-request-label">{practiceSource === "material" ? "What should I focus on in this material or screenshot? (optional)" : practiceSource === "knowledge" ? "Tell me what to target (optional)" : "What do you want to practise?"}</span>
          <textarea value={request} onChange={(event) => setRequest(event.target.value)} maxLength={1800} rows={3} placeholder={practiceSource === "material" ? "e.g. Focus on the labels in the screenshot, then test application" : practiceSource === "knowledge" ? "e.g. Focus on the concepts I still hesitate on" : "e.g. I want to practise quadratic equations, especially completing the square"}/>
          <span className="quiz-request-count">{request.length}/1800</span>
        </label>

        <div className="quiz-format-heading"><div><span className="eyebrow">Study format</span><h3>How do you want to practise?</h3></div><small>You can regenerate the same topic in a different format later.</small></div>
        <div className="quiz-mode-grid quiz-mode-grid--studio" aria-label="Practice format">
          {(Object.keys(MODE_COPY) as QuizMode[]).map((item) => <button type="button" className={mode === item ? "active" : ""} key={item} onClick={() => setMode(item)} disabled={busy}><b className={item === "sprint" ? "quiz-mode-symbol quiz-mode-symbol--sprint" : "quiz-mode-symbol"}>{quizModeIcon(item)}</b><span><strong>{MODE_COPY[item].label}</strong><small>{MODE_COPY[item].detail}</small></span>{mode === item ? <i>Selected</i> : null}</button>)}
        </div>
        <button type="button" className="quiz-generate-button quiz-generate-button--studio" disabled={busy || (practiceSource === "material" ? !studyFiles.length : practiceSource === "custom" ? !request.trim() : (!request.trim() && !recentLearning.length && !studyPlan.subjects.length))} onClick={() => void generatePractice()}>
          <span>✦</span><span><strong>Build my practice</strong><small>{practiceSource === "material" ? `Use ${studyFiles.length || "your"} attached file${studyFiles.length === 1 ? "" : "s"} or pasted screenshot${studyFiles.length === 1 ? "" : "s"}` : practiceSource === "knowledge" ? "Adapt it to what SocraticMap already knows about you" : "Generate it from your request"}</small></span><b>→</b>
        </button>
      </section>


      {saved.length ? <section className="quiz-history"><div className="quiz-section-heading"><div><span className="eyebrow">Saved practice</span><h2>Recent sets</h2></div><small>Synced to your account when you are signed in.</small></div><div className="quiz-history-grid">{saved.slice(0, 8).map((record, recordIndex) => { const score = attemptScore(record); return <article key={`${record.id}-${recordIndex}`}><button type="button" className="quiz-history-open" onClick={() => openQuiz(record.quiz)}><span className={record.quiz.mode === "sprint" ? "quiz-history-mode-icon quiz-history-mode-icon--sprint" : "quiz-history-mode-icon"}>{quizModeIcon(record.quiz.mode)}</span><div><strong><MathText compactProse>{record.quiz.title}</MathText></strong><small>{record.quiz.subject} · {record.quiz.items.length} items · {formatDate(record.updatedAt)}</small></div><b>{score == null ? "Open" : `${score}%`}</b></button><button type="button" className="quiz-history-delete" onClick={() => void removeSavedQuiz(record)} aria-label={`Delete ${record.quiz.title}`}>×</button></article>; })}</div></section> : null}
    </div>
  );
}
