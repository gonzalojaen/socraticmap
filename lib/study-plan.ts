export type StudyPace = "comfortable" | "steady" | "intensive";
export type StudyFocus = "balanced" | "exams" | "assignments";
export type TopicComplexity = 1 | 2 | 3;
export type AvailabilityLevel = 0 | 1 | 2 | 3;
export type WeekdayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type SessionStatus = "done" | "missed";

export type StudyTopic = {
  id: string;
  title: string;
  complexity: TopicComplexity;
};

export type StudySubject = {
  id: string;
  name: string;
  notes: string;
  topics: StudyTopic[];
};

export type StudyExam = {
  id: string;
  subjectId: string;
  title: string;
  date: string;
  topicIds: string[];
};

export type StudyAssignment = {
  id: string;
  subjectId: string;
  title: string;
  dueDate: string;
  description: string;
  deliverables: string[];
  estimatedMinutes: number | null;
  reviewMinutes: number;
  reminderDaysBefore: number[];
  sourceFileName: string;
  aiEstimated: boolean;
};

export type StudyAvailability = Record<WeekdayKey, AvailabilityLevel>;

export type StudyPlanState = {
  version: 2;
  courseLabel: string;
  academicStage: string;
  startDate: string;
  endDate: string;
  pace: StudyPace;
  focus: StudyFocus;
  weeklySessionTarget: number | null;
  preferredSessionMinutes: number | null;
  includeWeekends: boolean;
  availability: StudyAvailability;
  blockedDates: string[];
  subjects: StudySubject[];
  exams: StudyExam[];
  assignments: StudyAssignment[];
  sessionStatuses: Record<string, SessionStatus>;
  updatedAt: string;
};

export type StudyBlockType = "learn" | "practice" | "review" | "exam" | "assignment" | "deadline" | "reminder" | "catchup";

export type StudyBlock = {
  id: string;
  date: string;
  subjectId: string;
  topicId?: string;
  examId?: string;
  assignmentId?: string;
  title: string;
  type: StudyBlockType;
  durationMinutes: number;
  reason: string;
};

export type GeneratedStudyPlan = {
  blocks: StudyBlock[];
  overload: boolean;
  unscheduledBlocks: number;
  totalLearningBlocks: number;
  scheduledLearningBlocks: number;
  effectiveSessionMinutes: number;
  effectiveWeeklyCapacity: number;
  availableWeeklyCapacity: number;
  weeklyDemand: number;
  weeklyLoad: "light" | "balanced" | "busy" | "overloaded";
  averageComplexity: number;
  weeklyPatternReason: string;
};

export const WEEKDAY_KEYS: WeekdayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export const WEEKDAY_LABELS: Record<WeekdayKey, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

