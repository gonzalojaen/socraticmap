"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LearnerProfile } from "@/lib/types";
import type { SignedInUser } from "@/lib/firebase-client";
import { loadCloudStudyPlan, mergeCloudKnowledgeStudyPlan, saveCloudStudyPlan } from "@/lib/firebase-client";
import { mergeStudyPlanIntoKnowledgeMap, normalizeGlobalKnowledgeMap } from "@/lib/global-knowledge";
import {
  WEEKDAY_KEYS,
  WEEKDAY_LABELS,
  dateLabel,
  defaultStudyPlan,
  generateStudySchedule,
  normalizeStudyPlan,
  type AvailabilityLevel,
  type SessionStatus,
  type StudyAssignment,
  type StudyBlock,
  type StudyExam,
  type StudyPlanState,
  type StudySubject,
  type StudyTopic,
  type TopicComplexity,
  type WeekdayKey,
} from "@/lib/study-plan";

const GUEST_PLAN_KEY = "socraticmap-guest-study-plan-v2";
const OLD_GUEST_PLAN_KEY = "socraticmap-guest-study-plan-v1";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const AVAILABILITY_LABELS: Record<AvailabilityLevel, string> = { 0: "Off", 1: "Light", 2: "Free", 3: "Very free" };

function makeId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function isoLocal(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function monthTitle(date: Date) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(date);
}

function weekTitle(date: Date) {
  const start = startOfWeek(date);
  const end = endOfWeek(date);
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  const startLabel = new Intl.DateTimeFormat("en-US", sameMonth ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }).format(start);
  const endLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(end);
  return `${startLabel} – ${endLabel}`;
}

function shiftDays(date: Date, amount: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function weekCalendarDays(anchor: Date) {
  const start = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, index) => shiftDays(start, index));
}

function startOfWeek(date: Date) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  copy.setDate(copy.getDate() + (day === 0 ? -6 : 1 - day));
  return copy;
}

function endOfWeek(date: Date) {
  const start = startOfWeek(date);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return end;
}

function addMonths(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function calendarDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const gridStart = startOfWeek(first);
  const gridEnd = endOfWeek(last);
  const days: Date[] = [];
  for (let cursor = new Date(gridStart); cursor <= gridEnd; cursor.setDate(cursor.getDate() + 1)) days.push(new Date(cursor));
  return days;
}

function blockTypeLabel(type: StudyBlock["type"]) {
  if (type === "learn") return "Learn";
  if (type === "practice") return "Practice";
  if (type === "review") return "Review";
  if (type === "exam") return "Exam";
  if (type === "assignment") return "Work";
  if (type === "deadline") return "Due";
  if (type === "reminder") return "Reminder";
  return "Catch up";
}

function normalizeName(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function nextHardDate(plan: StudyPlanState) {
  const today = isoLocal(new Date());
  const items = [
    ...plan.exams.filter((item) => item.date).map((item) => ({ date: item.date, title: item.title, kind: "Exam" })),
    ...plan.assignments.filter((item) => item.dueDate).map((item) => ({ date: item.dueDate, title: item.title, kind: "Assignment" })),
  ].filter((item) => item.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  return items[0] || null;
}

function fileSummary(files: File[]) {
  if (!files.length) return "No PDFs attached";
  return `${files.length} PDF${files.length === 1 ? "" : "s"} attached`;
}

export default function StudyPlan({ authUser, profile }: { authUser: SignedInUser | null; profile: LearnerProfile }) {
  const [plan, setPlan] = useState<StudyPlanState>(() => defaultStudyPlan(profile.academicStage));
  const [ready, setReady] = useState(false);
  const [sectionVisible, setSectionVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [calendarView, setCalendarView] = useState<"month" | "week">("month");
  const [selectedDate, setSelectedDate] = useState(() => isoLocal(new Date()));
  const [expandedSubjectId, setExpandedSubjectId] = useState<string | null>(null);
  const [expandedAssignmentId, setExpandedAssignmentId] = useState<string | null>(null);
  const [topicDrafts, setTopicDrafts] = useState<Record<string, string>>({});
  const [bulkDrafts, setBulkDrafts] = useState<Record<string, string>>({});
  const [showBulkFor, setShowBulkFor] = useState<string | null>(null);
  const [showAdvancedCapacity, setShowAdvancedCapacity] = useState(false);
  const [planPulse, setPlanPulse] = useState(false);
  const [aiWizardOpen, setAiWizardOpen] = useState(false);
  const [aiWizardBusy, setAiWizardBusy] = useState(false);
  const [aiWizardError, setAiWizardError] = useState("");
  const [aiWizardNote, setAiWizardNote] = useState("");
  const [aiFiles, setAiFiles] = useState<File[]>([]);
  const [aiAnswers, setAiAnswers] = useState({ extra: "" });
  const [editorPanel, setEditorPanel] = useState<"subjects" | "exams" | "assignments" | null>(null);
  const [assignmentFiles, setAssignmentFiles] = useState<Record<string, File | null>>({});
  const [assignmentAiBusy, setAssignmentAiBusy] = useState<string | null>(null);
  const [assignmentAiNotes, setAssignmentAiNotes] = useState<Record<string, string>>({});
  const [assignmentAiError, setAssignmentAiError] = useState<Record<string, string>>({});
  const loadedIdentityRef = useRef<string | null>(null);
  const skipFirstSaveRef = useRef(true);

  useEffect(() => {
    const identity = authUser?.uid || "guest";
    if (loadedIdentityRef.current === identity) return;
    loadedIdentityRef.current = identity;
    setSectionVisible(false);
    setReady(false);
    setSaveError("");
    skipFirstSaveRef.current = true;

    void (async () => {
      try {
        if (authUser) {
          const guestRaw = localStorage.getItem(GUEST_PLAN_KEY) || localStorage.getItem(OLD_GUEST_PLAN_KEY);
          const cloud = await loadCloudStudyPlan(authUser.uid);
          let guest: StudyPlanState | null = null;
          try { if (guestRaw) guest = normalizeStudyPlan(JSON.parse(guestRaw), profile.academicStage); } catch { /* optional local cache */ }
          const resolved = cloud ? normalizeStudyPlan(cloud, profile.academicStage) : guest || defaultStudyPlan(profile.academicStage);
          setPlan(resolved);
          if (!cloud && guest) {
            await saveCloudStudyPlan(authUser.uid, resolved);
            localStorage.removeItem(GUEST_PLAN_KEY);
            localStorage.removeItem(OLD_GUEST_PLAN_KEY);
          }
        } else {
          const raw = localStorage.getItem(GUEST_PLAN_KEY) || localStorage.getItem(OLD_GUEST_PLAN_KEY);
          if (raw) {
            try { setPlan(normalizeStudyPlan(JSON.parse(raw), profile.academicStage)); }
            catch { setPlan(defaultStudyPlan(profile.academicStage)); }
          } else setPlan(defaultStudyPlan(profile.academicStage));
        }
      } catch {
        setSaveError("Study plan could not be loaded. Your current edits will stay on this device.");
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
    if (!ready) return;
    if (skipFirstSaveRef.current) { skipFirstSaveRef.current = false; return; }
    setPlanPulse(false);
    const pulseFrame = window.requestAnimationFrame(() => setPlanPulse(true));
    const pulseTimer = window.setTimeout(() => setPlanPulse(false), 450);
    const saveTimer = window.setTimeout(async () => {
      setSaving(true);
      setSaveError("");
      try {
        if (authUser) {
          await Promise.all([saveCloudStudyPlan(authUser.uid, plan), mergeCloudKnowledgeStudyPlan(authUser.uid, plan)]);
        } else {
          localStorage.setItem(GUEST_PLAN_KEY, JSON.stringify(plan));
          try {
            const rawMap = localStorage.getItem("socraticmap-guest-knowledge-map-v1");
            const currentMap = rawMap ? normalizeGlobalKnowledgeMap(JSON.parse(rawMap)) : null;
            localStorage.setItem("socraticmap-guest-knowledge-map-v1", JSON.stringify(mergeStudyPlanIntoKnowledgeMap(currentMap, plan)));
          } catch { /* knowledge-map cache is optional */ }
        }
      } catch {
        if (!authUser) {
          try { localStorage.setItem(GUEST_PLAN_KEY, JSON.stringify(plan)); } catch { /* local storage may be unavailable */ }
        }
        setSaveError(authUser ? "Cloud sync failed. Check Firestore rules or your connection." : "Could not save this plan locally.");
      } finally { setSaving(false); }
    }, 650);
    return () => {
      window.cancelAnimationFrame(pulseFrame);
      window.clearTimeout(pulseTimer);
      window.clearTimeout(saveTimer);
    };
  }, [plan, ready, authUser?.uid]);

  const generated = useMemo(() => generateStudySchedule(plan), [plan]);
  const subjectById = useMemo(() => new Map(plan.subjects.map((subject) => [subject.id, subject])), [plan.subjects]);
  const blocksByDate = useMemo(() => {
    const map = new Map<string, StudyBlock[]>();
    generated.blocks.forEach((block) => map.set(block.date, [...(map.get(block.date) || []), block]));
    return map;
  }, [generated.blocks]);
  const selectedDateObject = useMemo(() => parseLocalDate(selectedDate) || new Date(), [selectedDate]);
  const days = useMemo(() => calendarView === "month" ? calendarDays(month) : weekCalendarDays(selectedDateObject), [calendarView, month, selectedDateObject]);
  const selectedBlocks = blocksByDate.get(selectedDate) || [];
  const upcoming = nextHardDate(plan);
  const today = new Date();
  const thisWeekStart = isoLocal(startOfWeek(today));
  const thisWeekEnd = isoLocal(endOfWeek(today));
  const actionableThisWeek = generated.blocks.filter((block) => block.date >= thisWeekStart && block.date <= thisWeekEnd && !["exam", "deadline", "reminder"].includes(block.type));
  const thisWeekDone = actionableThisWeek.filter((block) => plan.sessionStatuses[block.id] === "done").length;
  const thisWeekMissed = actionableThisWeek.filter((block) => plan.sessionStatuses[block.id] === "missed").length;
  const coverage = generated.totalLearningBlocks ? Math.min(100, Math.round((generated.scheduledLearningBlocks / generated.totalLearningBlocks) * 100)) : 0;
  const blocked = new Set(plan.blockedDates);

  function patchPlan(patch: Partial<StudyPlanState>) {
    setPlan((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }));
  }

  function updateSubject(id: string, updater: (subject: StudySubject) => StudySubject) {
    setPlan((current) => ({ ...current, subjects: current.subjects.map((subject) => subject.id === id ? updater(subject) : subject), updatedAt: new Date().toISOString() }));
  }

  function addSubject() {
    const id = makeId("subject");
    const subject: StudySubject = { id, name: `Subject ${plan.subjects.length + 1}`, notes: "", topics: [] };
    patchPlan({ subjects: [...plan.subjects, subject] });
    setExpandedSubjectId(id);
  }

  function removeSubject(id: string) {
    setPlan((current) => ({
      ...current,
      subjects: current.subjects.filter((subject) => subject.id !== id),
      exams: current.exams.filter((exam) => exam.subjectId !== id),
      assignments: current.assignments.filter((assignment) => assignment.subjectId !== id),
      updatedAt: new Date().toISOString(),
    }));
    if (expandedSubjectId === id) setExpandedSubjectId(null);
  }

  function addTopic(subjectId: string, raw?: string) {
    const title = (raw ?? topicDrafts[subjectId] ?? "").trim();
    if (!title) return;
    updateSubject(subjectId, (subject) => ({ ...subject, topics: [...subject.topics, { id: makeId("topic"), title: title.slice(0, 160), complexity: 2 }] }));
    setTopicDrafts((current) => ({ ...current, [subjectId]: "" }));
  }

  function addBulkTopics(subjectId: string) {
    const raw = bulkDrafts[subjectId] || "";
    const titles = raw.split(/\n|;/).map((item) => item.replace(/^[-•\d.)\s]+/, "").trim()).filter(Boolean).slice(0, 80);
    if (!titles.length) return;
    updateSubject(subjectId, (subject) => ({
      ...subject,
      topics: [...subject.topics, ...titles.map((title) => ({ id: makeId("topic"), title: title.slice(0, 160), complexity: 2 as TopicComplexity }))].slice(0, 100),
    }));
    setBulkDrafts((current) => ({ ...current, [subjectId]: "" }));
    setShowBulkFor(null);
  }

  function removeTopic(subjectId: string, topicId: string) {
    setPlan((current) => ({
      ...current,
      subjects: current.subjects.map((subject) => subject.id === subjectId ? { ...subject, topics: subject.topics.filter((topic) => topic.id !== topicId) } : subject),
      exams: current.exams.map((exam) => ({ ...exam, topicIds: exam.topicIds.filter((id) => id !== topicId) })),
      updatedAt: new Date().toISOString(),
    }));
  }

  function setTopicComplexity(subjectId: string, topicId: string, complexity: TopicComplexity) {
    updateSubject(subjectId, (subject) => ({ ...subject, topics: subject.topics.map((topic) => topic.id === topicId ? { ...topic, complexity } : topic) }));
  }

  function moveTopic(subjectId: string, topicId: string, direction: -1 | 1) {
    updateSubject(subjectId, (subject) => {
      const topics = [...subject.topics];
      const index = topics.findIndex((topic) => topic.id === topicId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= topics.length) return subject;
      [topics[index], topics[target]] = [topics[target], topics[index]];
      return { ...subject, topics };
    });
  }

  function addExam() {
    const firstSubject = plan.subjects[0];
    const exam: StudyExam = { id: makeId("exam"), subjectId: firstSubject?.id || "", title: firstSubject ? `${firstSubject.name} exam` : "Exam", date: "", topicIds: [] };
    patchPlan({ exams: [...plan.exams, exam] });
  }

  function updateExam(id: string, patch: Partial<StudyExam>) {
    setPlan((current) => ({ ...current, exams: current.exams.map((exam) => exam.id === id ? { ...exam, ...patch } : exam), updatedAt: new Date().toISOString() }));
  }

  function removeExam(id: string) {
    patchPlan({ exams: plan.exams.filter((exam) => exam.id !== id) });
  }

  function toggleExamTopic(exam: StudyExam, topicId: string) {
    updateExam(exam.id, { topicIds: exam.topicIds.includes(topicId) ? exam.topicIds.filter((id) => id !== topicId) : [...exam.topicIds, topicId] });
  }

  function addAssignment() {
    const subject = plan.subjects[0];
    const assignment: StudyAssignment = {
      id: makeId("assignment"), subjectId: subject?.id || "", title: "New assignment", dueDate: "", description: "", deliverables: [], estimatedMinutes: null,
      reviewMinutes: 30, reminderDaysBefore: [7, 2], sourceFileName: "", aiEstimated: false,
    };
    patchPlan({ assignments: [...plan.assignments, assignment] });
    setExpandedAssignmentId(assignment.id);
  }

  function updateAssignment(id: string, patch: Partial<StudyAssignment>) {
    setPlan((current) => ({ ...current, assignments: current.assignments.map((item) => item.id === id ? { ...item, ...patch } : item), updatedAt: new Date().toISOString() }));
  }

  function removeAssignment(id: string) {
    patchPlan({ assignments: plan.assignments.filter((item) => item.id !== id) });
    setAssignmentFiles((current) => ({ ...current, [id]: null }));
  }

  function setBlockStatus(blockId: string, status: SessionStatus | null) {
    setPlan((current) => {
      const sessionStatuses = { ...current.sessionStatuses };
      if (status) sessionStatuses[blockId] = status; else delete sessionStatuses[blockId];
      return { ...current, sessionStatuses, updatedAt: new Date().toISOString() };
    });
  }

  function cycleAvailability(key: WeekdayKey) {
    const next = (((plan.availability[key] || 0) + 1) % 4) as AvailabilityLevel;
    patchPlan({ availability: { ...plan.availability, [key]: next } });
  }

  function setWeekends(enabled: boolean) {
    patchPlan({
      includeWeekends: enabled,
      availability: enabled
        ? { ...plan.availability, sat: plan.availability.sat || 1, sun: plan.availability.sun || 1 }
        : { ...plan.availability, sat: 0, sun: 0 },
    });
  }

  function toggleBlockedDate(date: string) {
    const dates = new Set(plan.blockedDates);
    if (dates.has(date)) dates.delete(date); else dates.add(date);
    patchPlan({ blockedDates: [...dates].sort() });
  }

  async function runSyllabusAssistant() {
    setAiWizardBusy(true);
    setAiWizardError("");
    setAiWizardNote("");
    try {
      const form = new FormData();
      form.set("action", "syllabus");
      form.set("answers", JSON.stringify({
        note: aiAnswers.extra,
        courseProgramme: profile.courseProgramme || "",
        academicLevel: profile.academicStage || "",
        startDate: plan.startDate,
        endDate: plan.endDate,
        pace: plan.pace,
        currentAvailability: plan.availability,
        includeWeekends: plan.includeWeekends,
      }));
      form.set("existingSubjects", JSON.stringify(plan.subjects.map((subject) => subject.name)));
      aiFiles.forEach((file) => form.append("files", file));
      const response = await fetch("/api/study-plan/ai", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || "Study Plan AI could not analyze the material.");
      const result = payload.result || {};

      setPlan((current) => {
        const subjects = current.subjects.map((subject) => ({ ...subject, topics: [...subject.topics] }));
        const ensureSubject = (rawName: unknown) => {
          const name = String(rawName || "").trim();
          if (!name) return null;
          let subject = subjects.find((item) => normalizeName(item.name) === normalizeName(name));
          if (!subject) {
            subject = { id: makeId("subject"), name: name.slice(0, 80), notes: "", topics: [] };
            subjects.push(subject);
          }
          return subject;
        };

        for (const incoming of Array.isArray(result.subjects) ? result.subjects : []) {
          const subject = ensureSubject(incoming.name);
          if (!subject) continue;
          const existingTopics = new Set(subject.topics.map((topic) => normalizeName(topic.title)));
          const addedTopics: StudyTopic[] = [];
          for (const rawTopic of Array.isArray(incoming.topics) ? incoming.topics : []) {
            const title = String(typeof rawTopic === "string" ? rawTopic : rawTopic?.title || "").trim();
            if (!title || existingTopics.has(normalizeName(title))) continue;
            existingTopics.add(normalizeName(title));
            const complexity = ([1, 2, 3].includes(Number(rawTopic?.complexity)) ? Number(rawTopic.complexity) : 2) as TopicComplexity;
            addedTopics.push({ id: makeId("topic"), title: title.slice(0, 160), complexity });
          }
          subject.topics = [...subject.topics, ...addedTopics].slice(0, 100);
          if (!subject.notes && incoming.notes) subject.notes = String(incoming.notes).slice(0, 1600);
        }

        const exams = [...current.exams];
        for (const incoming of Array.isArray(result.exams) ? result.exams : []) {
          const subject = ensureSubject(incoming.subjectName);
          if (!subject) continue;
          const title = String(incoming.title || `${subject.name} exam`).slice(0, 120);
          const date = /^\d{4}-\d{2}-\d{2}$/.test(String(incoming.date || "")) ? String(incoming.date) : "";
          const duplicate = exams.some((exam) => exam.subjectId === subject.id && normalizeName(exam.title) === normalizeName(title) && exam.date === date);
          if (duplicate) continue;
          const wanted = new Set((Array.isArray(incoming.topicNames) ? incoming.topicNames : []).map((value: unknown) => normalizeName(String(value))));
          exams.push({ id: makeId("exam"), subjectId: subject.id, title, date, topicIds: subject.topics.filter((topic) => wanted.has(normalizeName(topic.title))).map((topic) => topic.id) });
        }

        const assignments = [...current.assignments];
        for (const incoming of Array.isArray(result.assignments) ? result.assignments : []) {
          const subject = ensureSubject(incoming.subjectName);
          if (!subject) continue;
          const title = String(incoming.title || "Assignment").trim().slice(0, 140) || "Assignment";
          const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(incoming.dueDate || "")) ? String(incoming.dueDate) : "";
          const duplicate = assignments.some((item) => item.subjectId === subject.id && normalizeName(item.title) === normalizeName(title) && item.dueDate === dueDate);
          if (duplicate) continue;
          const estimate = Number(incoming.estimatedMinutes);
          const review = Number(incoming.reviewMinutes);
          const reminderDays = Array.isArray(incoming.reminderDaysBefore) ? Array.from(new Set<number>(incoming.reminderDaysBefore.map((value: unknown) => Math.max(0, Math.min(60, Number(value) || 0))))).filter((value) => value > 0).slice(0, 6) : [7, 2];
          assignments.push({ id: makeId("assignment"), subjectId: subject.id, title, dueDate, description: String(incoming.description || "").slice(0, 4000), deliverables: [], estimatedMinutes: Number.isFinite(estimate) && estimate > 0 ? Math.max(30, Math.min(3000, Math.round(estimate))) : null, reviewMinutes: Number.isFinite(review) ? Math.max(0, Math.min(360, Math.round(review))) : 30, reminderDaysBefore: reminderDays.length ? reminderDays : [7, 2], sourceFileName: "", aiEstimated: Number.isFinite(estimate) && estimate > 0 });
        }

        const availability = { ...current.availability };
        const validWeekdays = new Set<WeekdayKey>(WEEKDAY_KEYS);
        for (const incoming of Array.isArray(result.availabilityAdjustments) ? result.availabilityAdjustments : []) {
          const weekday = String(incoming.weekday || "").toLowerCase() as WeekdayKey;
          const numericLevel = Number(incoming.level);
          if (validWeekdays.has(weekday) && Number.isFinite(numericLevel)) availability[weekday] = Math.max(0, Math.min(3, Math.round(numericLevel))) as AvailabilityLevel;
        }
        const weekendPreference = String(result.weekendPreference || "keep");
        let includeWeekends = current.includeWeekends;
        if (weekendPreference === "include") includeWeekends = true;
        if (weekendPreference === "exclude") includeWeekends = false;
        if (!includeWeekends) { availability.sat = 0; availability.sun = 0; }
        else {
          if (availability.sat === 0 && weekendPreference === "include") availability.sat = 1;
          if (availability.sun === 0 && weekendPreference === "include") availability.sun = 1;
        }

        return { ...current, startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(result.startDate || "")) ? result.startDate : current.startDate, endDate: /^\d{4}-\d{2}-\d{2}$/.test(String(result.endDate || "")) ? result.endDate : current.endDate, availability, includeWeekends, subjects: subjects.slice(0, 20), exams: exams.slice(0, 50), assignments: assignments.slice(0, 80), updatedAt: new Date().toISOString() };
      });
      setAiWizardNote(String(result.summary || "Your plan has been updated. Review any uncertain dates or topics before relying on them."));
    } catch (error) {
      setAiWizardError(error instanceof Error ? error.message : "Study Plan AI failed.");
    } finally { setAiWizardBusy(false); }
  }

  async function analyzeAssignment(id: string) {
    const assignment = plan.assignments.find((item) => item.id === id);
    if (!assignment) return;
    setAssignmentAiBusy(id);
    setAssignmentAiError((current) => ({ ...current, [id]: "" }));
    setAssignmentAiNotes((current) => ({ ...current, [id]: "" }));
    try {
      const subject = subjectById.get(assignment.subjectId);
      const form = new FormData();
      form.set("action", "assignment");
      form.set("context", JSON.stringify({
        subjectNames: plan.subjects.map((item) => item.name),
        subjectHint: subject?.name || "",
        titleHint: assignment.title === "New assignment" ? "" : assignment.title,
        dueDateHint: assignment.dueDate,
        notes: assignment.description,
      }));
      const file = assignmentFiles[id];
      if (file) form.append("files", file);
      const response = await fetch("/api/study-plan/ai", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || "Could not analyze this assignment.");
      const result = payload.result || {};
      const matchedSubject = plan.subjects.find((item) => normalizeName(item.name) === normalizeName(String(result.subjectName || "")));
      updateAssignment(id, {
        title: String(result.title || assignment.title).slice(0, 140),
        subjectId: matchedSubject?.id || assignment.subjectId,
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(result.dueDate || "")) ? result.dueDate : assignment.dueDate,
        description: String(result.description || assignment.description).slice(0, 4000),
        deliverables: Array.isArray(result.deliverables) ? result.deliverables.map(String).slice(0, 20) : assignment.deliverables,
        estimatedMinutes: Math.max(30, Math.min(3000, Number(result.estimatedMinutes) || assignment.estimatedMinutes || 120)),
        reviewMinutes: Math.max(0, Math.min(360, Number(result.reviewMinutes) || 0)),
        reminderDaysBefore: Array.isArray(result.reminderDaysBefore) ? Array.from(new Set<number>(result.reminderDaysBefore.map((value: unknown) => Math.max(0, Math.min(60, Number(value) || 0))))).slice(0, 6) : assignment.reminderDaysBefore,
        sourceFileName: file?.name || assignment.sourceFileName,
        aiEstimated: true,
      });
      setAssignmentAiNotes((current) => ({ ...current, [id]: String(result.estimateReason || "AI estimated the workload from the assignment details.") }));
    } catch (error) {
      setAssignmentAiError((current) => ({ ...current, [id]: error instanceof Error ? error.message : "Assignment analysis failed." }));
    } finally { setAssignmentAiBusy(null); }
  }

  if (!ready) return <div className="study-plan-page study-plan-loading"><span className="mic-spinner"/><strong>Loading your study plan…</strong></div>;

  const editorTitle = editorPanel === "subjects" ? "Subjects" : editorPanel === "exams" ? "Exams" : "Assignments";

  return (
    <div className={`study-plan-page socratic-loaded-section ${sectionVisible ? "is-visible" : ""}`}>
      <header className="study-plan-header">
        <div>
          <span className="eyebrow">Planning workspace</span>
          <h1>Study plan</h1>
          <p>Your calendar adapts to subjects, deadlines, real weekly availability and the work you actually complete.</p>
        </div>
        <div className="study-plan-header-actions">
          <button type="button" className="planner-ai-main planner-ai-main--prominent" onClick={() => { setAiWizardOpen(true); setAiWizardError(""); setAiWizardNote(""); }}>✦ Build my plan with AI</button>
          <div className="study-plan-save-state"><i className={saving ? "saving" : ""}/><span>{saving ? "Saving…" : authUser ? "Saved to your account" : "Saved on this device"}</span></div>
        </div>
      </header>

      {saveError ? <div className="study-plan-warning"><strong>Sync note</strong><span>{saveError}</span></div> : null}
      {generated.overload ? <div className="study-plan-warning study-plan-warning--load"><strong>The plan needs more room</strong><span>{generated.unscheduledBlocks} work block{generated.unscheduledBlocks === 1 ? "" : "s"} do not fit before current deadlines. Free up more days, unblock dates, or relax optional capacity limits.</span></div> : null}

      <section className={`study-plan-stats ${planPulse ? "is-updating" : ""}`}>
        <div><span>This week</span><strong>{actionableThisWeek.length}</strong><small>{thisWeekDone} done · {thisWeekMissed} missed</small></div>
        <div><span>Next deadline</span><strong>{upcoming ? dateLabel(upcoming.date, { day: "numeric", month: "short" }) : "TBD"}</strong><small>{upcoming ? `${upcoming.kind} · ${upcoming.title}` : "No dated exam or assignment yet"}</small></div>
        <div><span>Plan coverage</span><strong>{plan.subjects.length || plan.assignments.length ? `${coverage}%` : "—"}</strong><small>{generated.scheduledLearningBlocks} scheduled work blocks</small></div>
        <div><span>Weekly pattern</span><strong>{generated.weeklyDemand ? `${generated.effectiveWeeklyCapacity}×` : "Ready"}</strong><small>{generated.weeklyDemand ? `${generated.weeklyLoad[0].toUpperCase()}${generated.weeklyLoad.slice(1)} · ~${generated.effectiveSessionMinutes} min · ${generated.weeklyPatternReason}` : "Add topics or deadlines to calculate the load"}</small></div>
      </section>

      <div className="study-plan-resource-bar" aria-label="Study plan editors">
        <button type="button" onClick={() => setEditorPanel("subjects")}><span>Subjects</span><strong>{plan.subjects.length}</strong></button>
        <button type="button" onClick={() => setEditorPanel("exams")}><span>Exams</span><strong>{plan.exams.length}</strong></button>
        <button type="button" onClick={() => setEditorPanel("assignments")}><span>Assignments</span><strong>{plan.assignments.length}</strong></button>
      </div>

      <div className="study-plan-layout study-plan-layout--calendar-first">
        <aside className="study-plan-controls study-plan-controls--compact">
          <section className="day-plan-panel day-plan-panel--sidebar">
            <div className="planner-panel-heading planner-panel-heading--plain"><div><h2>Selected day</h2><p>{dateLabel(selectedDate, { weekday: "long", day: "numeric", month: "long" })}</p></div><div className="selected-day-actions"><button type="button" className={blocked.has(selectedDate) ? "unblock" : ""} onClick={() => toggleBlockedDate(selectedDate)}>{blocked.has(selectedDate) ? "Allow study" : "Block this day"}</button><span className="day-count">{selectedBlocks.length}</span></div></div>
            {blocked.has(selectedDate) ? <div className="blocked-day-note"><strong>This day is protected.</strong><span>Flexible study and assignment work will be moved elsewhere. Fixed deadlines still stay visible.</span></div> : null}
            {!selectedBlocks.length ? <div className="day-plan-empty"><strong>{blocked.has(selectedDate) ? "No flexible work scheduled" : "Open space"}</strong><span>{blocked.has(selectedDate) ? "Use Allow study if you want this day back in the planning pool." : "Nothing is planned here yet."}</span></div> : <div className="day-plan-list day-plan-list--compact">{selectedBlocks.map((block) => {
              const subject = subjectById.get(block.subjectId);
              const status = plan.sessionStatuses[block.id];
              const actionable = !["exam", "deadline", "reminder"].includes(block.type);
              return <article key={block.id} className={`day-plan-item day-plan-item--${block.type} ${status || ""}`}>
                <span className="day-plan-type">{blockTypeLabel(block.type)}</span><div><strong>{block.title}</strong><small>{subject?.name || "Subject"}{block.durationMinutes ? ` · ${block.durationMinutes} min` : ""}</small><p>{block.reason}</p></div>
                {actionable ? <div className="task-status-actions"><button type="button" className={status === "done" ? "active done" : ""} onClick={() => setBlockStatus(block.id, status === "done" ? null : "done")}>✓ Done</button><button type="button" className={status === "missed" ? "active missed" : ""} onClick={() => setBlockStatus(block.id, status === "missed" ? null : "missed")}>× Missed</button></div> : <span className={`fixed-day-badge fixed-day-badge--${block.type}`}>{block.type === "exam" ? "Exam day" : block.type === "deadline" ? "Deadline" : "Reminder"}</span>}
              </article>;
            })}</div>}
          </section>

          <section className="planner-panel planner-panel--course">
            <div className="planner-panel-heading planner-panel-heading--plain"><div><h2>Course</h2><p>Flexible</p></div></div>
            <div className="planner-field-grid"><label className="planner-field"><span>Plan from</span><input type="date" value={plan.startDate} onChange={(e) => patchPlan({ startDate: e.target.value })}/></label><label className="planner-field"><span>Course end <em>optional</em></span><input type="date" value={plan.endDate} onChange={(e) => patchPlan({ endDate: e.target.value })}/></label></div>
            <div className="planner-field"><span>Preferred pace</span><div className="planner-segmented">{(["comfortable", "steady", "intensive"] as const).map((pace) => <button type="button" key={pace} className={plan.pace === pace ? "active" : ""} onClick={() => patchPlan({ pace })}>{pace === "comfortable" ? "Comfortable" : pace === "steady" ? "Good rhythm" : "Intensive"}</button>)}</div></div>
            <label className="planner-field"><span>Optimise for</span><select value={plan.focus} onChange={(e) => patchPlan({ focus: e.target.value as StudyPlanState["focus"] })}><option value="balanced">Balanced coverage</option><option value="exams">Upcoming exams</option><option value="assignments">Assignments & deadlines</option></select></label>
          </section>

          <section className="planner-panel planner-panel--availability">
            <div className="planner-panel-heading planner-panel-heading--plain"><div><h2>Weekly availability</h2><p>Tap a day to change it</p></div></div>
            <div className="availability-grid availability-grid--compact">
              {WEEKDAY_KEYS.map((key) => {
                const disabled = !plan.includeWeekends && (key === "sat" || key === "sun");
                const level = disabled ? 0 : plan.availability[key];
                return <button type="button" key={key} className={`availability-day level-${level} ${disabled ? "disabled" : ""}`} onClick={() => !disabled && cycleAvailability(key)} disabled={disabled}><strong>{WEEKDAY_LABELS[key]}</strong><span>{AVAILABILITY_LABELS[level]}</span><i>{level ? "●".repeat(level) : "—"}</i></button>;
              })}
            </div>
            <label className="planner-switch-row"><span><strong>Include weekends</strong><small>Allow Saturday and Sunday study blocks</small></span><input type="checkbox" checked={plan.includeWeekends} onChange={(e) => setWeekends(e.target.checked)}/></label>
            <div className={`weekly-pattern-insight weekly-pattern-insight--${generated.weeklyLoad}`}>
              <div><span>Dynamic weekly pattern</span><strong>{generated.weeklyDemand ? `${generated.effectiveWeeklyCapacity} planned sessions` : "Waiting for syllabus"}</strong></div>
              <p>{generated.weeklyDemand ? `Current content needs about ${generated.weeklyDemand} sessions/week. Your availability supports up to ${generated.availableWeeklyCapacity}. The target recalculates from ${generated.weeklyPatternReason}.` : "Once you add chapters, exams or assignments, this target will recalculate automatically from workload, complexity, availability and deadlines."}</p>
            </div>
            <button type="button" className="advanced-capacity-toggle" onClick={() => setShowAdvancedCapacity((value) => !value)}>{showAdvancedCapacity ? "Hide advanced capacity" : "Advanced capacity"} <span>optional</span></button>
            {showAdvancedCapacity ? <div className="advanced-capacity-box">
              <label className="planner-field"><span>Target sessions / week <em>leave blank for auto</em></span><input type="number" min={1} max={14} value={plan.weeklySessionTarget ?? ""} onChange={(e) => patchPlan({ weeklySessionTarget: e.target.value ? Math.min(14, Math.max(1, Number(e.target.value))) : null })} placeholder={`Auto · ${generated.effectiveWeeklyCapacity}`}/></label>
              <label className="planner-field"><span>Preferred minutes / session <em>leave blank for auto</em></span><input type="number" min={20} max={120} step={5} value={plan.preferredSessionMinutes ?? ""} onChange={(e) => patchPlan({ preferredSessionMinutes: e.target.value ? Math.min(120, Math.max(20, Number(e.target.value))) : null })} placeholder={`Auto · ${generated.effectiveSessionMinutes}`}/></label>
            </div> : null}
          </section>
        </aside>

        <section className="study-plan-calendar-column study-plan-calendar-column--primary">
          <div className={`calendar-panel calendar-panel--primary ${planPulse ? "is-updating" : ""}`}>
            <div className="calendar-panel-head"><div><span className="eyebrow">Calendar</span><h2>{calendarView === "month" ? monthTitle(month) : weekTitle(selectedDateObject)}</h2></div><div className="calendar-head-controls"><div className="calendar-view-toggle" aria-label="Calendar view"><button type="button" className={calendarView === "week" ? "active" : ""} onClick={() => setCalendarView("week")}>Week</button><button type="button" className={calendarView === "month" ? "active" : ""} onClick={() => { setCalendarView("month"); setMonth(new Date(selectedDateObject.getFullYear(), selectedDateObject.getMonth(), 1)); }}>Month</button></div><div className="calendar-actions"><button type="button" aria-label={calendarView === "month" ? "Previous month" : "Previous week"} onClick={() => { if (calendarView === "month") setMonth(addMonths(month, -1)); else setSelectedDate(isoLocal(shiftDays(selectedDateObject, -7))); }}>‹</button><button type="button" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelectedDate(isoLocal(now)); }}>Today</button><button type="button" aria-label={calendarView === "month" ? "Next month" : "Next week"} onClick={() => { if (calendarView === "month") setMonth(addMonths(month, 1)); else setSelectedDate(isoLocal(shiftDays(selectedDateObject, 7))); }}>›</button></div></div></div>
            <div className="calendar-legend"><span><i data-type="learn"/>Study</span><span><i data-type="assignment"/>Assignment</span><span><i data-type="review"/>Review</span><span><i data-type="exam"/>Exam / due</span><span><i data-type="reminder"/>Reminder</span><b>Updates automatically</b></div>
            <div className="calendar-weekdays">{WEEKDAYS.map((day) => <span key={day}>{day}</span>)}</div>
            <div className={`calendar-grid ${calendarView === "week" ? "calendar-grid--week" : "calendar-grid--month"}`}>{days.map((day) => {
              const key = isoLocal(day);
              const dayBlocks = blocksByDate.get(key) || [];
              const outside = calendarView === "month" && day.getMonth() !== month.getMonth();
              const isToday = key === isoLocal(new Date());
              return <button type="button" key={key} className={`calendar-day ${calendarView === "week" ? "calendar-day--week" : ""} ${outside ? "outside" : ""} ${selectedDate === key ? "selected" : ""} ${isToday ? "today" : ""} ${blocked.has(key) ? "blocked" : ""}`} onClick={() => setSelectedDate(key)}>
                <span className="calendar-day-number">{day.getDate()}</span>{blocked.has(key) ? <span className="blocked-mark">Blocked</span> : null}
                <div className="calendar-day-events">{dayBlocks.slice(0, calendarView === "week" ? 8 : 4).map((block) => {
                  const status = plan.sessionStatuses[block.id];
                  return <span key={block.id} className={`calendar-event calendar-event--${block.type} ${status === "done" ? "done" : ""} ${status === "missed" ? "missed" : ""}`} title={block.title}><i/>{block.title}</span>;
                })}{dayBlocks.length > (calendarView === "week" ? 8 : 4) ? <small>+{dayBlocks.length - (calendarView === "week" ? 8 : 4)} more</small> : null}</div>
              </button>;
            })}</div>
          </div>
        </section>
      </div>

      {editorPanel ? <div className="planner-editor-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditorPanel(null); }}>
        <aside className="planner-editor-drawer" role="dialog" aria-modal="true" aria-label={`${editorTitle} editor`}>
          <div className="planner-editor-head"><div><span className="eyebrow">Study plan</span><h2>{editorTitle}</h2></div><button type="button" onClick={() => setEditorPanel(null)}>×</button></div>
          <div className="planner-editor-body">
            {editorPanel === "subjects" ? <section className="planner-panel planner-panel--drawer">
              <div className="planner-panel-heading planner-panel-heading--plain"><div><h2>Subjects</h2><p>Subjects can exist even before you know the syllabus.</p></div><button type="button" className="planner-add-button" onClick={addSubject}>＋ Subject</button></div>
              {!plan.subjects.length ? <div className="planner-empty-mini"><strong>No subjects yet</strong><span>Add a subject manually or let AI extract it from course documents.</span><button type="button" onClick={() => { setEditorPanel(null); setAiWizardOpen(true); }}>✦ Import with AI</button></div> : null}
              <div className="planner-subject-list">
                {plan.subjects.map((subject) => {
                  const expanded = expandedSubjectId === subject.id;
                  return <article key={subject.id} className={`planner-subject-card ${expanded ? "expanded" : ""}`}>
                    <button type="button" className="planner-subject-summary" onClick={() => setExpandedSubjectId(expanded ? null : subject.id)}><span className="subject-dot"/><span><strong>{subject.name || "Untitled subject"}</strong><small>{subject.topics.length ? `${subject.topics.length} topic${subject.topics.length === 1 ? "" : "s"}` : "Syllabus not added yet"}</small></span><b>{expanded ? "−" : "+"}</b></button>
                    {expanded ? <div className="planner-subject-body">
                      <label className="planner-field"><span>Subject name</span><input value={subject.name} onChange={(e) => updateSubject(subject.id, (current) => ({ ...current, name: e.target.value }))}/></label>
                      <label className="planner-field"><span>Notes <em>optional</em></span><textarea rows={2} value={subject.notes} onChange={(e) => updateSubject(subject.id, (current) => ({ ...current, notes: e.target.value }))} placeholder="Teacher pace, weak areas, textbook chapters…"/></label>
                      <div className="topic-entry-row"><input value={topicDrafts[subject.id] || ""} onChange={(e) => setTopicDrafts((current) => ({ ...current, [subject.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTopic(subject.id); } }} placeholder="Add a topic / unit"/><button type="button" onClick={() => addTopic(subject.id)}>Add</button></div>
                      <button type="button" className="bulk-toggle" onClick={() => setShowBulkFor(showBulkFor === subject.id ? null : subject.id)}>Paste several topics</button>
                      {showBulkFor === subject.id ? <div className="bulk-topic-box"><textarea rows={5} value={bulkDrafts[subject.id] || ""} onChange={(e) => setBulkDrafts((current) => ({ ...current, [subject.id]: e.target.value }))} placeholder={"One topic per line\nFunctions\nLimits\nDerivatives"}/><button type="button" onClick={() => addBulkTopics(subject.id)}>Add topics</button></div> : null}
                      <div className="topic-order-list">{subject.topics.map((topic, index) => <div className="topic-order-row" key={topic.id}><span className="topic-order-number">{index + 1}</span><div className="topic-order-main"><strong>{topic.title}</strong><small>Chapter {index + 1} · {topic.complexity === 1 ? "lighter" : topic.complexity === 3 ? "demanding" : "standard"}</small></div><select aria-label={`Complexity for chapter ${index + 1}`} value={topic.complexity} onChange={(e) => setTopicComplexity(subject.id, topic.id, Number(e.target.value) as TopicComplexity)}><option value={1}>Light</option><option value={2}>Standard</option><option value={3}>Demanding</option></select><div className="topic-order-actions"><button type="button" onClick={() => moveTopic(subject.id, topic.id, -1)} disabled={index === 0} title="Move chapter up">↑</button><button type="button" onClick={() => moveTopic(subject.id, topic.id, 1)} disabled={index === subject.topics.length - 1} title="Move chapter down">↓</button><button type="button" className="remove" onClick={() => removeTopic(subject.id, topic.id)} title="Delete chapter">×</button></div></div>)}</div>
                      <button type="button" className="planner-danger-link" onClick={() => removeSubject(subject.id)}>Delete subject</button>
                    </div> : null}
                  </article>;
                })}
              </div>
            </section> : null}

            {editorPanel === "exams" ? <section className="planner-panel planner-panel--drawer">
              <div className="planner-panel-heading planner-panel-heading--plain"><div><h2>Exams</h2><p>Add dates only when you know them; scope can change at any time.</p></div><button type="button" className="planner-add-button" onClick={addExam} disabled={!plan.subjects.length}>＋ Exam</button></div>
              <div className="planner-exam-list">{plan.exams.map((exam) => {
                const subject = subjectById.get(exam.subjectId);
                return <article key={exam.id} className="planner-exam-card">
                  <div className="exam-card-top"><input value={exam.title} onChange={(e) => updateExam(exam.id, { title: e.target.value })}/><button type="button" onClick={() => removeExam(exam.id)}>×</button></div>
                  <div className="planner-field-grid"><label className="planner-field"><span>Subject</span><select value={exam.subjectId} onChange={(e) => updateExam(exam.id, { subjectId: e.target.value, topicIds: [] })}>{plan.subjects.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label><label className="planner-field"><span>Date <em>optional</em></span><input type="date" value={exam.date} onChange={(e) => updateExam(exam.id, { date: e.target.value })}/></label></div>
                  {subject?.topics.length ? <><div className="exam-scope-head"><span>Topics included</span><button type="button" onClick={() => updateExam(exam.id, { topicIds: exam.topicIds.length === subject.topics.length ? [] : subject.topics.map((topic) => topic.id) })}>{exam.topicIds.length === subject.topics.length ? "Clear" : "Select all"}</button></div><div className="exam-topic-grid">{subject.topics.map((topic, index) => <label key={topic.id} className={exam.topicIds.includes(topic.id) ? "selected" : ""}><input type="checkbox" checked={exam.topicIds.includes(topic.id)} onChange={() => toggleExamTopic(exam, topic.id)}/><b>{index + 1}</b><span>{topic.title}</span></label>)}</div></> : <div className="planner-empty-mini"><span>This subject has no syllabus yet. You can still keep the exam and add its scope later.</span></div>}
                  <div className="exam-footer"><span>{exam.date ? `${exam.topicIds.length} selected · ${dateLabel(exam.date)}` : "Date TBD"}</span></div>
                </article>;
              })}</div>
              {!plan.exams.length ? <div className="planner-empty-mini"><strong>No exams yet</strong><span>That is fine. The planner can distribute the syllabus without exam dates and recalculate later.</span></div> : null}
            </section> : null}

            {editorPanel === "assignments" ? <section className="planner-panel planner-panel--drawer">
              <div className="planner-panel-heading planner-panel-heading--plain"><div><h2>Assignments</h2><p>Add a brief manually or attach its PDF for an AI effort estimate.</p></div><button type="button" className="planner-add-button" onClick={addAssignment} disabled={!plan.subjects.length}>＋ Assignment</button></div>
              {!plan.assignments.length ? <div className="planner-empty-mini"><strong>No assignments yet</strong><span>Add one when you receive a brief or deadline.</span></div> : null}
              <div className="planner-assignment-list">{plan.assignments.map((assignment) => {
                const expanded = expandedAssignmentId === assignment.id;
                const subject = subjectById.get(assignment.subjectId);
                const file = assignmentFiles[assignment.id];
                return <article className={`planner-assignment-card ${expanded ? "expanded" : ""}`} key={assignment.id}>
                  <button type="button" className="assignment-summary" onClick={() => setExpandedAssignmentId(expanded ? null : assignment.id)}><span><strong>{assignment.title}</strong><small>{subject?.name || "No subject"} · {assignment.dueDate ? `due ${dateLabel(assignment.dueDate)}` : "date TBD"}{assignment.estimatedMinutes ? ` · ~${Math.round(assignment.estimatedMinutes / 60 * 10) / 10}h` : ""}</small></span><b>{expanded ? "−" : "+"}</b></button>
                  {expanded ? <div className="assignment-body">
                    <div className="planner-field-grid"><label className="planner-field"><span>Title</span><input value={assignment.title} onChange={(e) => updateAssignment(assignment.id, { title: e.target.value })}/></label><label className="planner-field"><span>Subject</span><select value={assignment.subjectId} onChange={(e) => updateAssignment(assignment.id, { subjectId: e.target.value })}>{plan.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
                    <label className="planner-field"><span>Due date <em>optional until you know it</em></span><input type="date" value={assignment.dueDate} onChange={(e) => updateAssignment(assignment.id, { dueDate: e.target.value })}/></label>
                    <label className="planner-field"><span>What do you need to do? <em>optional if you attach the brief</em></span><textarea rows={3} value={assignment.description} onChange={(e) => updateAssignment(assignment.id, { description: e.target.value })} placeholder="Essay, lab report, presentation, problem set…"/></label>
                    <div className="assignment-ai-box">
                      <label className="pdf-drop-compact"><input type="file" accept="application/pdf,.pdf" onChange={(e) => setAssignmentFiles((current) => ({ ...current, [assignment.id]: e.target.files?.[0] || null }))}/><span>⌁</span><div><strong>{file?.name || assignment.sourceFileName || "Attach assignment brief (PDF)"}</strong><small>{file ? "Ready to analyze · file is not stored in Firestore" : assignment.sourceFileName ? "Previously analyzed · source file itself was not stored" : "Optional · max 8 MB"}</small></div></label>
                      <button type="button" className="assignment-ai-button" disabled={assignmentAiBusy === assignment.id || (!file && !assignment.description.trim())} onClick={() => analyzeAssignment(assignment.id)}>{assignmentAiBusy === assignment.id ? <><span className="mic-spinner"/>Analyzing…</> : "✦ Estimate with AI"}</button>
                      {assignmentAiError[assignment.id] ? <p className="assignment-ai-error">{assignmentAiError[assignment.id]}</p> : null}
                      {assignmentAiNotes[assignment.id] ? <p className="assignment-ai-note">{assignmentAiNotes[assignment.id]}</p> : null}
                    </div>
                    <div className="planner-field-grid"><label className="planner-field"><span>Estimated work <em>minutes</em></span><input type="number" min={15} max={3000} value={assignment.estimatedMinutes ?? ""} onChange={(e) => updateAssignment(assignment.id, { estimatedMinutes: e.target.value ? Number(e.target.value) : null, aiEstimated: false })} placeholder="Auto / unknown"/></label><label className="planner-field"><span>Final review <em>minutes</em></span><input type="number" min={0} max={360} value={assignment.reviewMinutes} onChange={(e) => updateAssignment(assignment.id, { reviewMinutes: Math.max(0, Number(e.target.value) || 0) })}/></label></div>
                    {assignment.deliverables.length ? <div className="assignment-deliverables"><span>Detected deliverables</span>{assignment.deliverables.map((item, index) => <div key={`${item}-${index}`}>✓ {item}</div>)}</div> : null}
                    <div className="assignment-footer"><span/><button type="button" className="planner-danger-link" onClick={() => removeAssignment(assignment.id)}>Delete assignment</button></div>
                  </div> : null}
                </article>;
              })}</div>
            </section> : null}
          </div>
        </aside>
      </div> : null}

      {aiWizardOpen ? <div className="planner-modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !aiWizardBusy) setAiWizardOpen(false); }}>
        <div className="planner-ai-modal planner-ai-modal--simple" role="dialog" aria-modal="true" aria-labelledby="study-plan-ai-title">
          <div className="planner-ai-modal-head"><div><span className="eyebrow">Study Plan AI</span><h2 id="study-plan-ai-title">Build the first draft for me</h2><p>Upload what you have and describe anything the documents do not explain.</p></div><button type="button" onClick={() => !aiWizardBusy && setAiWizardOpen(false)}>×</button></div>
          <div className="planner-ai-modal-body planner-ai-modal-body--simple">
            <div className="ai-question-panel ai-question-panel--simple">
              <label className="pdf-drop-large"><input type="file" accept="application/pdf,.pdf" multiple onChange={(e) => setAiFiles(Array.from(e.target.files || []).slice(0, 5))}/><span>PDF</span><div><strong>Upload course documents</strong><small>Syllabi, timetables, exam information or assignment briefs · up to 5 PDFs</small></div></label>
              {aiFiles.length ? <div className="ai-file-list">{aiFiles.map((file) => <div key={`${file.name}-${file.size}`}><span>⌁</span><strong>{file.name}</strong><small>{Math.max(1, Math.round(file.size / 1024))} KB</small></div>)}</div> : null}
              <label className="planner-field ai-free-text"><span>Anything else the planner should know? <em>optional</em></span><textarea rows={5} value={aiAnswers.extra} onChange={(e) => setAiAnswers({ extra: e.target.value })} placeholder="For example: I take Maths, Physics and History but I do not have the Physics syllabus yet. I have piano every Wednesday, so that day is less free. I prefer not to study on Sundays. My Maths test is on 18 October if the PDF does not mention it."/></label>
              <div className="ai-helper-note"><strong>AI can parameterise the calendar for you.</strong><span>Recurring activities such as piano, sports or work reduce availability on those weekdays instead of being treated as study time.</span></div>
              {aiWizardNote ? <div className="ai-result-inline"><span>✓</span><div><strong>Plan updated</strong><p>{aiWizardNote}</p></div></div> : null}
              {aiWizardError ? <div className="ai-wizard-error">{aiWizardError}</div> : null}
            </div>
          </div>
          <div className="planner-ai-modal-footer"><span>{fileSummary(aiFiles)}</span><div><button type="button" className="secondary" disabled={aiWizardBusy} onClick={() => setAiWizardOpen(false)}>Close</button><button type="button" disabled={aiWizardBusy || (!aiFiles.length && !aiAnswers.extra.trim())} onClick={runSyllabusAssistant}>{aiWizardBusy ? <><span className="mic-spinner"/>Building plan…</> : "✦ Build my plan"}</button></div></div>
        </div>
      </div> : null}
    </div>
  );
}