function localIso(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, amount: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function safeId(value: unknown, prefix: string) {
  return typeof value === "string" && value.trim() ? value.slice(0, 120) : `${prefix}-${crypto.randomUUID()}`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function validDate(value: unknown) {
  return typeof value === "string" && Boolean(parseDate(value)) ? value : "";
}

function defaultAvailability(): StudyAvailability {
  return { mon: 2, tue: 1, wed: 2, thu: 1, fri: 2, sat: 0, sun: 0 };
}

export function defaultStudyPlan(academicStage = ""): StudyPlanState {
  const today = new Date();
  const end = addDays(today, 140);
  return {
    version: 2,
    courseLabel: "",
    academicStage,
    startDate: localIso(today),
    endDate: localIso(end),
    pace: "steady",
    focus: "balanced",
    weeklySessionTarget: null,
    preferredSessionMinutes: null,
    includeWeekends: false,
    availability: defaultAvailability(),
    blockedDates: [],
    subjects: [],
    exams: [],
    assignments: [],
    sessionStatuses: {},
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeStudyPlan(input: Partial<StudyPlanState> | any | null | undefined, academicStage = ""): StudyPlanState {
  const fallback = defaultStudyPlan(academicStage);
  if (!input) return fallback;

  const legacyCompleted = Array.isArray(input.completedSessionIds) ? input.completedSessionIds.map(String) : [];
  const statuses: Record<string, SessionStatus> = {};
  if (input.sessionStatuses && typeof input.sessionStatuses === "object") {
    for (const [key, value] of Object.entries(input.sessionStatuses)) {
      if (value === "done" || value === "missed") statuses[String(key).slice(0, 220)] = value;
    }
  }
  for (const id of legacyCompleted) statuses[String(id).slice(0, 220)] = "done";

  const rawAvailability = input.availability && typeof input.availability === "object" ? input.availability : {};
  const availability = { ...fallback.availability };
  for (const key of WEEKDAY_KEYS) availability[key] = clampInt(rawAvailability[key], 0, 3, fallback.availability[key]) as AvailabilityLevel;

  const legacySessions = Number(input.sessionsPerWeek);
  const legacyMinutes = Number(input.sessionMinutes);

  return {
    ...fallback,
    ...input,
    version: 2,
    courseLabel: typeof input.courseLabel === "string" ? input.courseLabel.slice(0, 120) : "",
    academicStage: typeof input.academicStage === "string" ? input.academicStage.slice(0, 120) : academicStage,
    startDate: validDate(input.startDate) || fallback.startDate,
    endDate: validDate(input.endDate) || fallback.endDate,
    pace: (["comfortable", "steady", "intensive"].includes(input.pace) ? input.pace : fallback.pace) as StudyPace,
    focus: (["balanced", "exams", "assignments"].includes(input.focus) ? input.focus : fallback.focus) as StudyFocus,
    weeklySessionTarget: input.weeklySessionTarget == null
      ? (Number.isFinite(legacySessions) ? clampInt(legacySessions, 1, 14, 4) : null)
      : clampInt(input.weeklySessionTarget, 1, 14, 4),
    preferredSessionMinutes: input.preferredSessionMinutes == null
      ? (Number.isFinite(legacyMinutes) ? clampInt(legacyMinutes, 20, 120, 45) : null)
      : clampInt(input.preferredSessionMinutes, 20, 120, 45),
    includeWeekends: Boolean(input.includeWeekends),
    availability,
    blockedDates: Array.isArray(input.blockedDates) ? [...new Set(input.blockedDates.map(validDate).filter(Boolean))].slice(0, 400) : [],
    subjects: Array.isArray(input.subjects) ? input.subjects.slice(0, 20).map((subject: any) => ({
      id: safeId(subject.id, "subject"),
      name: String(subject.name || "Subject").slice(0, 80),
      notes: String(subject.notes || "").slice(0, 1600),
      topics: Array.isArray(subject.topics) ? subject.topics.slice(0, 100).map((topic: any) => ({
        id: safeId(topic.id, "topic"),
        title: String(topic.title || "Topic").slice(0, 160),
        complexity: clampInt(topic.complexity, 1, 3, 2) as TopicComplexity,
      })) : [],
    })) : [],
    exams: Array.isArray(input.exams) ? input.exams.slice(0, 50).map((exam: any) => ({
      id: safeId(exam.id, "exam"),
      subjectId: String(exam.subjectId || "").slice(0, 120),
      title: String(exam.title || "Exam").slice(0, 120),
      date: validDate(exam.date),
      topicIds: Array.isArray(exam.topicIds) ? exam.topicIds.map(String).slice(0, 100) : [],
    })) : [],
    assignments: Array.isArray(input.assignments) ? input.assignments.slice(0, 80).map((assignment: any) => ({
      id: safeId(assignment.id, "assignment"),
      subjectId: String(assignment.subjectId || "").slice(0, 120),
      title: String(assignment.title || "Assignment").slice(0, 140),
      dueDate: validDate(assignment.dueDate),
      description: String(assignment.description || "").slice(0, 4000),
      deliverables: Array.isArray(assignment.deliverables) ? assignment.deliverables.map(String).map((item: string) => item.slice(0, 220)).slice(0, 20) : [],
      estimatedMinutes: assignment.estimatedMinutes == null ? null : clampInt(assignment.estimatedMinutes, 15, 3000, 120),
      reviewMinutes: clampInt(assignment.reviewMinutes, 0, 360, 30),
      reminderDaysBefore: Array.isArray(assignment.reminderDaysBefore) ? [...new Set(assignment.reminderDaysBefore.map((value: unknown) => clampInt(value, 0, 60, 2)))].slice(0, 6) : [7, 2],
      sourceFileName: String(assignment.sourceFileName || "").slice(0, 180),
      aiEstimated: Boolean(assignment.aiEstimated),
    })) : [],
    sessionStatuses: Object.fromEntries(Object.entries(statuses).slice(0, 1600)),
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : fallback.updatedAt,
  };
}

export function effectiveSessionMinutes(plan: StudyPlanState) {
  if (plan.preferredSessionMinutes) return plan.preferredSessionMinutes;
  return plan.pace === "comfortable" ? 40 : plan.pace === "intensive" ? 60 : 50;
}

function weekdayKey(date: Date): WeekdayKey {
  const keys: WeekdayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  return keys[date.getDay()];
}

function dateCapacity(plan: StudyPlanState, date: Date) {
  const key = weekdayKey(date);
  if (!plan.includeWeekends && (key === "sat" || key === "sun")) return 0;
  const level = plan.availability[key] || 0;
  if (!level) return 0;
  if (level === 1) return 1;
  if (level === 2) return plan.pace === "intensive" ? 2 : 1;
  return plan.pace === "comfortable" ? 1 : 2;
}

function weekKey(date: Date) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  copy.setDate(copy.getDate() + (day === 0 ? -6 : 1 - day));
  return localIso(copy);
}

function candidateStudyDates(plan: StudyPlanState, start: Date, end: Date) {
  const blocked = new Set(plan.blockedDates);
  const result: Date[] = [];
  for (let cursor = new Date(start); cursor <= end; cursor = addDays(cursor, 1)) {
    if (blocked.has(localIso(cursor))) continue;
    if (dateCapacity(plan, cursor) > 0) result.push(new Date(cursor));
  }
  return result;
}

function paceTopicBlocks(plan: StudyPlanState, _subject: StudySubject, topic: StudyTopic) {
  const base = plan.pace === "comfortable" ? 1 : plan.pace === "intensive" ? 2 : 1;
  const complexityBoost = Math.max(0, (topic.complexity || 2) - 1);
  return Math.min(4, base + complexityBoost);
}

function examForTopic(plan: StudyPlanState, subjectId: string, topicId: string, notBefore: Date) {
  return plan.exams
    .filter((exam) => {
      const date = parseDate(exam.date);
      return exam.subjectId === subjectId && exam.topicIds.includes(topicId) && date && date >= notBefore;
    })
    .sort((a, b) => a.date.localeCompare(b.date))[0] || null;
}

function availableWeeklyCapacity(plan: StudyPlanState, start: Date, end: Date) {
  const blocked = new Set(plan.blockedDates);
  const horizonEnd = end < addDays(start, 41) ? end : addDays(start, 41);
  const totals = new Map<string, number>();
  for (let cursor = new Date(start); cursor <= horizonEnd; cursor = addDays(cursor, 1)) {
    const week = weekKey(cursor);
    const capacity = blocked.has(localIso(cursor)) ? 0 : dateCapacity(plan, cursor);
    totals.set(week, (totals.get(week) || 0) + capacity);
  }
  const weeks = [...totals.values()];
  if (!weeks.length) return 0;
  const average = weeks.reduce((sum, value) => sum + value, 0) / weeks.length;
  return Math.max(0, Math.min(14, Math.round(average)));
}

function weeksBetween(start: Date, end: Date) {
  return Math.max(1, Math.ceil(Math.max(0, end.getTime() - start.getTime()) / (7 * 86_400_000)));
}

function workloadDemand(plan: StudyPlanState, start: Date, end: Date, sessionMinutes: number) {
  const topicUnits: Array<{ units: number; deadline: Date }> = [];
  let complexityTotal = 0;
  let topicCount = 0;
  for (const subject of plan.subjects) {
    for (const topic of subject.topics) {
      const exam = examForTopic(plan, subject.id, topic.id, start);
      const examDate = exam ? parseDate(exam.date) : null;
      topicUnits.push({ units: paceTopicBlocks(plan, subject, topic), deadline: examDate ? addDays(examDate, -4) : end });
      complexityTotal += topic.complexity || 2;
      topicCount += 1;
    }
  }

  const assignmentUnits = plan.assignments.map((assignment) => {
    const due = parseDate(assignment.dueDate) || end;
    const chunk = Math.max(25, Math.min(sessionMinutes, 75));
    const work = Math.max(1, Math.ceil((assignment.estimatedMinutes || 120) / chunk));
    return { units: work + (assignment.reviewMinutes > 0 ? 1 : 0), deadline: due };
  });

  const examReviewUnits = plan.exams.map((exam) => {
    const date = parseDate(exam.date);
    if (!date) return null;
    const reviews = plan.pace === "comfortable" ? 1 : plan.pace === "intensive" ? 3 : 2;
    return { units: reviews, deadline: date };
  }).filter((item): item is { units: number; deadline: Date } => Boolean(item));

  const allUnits = [...topicUnits, ...assignmentUnits, ...examReviewUnits];
  const totalUnits = allUnits.reduce((sum, item) => sum + item.units, 0);
  if (!totalUnits) return { weeklyDemand: 0, averageComplexity: 0, deadlinePressure: 0 };

  const baseline = Math.max(1, Math.ceil(totalUnits / weeksBetween(start, end)));
  const deadlines = [...new Set(allUnits.map((item) => localIso(item.deadline)))].map((value) => parseDate(value)!).sort((a, b) => a.getTime() - b.getTime());
  let deadlinePressure = 0;
  for (const deadline of deadlines) {
    if (deadline < start) continue;
    const unitsDue = allUnits.filter((item) => item.deadline <= deadline).reduce((sum, item) => sum + item.units, 0);
    deadlinePressure = Math.max(deadlinePressure, Math.ceil(unitsDue / weeksBetween(start, deadline)));
  }
  return {
    weeklyDemand: Math.max(baseline, deadlinePressure),
    averageComplexity: topicCount ? complexityTotal / topicCount : 0,
    deadlinePressure,
  };
}

function preferredWeeklyCapacity(plan: StudyPlanState, start: Date, end: Date, sessionMinutes: number) {
  const available = availableWeeklyCapacity(plan, start, end);
  const demand = workloadDemand(plan, start, end, sessionMinutes);
  const explicitCap = plan.weeklySessionTarget ? Math.max(1, Math.min(14, plan.weeklySessionTarget)) : available;
  const usable = Math.min(available, explicitCap);
  const recommended = demand.weeklyDemand ? Math.min(usable, Math.max(1, demand.weeklyDemand)) : 0;
  const ratio = demand.weeklyDemand ? demand.weeklyDemand / Math.max(1, usable) : 0;
  const weeklyLoad: GeneratedStudyPlan["weeklyLoad"] = ratio > 1 ? "overloaded" : ratio > 0.78 ? "busy" : ratio > 0.42 ? "balanced" : "light";
  const reasons: string[] = [];
  if (plan.subjects.reduce((sum, subject) => sum + subject.topics.length, 0)) reasons.push("syllabus size");
  if (demand.averageComplexity >= 2.4) reasons.push("topic complexity");
  if (plan.assignments.length) reasons.push("assignment workload");
  if (plan.exams.some((exam) => Boolean(parseDate(exam.date))) || plan.assignments.some((assignment) => Boolean(parseDate(assignment.dueDate)))) reasons.push("deadlines");
  reasons.push("availability");
  return { weeklyCapacity: recommended, available, weeklyLoad, averageComplexity: demand.averageComplexity, weeklyDemand: demand.weeklyDemand, reason: reasons.slice(0, 3).join(" + ") };
}

export function generateStudySchedule(plan: StudyPlanState, todayInput = new Date()): GeneratedStudyPlan {
  const configuredStart = parseDate(plan.startDate) || todayInput;
  const today = new Date(todayInput.getFullYear(), todayInput.getMonth(), todayInput.getDate());
  const start = configuredStart > today ? configuredStart : today;
  const configuredEnd = parseDate(plan.endDate) || addDays(start, 140);
  const end = configuredEnd > start ? configuredEnd : addDays(start, 90);
  const dates = candidateStudyDates(plan, start, end);
  const sessionMinutes = effectiveSessionMinutes(plan);
  const weeklyPattern = preferredWeeklyCapacity(plan, start, end, sessionMinutes);
  const weeklyCapacity = weeklyPattern.weeklyCapacity;
  const occupied = new Map<string, number>();
  const occupiedWeek = new Map<string, number>();
  const blocks: StudyBlock[] = [];
  let unscheduledBlocks = 0;

  function reserve(date: Date) {
    const key = localIso(date);
    const week = weekKey(date);
    occupied.set(key, (occupied.get(key) || 0) + 1);
    occupiedWeek.set(week, (occupiedWeek.get(week) || 0) + 1);
  }

  function bestDate(deadline: Date, subjectId: string, targetDate: Date, preferLater = false, notBefore?: Date) {
    let best: Date | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const date of dates) {
      if (date > deadline) continue;
      if (notBefore && date < notBefore) continue;
      const key = localIso(date);
      const week = weekKey(date);
      const used = occupied.get(key) || 0;
      const weekUsed = occupiedWeek.get(week) || 0;
      if (used >= dateCapacity(plan, date) || weekUsed >= weeklyCapacity) continue;
      const level = plan.availability[weekdayKey(date)] || 0;
      const sameSubject = blocks.some((block) => block.date === key && block.subjectId === subjectId && !["exam", "deadline", "reminder"].includes(block.type));
      const distance = Math.abs(date.getTime() - targetDate.getTime()) / 86_400_000;
      const laterPenalty = preferLater ? Math.max(0, (targetDate.getTime() - date.getTime()) / 86_400_000) * 0.4 : 0;
      const score = distance + laterPenalty + used * 5 + weekUsed * 0.6 + (sameSubject ? 8 : 0) - level * 1.5;
      if (score < bestScore) {
        bestScore = score;
        best = date;
      }
    }
    return best;
  }

  // Assignments reserve capacity first because they usually have hard deadlines.
  const datedAssignments = [...plan.assignments].sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
  for (const assignment of datedAssignments) {
    const subject = plan.subjects.find((item) => item.id === assignment.subjectId);
    if (!subject) continue;
    const due = parseDate(assignment.dueDate) || end;
    const workDeadline = due > start ? addDays(due, -1) : start;
    const estimated = assignment.estimatedMinutes || 120;
    const chunkMinutes = Math.max(25, Math.min(sessionMinutes, 75));
    const workCount = Math.max(1, Math.min(14, Math.ceil(estimated / chunkMinutes)));
    const span = Math.max(1, workDeadline.getTime() - start.getTime());

    for (let index = 0; index < workCount; index += 1) {
      const target = new Date(start.getTime() + span * ((index + 1) / (workCount + 1)));
      const date = bestDate(workDeadline, subject.id, target, true);
      if (!date) { unscheduledBlocks += 1; continue; }
      reserve(date);
      blocks.push({
        id: `assignment-work:${assignment.id}:${index}`,
        date: localIso(date),
        subjectId: subject.id,
        assignmentId: assignment.id,
        title: `${index === 0 ? "Start" : "Work"} · ${assignment.title}`,
        type: "assignment",
        durationMinutes: Math.min(chunkMinutes, Math.max(20, estimated - index * chunkMinutes)),
        reason: assignment.aiEstimated ? "Work block based on the AI effort estimate." : "Work block reserved before the assignment deadline.",
      });
    }

    if (assignment.reviewMinutes > 0 && due > start) {
      const reviewTarget = addDays(due, -2);
      const date = bestDate(workDeadline, subject.id, reviewTarget, true);
      if (date) {
        reserve(date);
        blocks.push({
          id: `assignment-review:${assignment.id}`,
          date: localIso(date),
          subjectId: subject.id,
          assignmentId: assignment.id,
          title: `Review · ${assignment.title}`,
          type: "review",
          durationMinutes: assignment.reviewMinutes,
          reason: "Final quality check before submission.",
        });
      } else {
        unscheduledBlocks += 1;
      }
    }

    if (assignment.dueDate) {
      for (const offset of assignment.reminderDaysBefore) {
        const reminderDate = addDays(due, -offset);
        if (reminderDate < start) continue;
        blocks.push({
          id: `assignment-reminder:${assignment.id}:${offset}`,
          date: localIso(reminderDate),
          subjectId: subject.id,
          assignmentId: assignment.id,
          title: `${offset === 0 ? "Due today" : `${offset}d left`} · ${assignment.title}`,
          type: "reminder",
          durationMinutes: 0,
          reason: "Assignment reminder.",
        });
      }
      blocks.push({
        id: `assignment-deadline:${assignment.id}`,
        date: assignment.dueDate,
        subjectId: subject.id,
        assignmentId: assignment.id,
        title: `Due · ${assignment.title}`,
        type: "deadline",
        durationMinutes: 0,
        reason: assignment.deliverables.length ? `${assignment.deliverables.length} deliverable${assignment.deliverables.length === 1 ? "" : "s"} expected.` : "Assignment deadline.",
      });
    }
  }

  const topicQueues: Array<{ subject: StudySubject; topic: StudyTopic; exam: StudyExam | null; deadline: Date; count: number; score: number }> = [];
  for (const subject of plan.subjects) {
    for (const topic of subject.topics) {
      const exam = examForTopic(plan, subject.id, topic.id, start);
      const examDate = exam ? parseDate(exam.date) : null;
      const deadline = examDate ? addDays(examDate, -4) : end;
      let score = topic.complexity * 3;
      if (plan.focus === "exams" && exam) score += 24;
      topicQueues.push({ subject, topic, exam, deadline, count: paceTopicBlocks(plan, subject, topic), score });
    }
  }
  topicQueues.sort((a, b) => a.deadline.getTime() - b.deadline.getTime() || b.score - a.score);
  const totalLearningBlocks = topicQueues.reduce((sum, item) => sum + item.count, 0) + datedAssignments.reduce((sum, item) => sum + Math.max(1, Math.ceil((item.estimatedMinutes || 120) / Math.max(25, Math.min(sessionMinutes, 75)))), 0);

  for (const item of topicQueues) {
    const usableDeadline = item.deadline < start ? start : item.deadline;
    const span = Math.max(1, usableDeadline.getTime() - start.getTime());
    for (let index = 0; index < item.count; index += 1) {
      const focusShift = plan.focus === "exams" && item.exam ? 0.8 : 1;
      const target = new Date(start.getTime() + span * ((index + 1) / (item.count + 1)) * focusShift);
      const date = bestDate(item.deadline, item.subject.id, target);
      if (!date) { unscheduledBlocks += 1; continue; }
      reserve(date);
      const type: StudyBlockType = index === item.count - 1 && item.count > 1 ? "practice" : "learn";
      blocks.push({
        id: `learn:${item.subject.id}:${item.topic.id}:${index}`,
        date: localIso(date),
        subjectId: item.subject.id,
        topicId: item.topic.id,
        examId: item.exam?.id,
        title: type === "practice" ? `Practice · ${item.topic.title}` : item.topic.title,
        type,
        durationMinutes: sessionMinutes,
        reason: item.exam ? `Build this before ${item.exam.title}.` : "Keep the syllabus moving at a sustainable pace.",
      });
    }
  }

  for (const exam of plan.exams) {
    const examDate = parseDate(exam.date);
    if (!examDate || examDate < start || examDate > addDays(end, 50)) continue;
    const subject = plan.subjects.find((item) => item.id === exam.subjectId);
    if (!subject) continue;
    const selectedTopics = subject.topics.filter((topic) => exam.topicIds.includes(topic.id));
    const reviewOffsets = plan.pace === "comfortable" ? [-7] : plan.pace === "intensive" ? [-10, -5, -2] : [-7, -2];
    reviewOffsets.forEach((offset, index) => {
      const target = addDays(examDate, offset);
      if (target < start) return;
      const date = bestDate(addDays(examDate, -1), subject.id, target, true);
      if (!date) { unscheduledBlocks += 1; return; }
      reserve(date);
      blocks.push({
        id: `review:${exam.id}:${offset}`,
        date: localIso(date),
        subjectId: subject.id,
        examId: exam.id,
        title: `${index === reviewOffsets.length - 1 ? "Final review" : "Review"} · ${exam.title}`,
        type: "review",
        durationMinutes: Math.min(120, sessionMinutes),
        reason: selectedTopics.length ? `Review ${selectedTopics.length} selected topic${selectedTopics.length === 1 ? "" : "s"} for the exam.` : "Review the subject scope currently assigned to this exam.",
      });
    });
    blocks.push({
      id: `exam:${exam.id}`,
      date: exam.date,
      subjectId: subject.id,
      examId: exam.id,
      title: exam.title || `${subject.name} exam`,
      type: "exam",
      durationMinutes: 0,
      reason: selectedTopics.length ? `${selectedTopics.length} topic${selectedTopics.length === 1 ? "" : "s"} selected.` : "Exam scope not specified yet.",
    });
  }

  // A missed work/study block creates one catch-up slot on the next available day.
  const baseBlocks = [...blocks];
  for (const source of baseBlocks) {
    if (plan.sessionStatuses[source.id] !== "missed") continue;
    if (["exam", "deadline", "reminder"].includes(source.type)) continue;
    const sourceDate = parseDate(source.date);
    if (!sourceDate || sourceDate > today) continue;
    const catchupStart = addDays(today, 1);
    const candidates = dates.filter((date) => date >= catchupStart);
    const target = candidates[0];
    if (!target) continue;
    const date = bestDate(end, source.subjectId, target, false, catchupStart);
    if (!date) continue;
    reserve(date);
    blocks.push({
      ...source,
      id: `catchup:${source.id}`,
      date: localIso(date),
      title: `Catch up · ${source.title.replace(/^(Start|Work|Practice|Review) · /, "")}`,
      type: "catchup",
      reason: "Rescheduled because the original block was marked as missed.",
    });
  }

  blocks.sort((a, b) => a.date.localeCompare(b.date) || fixedOrder(a.type) - fixedOrder(b.type));
  const actionableScheduled = blocks.filter((block) => !["exam", "deadline", "reminder"].includes(block.type) && !block.id.startsWith("catchup:")).length;
  return {
    blocks,
    overload: unscheduledBlocks > 0,
    unscheduledBlocks,
    totalLearningBlocks,
    scheduledLearningBlocks: actionableScheduled,
    effectiveSessionMinutes: sessionMinutes,
    effectiveWeeklyCapacity: weeklyCapacity,
    availableWeeklyCapacity: weeklyPattern.available,
    weeklyDemand: weeklyPattern.weeklyDemand,
    weeklyLoad: weeklyPattern.weeklyLoad,
    averageComplexity: weeklyPattern.averageComplexity,
    weeklyPatternReason: weeklyPattern.reason,
  };
}

function fixedOrder(type: StudyBlockType) {
  const order: Record<StudyBlockType, number> = { reminder: 0, learn: 1, assignment: 2, practice: 3, catchup: 4, review: 5, exam: 6, deadline: 7 };
  return order[type];
}

export function dateLabel(value: string, options?: Intl.DateTimeFormatOptions) {
  const date = parseDate(value);
  if (!date) return "Date TBD";
  return new Intl.DateTimeFormat("en-US", options || { day: "numeric", month: "short" }).format(date);
}
