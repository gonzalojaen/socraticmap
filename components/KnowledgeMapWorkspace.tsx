"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  loadCloudKnowledgeMap,
  loadCloudQuizzes,
  loadCloudStudyPlan,
  saveCloudKnowledgeMap,
  type SignedInUser,
} from "@/lib/firebase-client";
import {
  emptyGlobalKnowledgeMap,
  globalKnowledgeSummary,
  mergeQuizIntoKnowledgeMap,
  mergeSessionIntoKnowledgeMap,
  mergeStudyPlanIntoKnowledgeMap,
  normalizeGlobalKnowledgeMap,
  normalizeKnowledgeKey,
  type GlobalKnowledgeConcept,
  type GlobalKnowledgeMapState,
  type GlobalKnowledgeStatus,
  type GlobalKnowledgeSubject,
} from "@/lib/global-knowledge";
import { normalizeStudyPlan } from "@/lib/study-plan";
import { normalizeQuizSet, type SavedQuiz } from "@/lib/quizzes";
import type { SessionState } from "@/lib/types";

const GUEST_MAP_KEY = "socraticmap-guest-knowledge-map-v1";
const GUEST_QUIZZES_KEY = "socraticmap-guest-quizzes-v1";
const GUEST_PLAN_KEY = "socraticmap-guest-study-plan-v2";
const OLD_GUEST_PLAN_KEY = "socraticmap-guest-study-plan-v1";
const ROOT_ID = "knowledge-root";

type VisualKind = "book" | "brain" | "chemistry" | "history" | "language" | "leaf" | "math" | "physics";

const SUBJECT_COLORS = [
  "#4b9182",
  "#c66f5f",
  "#7f9a45",
  "#6577bd",
  "#b18755",
  "#519b70",
  "#b49a41",
  "#5f8bc0",
  "#9a6aa6",
  "#5f938e",
];

const NODE_WIDTH = {
  root: 230,
  subject: 230,
  topic: 220,
  concept: 228,
};

const NODE_HEIGHT = {
  subject: 86,
  topic: 92,
  concept: 82,
};

const LEVEL_GAP = 288;
const SUBJECT_CENTER_X = 345;
const NODE_GAP = 34;
const SUBJECT_GAP = 70;

const THEME_RULES: Array<{ subject: string; theme: string; terms: string[] }> = [
  {
    subject: "Mathematics",
    theme: "Algebra",
    terms: [
      "algebra",
      "equation",
      "inequality",
      "linear",
      "quadratic",
      "polynomial",
      "factor",
      "variable",
      "expression",
      "system of equations",
    ],
  },
  {
    subject: "Mathematics",
    theme: "Functions and Graphs",
    terms: ["function", "graph", "domain", "range", "slope", "intercept", "coordinate"],
  },
  {
    subject: "Mathematics",
    theme: "Calculus",
    terms: ["calculus", "limit", "derivative", "differentiation", "integral", "integration"],
  },
  {
    subject: "Mathematics",
    theme: "Geometry",
    terms: ["geometry", "angle", "triangle", "circle", "polygon", "area", "volume", "theorem"],
  },
  {
    subject: "Mathematics",
    theme: "Statistics and Probability",
    terms: ["statistics", "probability", "distribution", "mean", "median", "variance", "data"],
  },
  {
    subject: "Biology",
    theme: "Evolution",
    terms: ["evolution", "natural selection", "adaptation", "speciation", "fitness"],
  },
  {
    subject: "Biology",
    theme: "Genetics",
    terms: ["genetic", "gene", "dna", "inheritance", "allele", "chromosome"],
  },
  {
    subject: "Biology",
    theme: "Cells",
    terms: ["cell", "membrane", "organelle", "mitosis", "meiosis", "photosynthesis"],
  },
  {
    subject: "Biology",
    theme: "Ecology",
    terms: ["ecology", "ecosystem", "population", "community", "biodiversity", "food web"],
  },
  {
    subject: "Chemistry",
    theme: "Atomic Structure",
    terms: ["atom", "atomic", "electron", "proton", "neutron", "isotope"],
  },
  {
    subject: "Chemistry",
    theme: "Chemical Bonding",
    terms: ["bond", "bonding", "ionic", "covalent", "molecule", "compound"],
  },
  {
    subject: "Physics",
    theme: "Forces and Motion",
    terms: ["force", "motion", "velocity", "acceleration", "newton", "momentum"],
  },
  {
    subject: "Physics",
    theme: "Energy and Waves",
    terms: ["energy", "wave", "frequency", "amplitude", "sound", "light"],
  },
];

const FILTERS = [
  { id: "all", label: "All" },
  { id: "learned", label: "Learned" },
  { id: "progress", label: "In progress" },
  { id: "planned", label: "Not started" },
] as const;

type HistorySession = {
  id: string;
  title: string;
  session: SessionState;
  updatedAt: string;
};

type KnowledgeFilter = (typeof FILTERS)[number]["id"];
type BranchSide = "left" | "right";
type MindMapKind = "root" | "subject" | "topic" | "concept";

type KnowledgeStats = {
  concepts: number;
  learned: number;
  progress: number;
  planned: number;
  strong: number;
  mastered: number;
  evidence: number;
};

type MindMapItem = {
  id: string;
  key: string;
  kind: Exclude<MindMapKind, "root">;
  label: string;
  subjectName: string;
  subject?: GlobalKnowledgeSubject;
  concept?: GlobalKnowledgeConcept;
  children: MindMapItem[];
  parentId: string;
  topicLabel: string;
  status: GlobalKnowledgeStatus;
  stats: KnowledgeStats;
  accent: string;
  side: BranchSide;
  depth: number;
  visualKind: VisualKind;
  synthetic?: boolean;
};

type MindNodeData = {
  id: string;
  kind: MindMapKind;
  label: string;
  subtitle: string;
  meta: string;
  accent: string;
  status?: GlobalKnowledgeStatus;
  stats?: KnowledgeStats;
  concept?: GlobalKnowledgeConcept;
  subjectName?: string;
  topicLabel?: string;
  located: boolean;
  branchFocused: boolean;
  branchDimmed: boolean;
  collapsed: boolean;
  collapsible: boolean;
  childCount: number;
  hiddenCount: number;
  side: BranchSide;
  width: number;
  delay: number;
  animationMode?: "expand" | "collapse";
  visualKind: VisualKind;
  recent: boolean;
  summary?: ReturnType<typeof globalKnowledgeSummary>;
  onToggle?: (id: string) => void;
};

type MindFlowNode = Node<MindNodeData>;

type BranchAnimationState = {
  parentId: string;
  mode: "expand" | "collapse";
  ids: Set<string>;
  relativeDepthById: Map<string, number>;
  maxRelativeDepth: number;
};

const EXPAND_LEVEL_STEP = 360;
const EXPAND_LAYOUT_LEAD = 140;
const EXPAND_EDGE_DURATION = 330;
const EXPAND_NODE_OFFSET = 240;
const EXPAND_NODE_DURATION = 280;
const COLLAPSE_LEVEL_STEP = 360;
const COLLAPSE_NODE_DURATION = 280;
const COLLAPSE_EDGE_OFFSET = 80;
const COLLAPSE_EDGE_DURATION = 330;

function hashText(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function colorForKey(key: string) {
  return SUBJECT_COLORS[hashText(key) % SUBJECT_COLORS.length];
}

function themeNodeId(subjectKey: string, theme: string) {
  return `theme-${hashText(`${subjectKey}:${normalizeKnowledgeKey(theme)}`)}`;
}

function visualKindForSubject(subjectName: string): VisualKind {
  const key = normalizeKnowledgeKey(subjectName);
  if (key.includes("biology")) return "leaf";
  if (key.includes("mathematics") || key === "math") return "math";
  if (key.includes("physics")) return "physics";
  if (key.includes("chemistry")) return "chemistry";
  if (key.includes("history") || key.includes("geography")) return "history";
  if (key.includes("language") || key.includes("english") || key.includes("literature") || key.includes("spanish") || key.includes("french") || key.includes("german")) return "language";
  return "book";
}

function inferThemeLabel(subjectName: string, label: string) {
  const subjectKey = normalizeKnowledgeKey(subjectName);
  const labelKey = normalizeKnowledgeKey(label);
  if (!labelKey) return "";
  const rule = THEME_RULES.find((item) => {
    if (normalizeKnowledgeKey(item.subject) !== subjectKey) return false;
    return item.terms.some((term) => {
      const termKey = normalizeKnowledgeKey(term);
      return labelKey === termKey || labelKey.includes(termKey);
    });
  });
  return rule?.theme || "";
}

function sourceHandle(side: BranchSide) {
  return side === "left" ? "source-left" : "source-right";
}

function targetHandle(side: BranchSide) {
  return side === "left" ? "target-right" : "target-left";
}

function targetPosition(side: BranchSide) {
  return side === "left" ? Position.Right : Position.Left;
}

function sourcePosition(side: BranchSide) {
  return side === "left" ? Position.Left : Position.Right;
}

function statusLabel(status: GlobalKnowledgeStatus) {
  if (status === "planned") return "Not started";
  if (status === "exploring") return "Emerging";
  if (status === "emerging") return "Emerging";
  if (status === "developing") return "Developing";
  if (status === "strong") return "Strong";
  return "Mastered";
}

function statusTone(status: GlobalKnowledgeStatus) {
  if (status === "planned") return "planned";
  if (status === "mastered") return "mastered";
  if (status === "strong") return "strong";
  if (status === "developing") return "developing";
  return "emerging";
}

function edgeTone(status: GlobalKnowledgeStatus) {
  if (status === "planned") return "planned";
  if (status === "strong" || status === "mastered") return "learned";
  return "learning";
}

function isDirectlyStudied(concept: GlobalKnowledgeConcept | undefined) {
  return Boolean(concept && concept.evidenceCount > 0);
}

function isInProgress(concept: GlobalKnowledgeConcept | undefined) {
  if (!concept || concept.status === "planned") return false;
  return concept.status === "exploring" || concept.status === "emerging" || concept.status === "developing";
}

function emptyStats(): KnowledgeStats {
  return { concepts: 0, learned: 0, progress: 0, planned: 0, strong: 0, mastered: 0, evidence: 0 };
}

function statsForConcept(concept: GlobalKnowledgeConcept): KnowledgeStats {
  const learned = isDirectlyStudied(concept) ? 1 : 0;
  const progress = isInProgress(concept) ? 1 : 0;
  const strong = concept.status === "strong" || concept.status === "mastered" ? 1 : 0;
  const mastered = concept.status === "mastered" ? 1 : 0;
  return {
    concepts: 1,
    learned,
    progress,
    planned: concept.status === "planned" ? 1 : 0,
    strong,
    mastered,
    evidence: concept.evidenceCount,
  };
}

function addStats(...items: KnowledgeStats[]) {
  return items.reduce((total, item) => ({
    concepts: total.concepts + item.concepts,
    learned: total.learned + item.learned,
    progress: total.progress + item.progress,
    planned: total.planned + item.planned,
    strong: total.strong + item.strong,
    mastered: total.mastered + item.mastered,
    evidence: total.evidence + item.evidence,
  }), emptyStats());
}

function aggregateStatus(concept: GlobalKnowledgeConcept | undefined, childStats: KnowledgeStats): GlobalKnowledgeStatus {
  if (concept && (concept.status !== "planned" || !childStats.learned)) return concept.status;
  if (!childStats.learned && !childStats.progress) return "planned";
  if (childStats.learned > 0 && childStats.mastered === childStats.learned && childStats.progress === 0 && childStats.planned === 0) return "mastered";
  if (childStats.learned > 0 && childStats.strong === childStats.learned && childStats.progress === 0) return "strong";
  return "developing";
}

function formatUpdated(value: string) {
  if (!value) return "Not studied yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function formatConfidence(value: number) {
  return `${Math.round(value * 100)}%`;
}

function hasChildConcepts(item: MindMapItem): boolean {
  return item.children.some((child) => child.kind === "concept" || hasChildConcepts(child));
}

function sortConcepts(concepts: GlobalKnowledgeConcept[]) {
  return [...concepts].sort((a, b) => {
    if (a.ordinal != null && b.ordinal != null) return a.ordinal - b.ordinal;
    if (a.ordinal != null) return -1;
    if (b.ordinal != null) return 1;
    if (a.status === "planned" && b.status !== "planned") return 1;
    if (a.status !== "planned" && b.status === "planned") return -1;
    return a.label.localeCompare(b.label);
  });
}

function shouldRenderAsTopic(concept: GlobalKnowledgeConcept, childCount: number) {
  return childCount > 0 || Boolean(concept.studyTopicId) || (concept.planned && !concept.parentKey);
}

function recomputeItem(item: MindMapItem, children: MindMapItem[]): MindMapItem {
  const childStats = addStats(...children.map((child) => child.stats));
  const ownStats = item.concept ? statsForConcept(item.concept) : emptyStats();
  const stats = addStats(ownStats, childStats);
  return {
    ...item,
    children,
    stats,
    status: aggregateStatus(item.concept, childStats),
  };
}

function reparentItem(item: MindMapItem, parentId: string, depth: number, inheritedTopic: string): MindMapItem {
  const topicLabel = item.kind === "topic" ? item.label : inheritedTopic;
  const children = item.children.map((child) => reparentItem(child, item.id, depth + 1, topicLabel));
  return recomputeItem({ ...item, parentId, depth, topicLabel }, children);
}

function makeSyntheticThemeItem(
  subject: GlobalKnowledgeSubject,
  theme: string,
  rawChildren: MindMapItem[],
  accent: string,
  side: BranchSide,
): MindMapItem {
  const id = themeNodeId(subject.key, theme);
  const children = rawChildren.map((child) => reparentItem(child, id, 2, theme));
  const stats = addStats(...children.map((child) => child.stats));
  return {
    id,
    key: `${subject.key}::theme::${normalizeKnowledgeKey(theme)}`,
    kind: "topic",
    label: theme,
    subjectName: subject.name,
    children,
    parentId: subject.id,
    topicLabel: theme,
    status: aggregateStatus(undefined, stats),
    stats,
    accent,
    side,
    depth: 1,
    visualKind: visualKindForSubject(subject.name),
    synthetic: true,
  };
}

function groupRootItemsByTheme(
  subject: GlobalKnowledgeSubject,
  items: MindMapItem[],
  accent: string,
  side: BranchSide,
) {
  const directItems: MindMapItem[] = [];
  const groupedItems = new Map<string, MindMapItem[]>();

  for (const item of items) {
    const theme = inferThemeLabel(subject.name, item.label);
    const isAlreadyTheme = theme && normalizeKnowledgeKey(theme) === normalizeKnowledgeKey(item.label);
    if (!theme || isAlreadyTheme) {
      directItems.push(reparentItem(item, subject.id, 1, item.kind === "topic" ? item.label : ""));
      continue;
    }
    const bucket = groupedItems.get(theme) || [];
    bucket.push(item);
    groupedItems.set(theme, bucket);
  }

  const themeItems = [...groupedItems.entries()].map(([theme, children]) => makeSyntheticThemeItem(subject, theme, children, accent, side));
  return [...themeItems, ...directItems].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "topic" ? -1 : 1;
    if (a.synthetic !== b.synthetic) return a.synthetic ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
}

function buildMindMapTree(map: GlobalKnowledgeMapState) {
  const conceptsByKey = new Map(map.concepts.map((concept) => [concept.key, concept]));
  const childrenByParentKey = new Map<string, GlobalKnowledgeConcept[]>();

  for (const concept of map.concepts) {
    const parent = concept.parentKey ? conceptsByKey.get(concept.parentKey) : null;
    if (!parent || parent.subject !== concept.subject) continue;
    const children = childrenByParentKey.get(parent.key) || [];
    children.push(concept);
    childrenByParentKey.set(parent.key, children);
  }

  const sortedSubjects = [...map.subjects].sort((a, b) => a.name.localeCompare(b.name));

  function makeConceptItem(
    concept: GlobalKnowledgeConcept,
    parentId: string,
    side: BranchSide,
    accent: string,
    depth: number,
    inheritedTopic: string,
    visited: Set<string>,
  ): MindMapItem {
    const childConcepts = sortConcepts(childrenByParentKey.get(concept.key) || []).filter((child) => !visited.has(child.key));
    const kind = shouldRenderAsTopic(concept, childConcepts.length) ? "topic" : "concept";
    const topicLabel = kind === "topic" ? concept.label : inheritedTopic;
    const visualKind = visualKindForSubject(concept.subject);
    const nextVisited = new Set(visited);
    nextVisited.add(concept.key);
    const children = childConcepts.map((child) => makeConceptItem(child, concept.id, side, accent, depth + 1, topicLabel, nextVisited));
    const childStats = addStats(...children.map((child) => child.stats));
    const ownStats = statsForConcept(concept);
    const stats = addStats(ownStats, childStats);
    const status = aggregateStatus(concept, childStats);
    return {
      id: concept.id,
      key: concept.key,
      kind,
      label: concept.label,
      subjectName: concept.subject,
      concept,
      children,
      parentId,
      topicLabel,
      status,
      stats,
      accent,
      side,
      depth,
      visualKind,
    };
  }

  return sortedSubjects.map((subject, index) => {
    const side: BranchSide = index % 2 === 0 ? "right" : "left";
    const accent = colorForKey(subject.key);
    const visualKind = visualKindForSubject(subject.name);
    const subjectConcepts = map.concepts.filter((concept) => concept.subject === subject.name);
    const rootConcepts = sortConcepts(subjectConcepts.filter((concept) => {
      if (!concept.parentKey) return true;
      const parent = conceptsByKey.get(concept.parentKey);
      return !parent || parent.subject !== concept.subject;
    }));
    const rawChildren = rootConcepts.map((concept) => makeConceptItem(concept, subject.id, side, accent, 1, "", new Set<string>()));
    const children = groupRootItemsByTheme(subject, rawChildren, accent, side);
    const stats = addStats(...children.map((child) => child.stats));
    const status = aggregateStatus(undefined, stats);
    return {
      id: subject.id,
      key: subject.key,
      kind: "subject" as const,
      label: subject.name,
      subjectName: subject.name,
      subject,
      children,
      parentId: ROOT_ID,
      topicLabel: "",
      status,
      stats,
      accent,
      side,
      depth: 0,
      visualKind,
    };
  });
}

function itemMatchesFilter(item: MindMapItem, filter: KnowledgeFilter) {
  if (filter === "all") return true;
  const concept = item.concept;
  if (!concept) return false;
  if (filter === "learned") return isDirectlyStudied(concept);
  if (filter === "progress") return isInProgress(concept);
  return concept.status === "planned";
}

function filterMindMapTree(items: MindMapItem[], filter: KnowledgeFilter): MindMapItem[] {
  if (filter === "all") return items;
  return items.flatMap((item) => {
    const children = filterMindMapTree(item.children, filter);
    if (itemMatchesFilter(item, filter) || children.length) {
      return [{ ...item, children }];
    }
    return [];
  });
}

function indexMindMap(items: MindMapItem[]) {
  const itemsById = new Map<string, MindMapItem>();
  const itemsByKey = new Map<string, MindMapItem>();
  const parentById = new Map<string, string>();

  function visit(item: MindMapItem) {
    itemsById.set(item.id, item);
    itemsByKey.set(item.key, item);
    parentById.set(item.id, item.parentId);
    item.children.forEach(visit);
  }

  items.forEach(visit);
  return { itemsById, itemsByKey, parentById };
}

function searchMindMap(items: MindMapItem[], query: string) {
  const needle = normalizeKnowledgeKey(query);
  const ids = new Set<string>();
  if (!needle) return ids;

  function visit(item: MindMapItem) {
    const text = normalizeKnowledgeKey([
      item.label,
      item.subjectName,
      item.topicLabel,
      item.kind,
      item.concept ? statusLabel(item.concept.status) : "",
    ].filter(Boolean).join(" "));
    if (text.includes(needle)) ids.add(item.id);
    item.children.forEach(visit);
  }

  items.forEach(visit);
  return ids;
}

function filterLabel(filter: KnowledgeFilter) {
  return FILTERS.find((item) => item.id === filter)?.label || "All";
}

function collectBranchIds(item: MindMapItem, ids: Set<string>) {
  ids.add(item.id);
  item.children.forEach((child) => collectBranchIds(child, ids));
}

function visibleDescendantAnimation(item: MindMapItem, collapsedIds: Set<string>, mode: "expand" | "collapse"): BranchAnimationState {
  const ids = new Set<string>();
  const relativeDepthById = new Map<string, number>();
  let maxRelativeDepth = 0;

  function visit(parent: MindMapItem, relativeDepth: number) {
    for (const child of parent.children) {
      ids.add(child.id);
      relativeDepthById.set(child.id, relativeDepth);
      maxRelativeDepth = Math.max(maxRelativeDepth, relativeDepth);
      if (!collapsedIds.has(child.id)) visit(child, relativeDepth + 1);
    }
  }

  visit(item, 1);
  return { parentId: item.id, mode, ids, relativeDepthById, maxRelativeDepth };
}

function branchAnimationTotalMs(animation: BranchAnimationState) {
  if (!animation.maxRelativeDepth) return 0;
  if (animation.mode === "expand") {
    return EXPAND_LAYOUT_LEAD + (animation.maxRelativeDepth - 1) * EXPAND_LEVEL_STEP + EXPAND_NODE_OFFSET + EXPAND_NODE_DURATION + 90;
  }
  return (animation.maxRelativeDepth - 1) * COLLAPSE_LEVEL_STEP + COLLAPSE_EDGE_OFFSET + COLLAPSE_EDGE_DURATION + 120;
}

function branchIdsForHover(id: string, index: ReturnType<typeof indexMindMap>) {
  const ids = new Set<string>();
  if (!id) return ids;
  const item = index.itemsById.get(id);
  if (!item) return ids;
  ids.add(ROOT_ID);
  collectBranchIds(item, ids);
  let cursor = index.parentById.get(id);
  while (cursor) {
    ids.add(cursor);
    if (cursor === ROOT_ID) break;
    cursor = index.parentById.get(cursor);
  }
  return ids;
}

function visibleChildren(item: MindMapItem, collapsedIds: Set<string>) {
  return collapsedIds.has(item.id) ? [] : item.children;
}

function hiddenBranchCount(item: MindMapItem, visible: MindMapItem[]) {
  return Math.max(0, item.children.length - visible.length);
}

function subtreeHeight(item: MindMapItem, collapsedIds: Set<string>): number {
  const children = visibleChildren(item, collapsedIds);
  const ownHeight = NODE_HEIGHT[item.kind];
  if (!children.length) return ownHeight;
  const childrenHeight = children.reduce((sum, child) => sum + subtreeHeight(child, collapsedIds), 0) + Math.max(0, children.length - 1) * NODE_GAP;
  return Math.max(ownHeight, childrenHeight);
}

function sideHeight(items: MindMapItem[], collapsedIds: Set<string>) {
  if (!items.length) return 0;
  return items.reduce((sum, item) => sum + subtreeHeight(item, collapsedIds), 0) + Math.max(0, items.length - 1) * SUBJECT_GAP;
}

function itemSubtitle(item: MindMapItem) {
  if (item.kind === "subject") return "Subject";
  if (item.kind === "topic") return item.concept?.studyTopicId ? "Syllabus topic" : "Theme / topic";
  return item.topicLabel ? item.topicLabel : "Concept / skill";
}

function itemMeta(item: MindMapItem) {
  if (item.kind === "subject") {
    const pieces = [`${item.stats.concepts} mapped`];
    if (item.stats.learned) pieces.push(`${item.stats.learned} learned`);
    if (item.stats.planned) pieces.push(`${item.stats.planned} not started`);
    return pieces.join(" / ");
  }
  if (item.kind === "topic" && item.children.length) {
    const concepts = hasChildConcepts(item) ? `${item.children.length} branches` : `${item.children.length} items`;
    return `${concepts} / ${statusLabel(item.status)}`;
  }
  const concept = item.concept;
  if (!concept || concept.status === "planned") return "Not studied yet";
  return concept.evidenceCount > 0 ? `${statusLabel(concept.status)} / ${Math.round(concept.mastery)}%` : statusLabel(concept.status);
}

function nodePosition(centerX: number, centerY: number, width: number, height: number) {
  return { x: centerX - width / 2, y: centerY - height / 2 };
}

function makeEdge(
  source: MindMapItem | null,
  target: MindMapItem,
  index: number,
  branchFocusIds: Set<string>,
  recentIds: Set<string>,
  animationState?: BranchAnimationState | null,
): Edge {
  const sourceId = source?.id || ROOT_ID;
  const status = target.status;
  const focusClass = branchFocusIds.size
    ? branchFocusIds.has(sourceId) && branchFocusIds.has(target.id)
      ? " is-branch-focused"
      : " is-branch-dimmed"
    : "";
  const isAnimating = Boolean(animationState?.ids.has(target.id));
  const animationClass = isAnimating ? ` is-animating--${animationState!.mode}` : "";
  const recentClass = recentIds.has(target.id) ? " is-recent-knowledge" : "";
  const className = source
    ? `mind-map-edge global-edge--${edgeTone(status)} branch-${index % SUBJECT_COLORS.length}${focusClass}${animationClass}${recentClass}`
    : `mind-map-edge global-edge--subject branch-${index % SUBJECT_COLORS.length}${focusClass}${animationClass}${recentClass}`;
  const relativeDepth = isAnimating ? animationState!.relativeDepthById.get(target.id) || 1 : 0;
  const reverseDepth = isAnimating ? animationState!.maxRelativeDepth - relativeDepth : 0;
  const edgeDelay = !isAnimating
    ? 0
    : animationState!.mode === "expand"
      ? EXPAND_LAYOUT_LEAD + (relativeDepth - 1) * EXPAND_LEVEL_STEP
      : reverseDepth * COLLAPSE_LEVEL_STEP + COLLAPSE_EDGE_OFFSET;
  const edgeDuration = animationState?.mode === "collapse" ? COLLAPSE_EDGE_DURATION : EXPAND_EDGE_DURATION;
  return {
    id: `${sourceId}-${target.id}`,
    source: sourceId,
    target: target.id,
    sourceHandle: source ? sourceHandle(target.side) : target.side,
    targetHandle: targetHandle(target.side),
    type: "smoothstep",
    className,
    style: {
      stroke: target.accent,
      strokeWidth: source ? 2.6 : 3.8,
      ["--edge-delay" as any]: `${edgeDelay}ms`,
      ["--edge-anim-duration" as any]: `${edgeDuration}ms`,
    } as any,
    animated: false,
  };
}

function layoutMindMap(
  subjects: MindMapItem[],
  collapsedIds: Set<string>,
  locatedIds: Set<string>,
  branchFocusIds: Set<string>,
  recentIds: Set<string>,
  onToggle: (id: string) => void,
  summary: ReturnType<typeof globalKnowledgeSummary>,
  rootLabel: string,
  animationState?: BranchAnimationState | null,
) {
  const nodes: MindFlowNode[] = [{
    id: ROOT_ID,
    type: "root",
    position: { x: -NODE_WIDTH.root / 2, y: -88 },
    data: {
      id: ROOT_ID,
      kind: "root",
      label: rootLabel,
      subtitle: "Long-term academic structure",
      meta: `${summary.subjects} subjects / ${summary.concepts} topics and concepts`,
      accent: "#4b9182",
      located: false,
      branchFocused: branchFocusIds.has(ROOT_ID),
      branchDimmed: Boolean(branchFocusIds.size && !branchFocusIds.has(ROOT_ID)),
      collapsed: false,
      collapsible: false,
      childCount: subjects.length,
      hiddenCount: 0,
      side: "right",
      width: NODE_WIDTH.root,
      delay: 0,
      visualKind: "brain",
      recent: false,
      summary,
    },
    draggable: false,
    selectable: false,
  }];
  const edges: Edge[] = [];
  const visibleIds = new Set<string>([ROOT_ID]);
  const right = subjects.filter((item) => item.side === "right");
  const left = subjects.filter((item) => item.side === "left");

  function addItem(item: MindMapItem, parent: MindMapItem | null, centerY: number, branchIndex: number) {
    const width = NODE_WIDTH[item.kind];
    const height = NODE_HEIGHT[item.kind];
    const direction = item.side === "left" ? -1 : 1;
    const centerX = item.kind === "subject"
      ? direction * SUBJECT_CENTER_X
      : direction * (SUBJECT_CENTER_X + LEVEL_GAP * item.depth);
    const childCount = item.children.length;
    const collapsed = collapsedIds.has(item.id);
    const children = visibleChildren(item, collapsedIds);
    const hiddenCount = hiddenBranchCount(item, children);
    const branchFocused = branchFocusIds.has(item.id);
    const branchDimmed = Boolean(branchFocusIds.size && !branchFocused);

    nodes.push({
      id: item.id,
      type: item.kind,
      position: nodePosition(centerX, centerY, width, height),
      data: {
        id: item.id,
        kind: item.kind,
        label: item.label,
        subtitle: itemSubtitle(item),
        meta: itemMeta(item),
        accent: item.accent,
        status: item.status,
        stats: item.stats,
        concept: item.concept,
        subjectName: item.subjectName,
        topicLabel: item.topicLabel,
        located: locatedIds.has(item.id),
        branchFocused,
        branchDimmed,
        collapsed,
        collapsible: childCount > 0,
        childCount,
        hiddenCount,
        side: item.side,
        width,
        delay: animationState?.ids.has(item.id)
          ? animationState.mode === "expand"
            ? EXPAND_LAYOUT_LEAD + ((animationState.relativeDepthById.get(item.id) || 1) - 1) * EXPAND_LEVEL_STEP + EXPAND_NODE_OFFSET
            : (animationState.maxRelativeDepth - (animationState.relativeDepthById.get(item.id) || 1)) * COLLAPSE_LEVEL_STEP
          : 0,
        animationMode: animationState?.ids.has(item.id) ? animationState.mode : undefined,
        visualKind: item.visualKind,
        recent: recentIds.has(item.id),
        onToggle,
      },
      draggable: true,
    });
    visibleIds.add(item.id);
    edges.push(makeEdge(parent, item, branchIndex, branchFocusIds, recentIds, animationState));

    if (!children.length) return;
    let cursor = centerY - (children.reduce((sum, child) => sum + subtreeHeight(child, collapsedIds), 0) + Math.max(0, children.length - 1) * NODE_GAP) / 2;
    for (const child of children) {
      const heightForChild = subtreeHeight(child, collapsedIds);
      addItem(child, item, cursor + heightForChild / 2, branchIndex);
      cursor += heightForChild + NODE_GAP;
    }
  }

  function addSide(items: MindMapItem[], side: BranchSide) {
    const totalHeight = sideHeight(items, collapsedIds);
    let cursor = -totalHeight / 2;
    items.forEach((item, index) => {
      const height = subtreeHeight(item, collapsedIds);
      addItem(item, null, cursor + height / 2, side === "right" ? index * 2 : index * 2 + 1);
      cursor += height + SUBJECT_GAP;
    });
  }

  addSide(right, "right");
  addSide(left, "left");
  return { nodes, edges, visibleIds };
}

function BrainMark() {
  return (
    <svg className="mind-brain-mark" viewBox="0 0 64 52" aria-hidden="true">
      <path d="M24 45c-8.5 0-15-5.8-15-13.3 0-4 1.8-7.5 4.7-9.9-.2-.8-.3-1.7-.3-2.6 0-5.9 5.2-10.7 11.5-10.7 2.8 0 5.4.9 7.3 2.5 2.1-1.6 4.8-2.5 7.8-2.5 6.7 0 12 5 12 11.1 0 .7-.1 1.4-.2 2.1 2.8 2.4 4.5 5.9 4.5 9.8 0 7.6-6.6 13.5-15.2 13.5H24Z" />
      <path d="M31.9 11.2v33.2M24.2 17c3.2.2 5.9 2.5 6.9 5.8M18.4 27.1c4.9-.2 9 2.7 10.4 7M40.4 16.5c-3.2.3-5.8 2.5-6.8 5.7M46 27.2c-4.9-.1-9 2.8-10.3 7.2M24.3 44.6c1.1-3.3 3.8-5.5 7.5-5.8M40.9 44.6c-1.2-3.3-4-5.5-7.8-5.8" />
    </svg>
  );
}

function SubjectMark({ kind }: { kind: VisualKind }) {
  if (kind === "leaf") {
    return (
      <svg className="mind-subject-symbol" viewBox="0 0 38 38" aria-hidden="true">
        <path d="M31.5 6.5C18 6.9 8.6 14.6 8.7 25.3c0 4.4 3.6 7.5 7.9 7.5 9.6 0 15.9-10.2 14.9-26.3Z" />
        <path d="M10.7 29.2c5-6.6 10.8-11.3 17.3-14.2M17.5 24.6l-.5-5.5M22.8 20.9l4.7.9" />
      </svg>
    );
  }
  if (kind === "math") {
    return (
      <svg className="mind-subject-symbol" viewBox="0 0 38 38" aria-hidden="true">
        <path d="M8 30h22M12 8v22M9 18h20M20 9l9 18M30 9l-9 18" />
        <circle cx="13" cy="26" r="2.4" />
        <circle cx="25" cy="14" r="2.4" />
      </svg>
    );
  }
  if (kind === "chemistry") {
    return (
      <svg className="mind-subject-symbol" viewBox="0 0 38 38" aria-hidden="true">
        <circle cx="13" cy="14" r="4.2" />
        <circle cx="25" cy="13" r="3.2" />
        <circle cx="23" cy="26" r="4.6" />
        <path d="M16.7 14h5.3M15.7 17.2l4.4 5.6" />
      </svg>
    );
  }
  if (kind === "physics") {
    return (
      <svg className="mind-subject-symbol" viewBox="0 0 38 38" aria-hidden="true">
        <circle cx="19" cy="19" r="2.8" />
        <path d="M7.5 19c4.3-8.2 18.7-8.2 23 0-4.3 8.2-18.7 8.2-23 0Z" />
        <path d="M19 7.5c8.2 4.3 8.2 18.7 0 23-8.2-4.3-8.2-18.7 0-23Z" />
      </svg>
    );
  }
  if (kind === "history") {
    return (
      <svg className="mind-subject-symbol" viewBox="0 0 38 38" aria-hidden="true">
        <path d="M10 9h18v20H10zM14 13h10M14 18h10M14 23h6" />
      </svg>
    );
  }
  return (
    <svg className="mind-subject-symbol" viewBox="0 0 38 38" aria-hidden="true">
      <path d="M10 9h12c3.3 0 6 2.7 6 6v14H16c-3.3 0-6-2.7-6-6V9Z" />
      <path d="M16 9v20M20 14h5M20 19h5" />
    </svg>
  );
}

function ClusterBadge({ data }: { data: MindNodeData }) {
  if (!data.hiddenCount) return null;
  const label = `${data.hiddenCount} hidden ${data.hiddenCount === 1 ? "item" : "items"}. Click to expand the branch.`;
  return <span className="mind-cluster-count" title={label}>+{data.hiddenCount}</span>;
}

function RootNode({ data }: NodeProps<Node<MindNodeData>>) {
  return (
    <div className={`mind-root-node ${data.branchFocused ? "is-branch-focused" : ""}`} style={{ width: data.width }}>
      <Handle id="right" type="source" position={Position.Right} className="knowledge-handle" />
      <Handle id="left" type="source" position={Position.Left} className="knowledge-handle" />
      <BrainMark />
      <strong>{data.label}</strong>
      <span>{data.meta}</span>
    </div>
  );
}

function ToggleButton({ data }: { data: MindNodeData }) {
  if (!data.collapsible) return null;
  const label = data.collapsed ? "Expand" : "Collapse";
  return (
    <button
      type="button"
      className="mind-node-toggle"
      onClick={(event) => {
        event.stopPropagation();
        data.onToggle?.(data.id);
      }}
      aria-label={`${label} ${data.label}`}
      title={`${label} ${data.label}`}
    >
      {data.collapsed ? "+" : "-"}
    </button>
  );
}

function SubjectNode({ data }: NodeProps<Node<MindNodeData>>) {
  return (
    <div
      className={`mind-subject-node shape-${data.visualKind} ${data.located ? "is-located" : ""} ${data.branchFocused ? "is-branch-focused" : ""} ${data.branchDimmed ? "is-branch-dimmed" : ""} ${data.collapsed ? "is-collapsed" : ""} ${data.animationMode ? `is-animating-${data.animationMode}` : ""} ${data.recent ? "is-recent-knowledge" : ""}`}
      style={{ width: data.width, ["--branch-color" as any]: data.accent, ["--enter-delay" as any]: `${data.delay}ms`, ["--node-anim-duration" as any]: `${data.animationMode === "collapse" ? COLLAPSE_NODE_DURATION : EXPAND_NODE_DURATION}ms` }}
    >
      <Handle id={targetHandle(data.side)} type="target" position={targetPosition(data.side)} className="knowledge-handle" />
      <Handle id={sourceHandle(data.side)} type="source" position={sourcePosition(data.side)} className="knowledge-handle" />
      <div className="mind-node-kicker"><span>{data.subtitle}</span><div className="mind-node-actions"><ClusterBadge data={data} /><ToggleButton data={data} /></div></div>
      <div className="mind-subject-title"><SubjectMark kind={data.visualKind} /><strong>{data.label}</strong></div>
      <small>{data.meta}</small>
    </div>
  );
}

function TopicNode({ data }: NodeProps<Node<MindNodeData>>) {
  const concept = data.concept;
  const assessed = isDirectlyStudied(concept);
  return (
    <div
      className={`mind-topic-node shape-${data.visualKind} status-${statusTone(data.status || "planned")} ${data.located ? "is-located" : ""} ${data.branchFocused ? "is-branch-focused" : ""} ${data.branchDimmed ? "is-branch-dimmed" : ""} ${data.collapsed ? "is-collapsed" : ""} ${data.animationMode ? `is-animating-${data.animationMode}` : ""} ${data.recent ? "is-recent-knowledge" : ""}`}
      style={{ width: data.width, ["--branch-color" as any]: data.accent, ["--enter-delay" as any]: `${data.delay}ms`, ["--node-anim-duration" as any]: `${data.animationMode === "collapse" ? COLLAPSE_NODE_DURATION : EXPAND_NODE_DURATION}ms` }}
    >
      <Handle id={targetHandle(data.side)} type="target" position={targetPosition(data.side)} className="knowledge-handle" />
      <Handle id={sourceHandle(data.side)} type="source" position={sourcePosition(data.side)} className="knowledge-handle" />
      <div className="mind-node-kicker"><span>{data.subtitle}</span><div className="mind-node-actions"><ClusterBadge data={data} /><ToggleButton data={data} /></div></div>
      <strong>{data.label}</strong>
      <div className="mind-node-meta">
        <span>{data.meta}</span>
        {assessed ? <b>{Math.round(concept!.mastery)}%</b> : null}
      </div>
      {assessed ? <div className="mind-node-track"><i style={{ width: `${concept!.mastery}%` }} /></div> : null}
    </div>
  );
}

function ConceptNode({ data }: NodeProps<Node<MindNodeData>>) {
  const concept = data.concept;
  const assessed = isDirectlyStudied(concept);
  return (
    <div
      className={`mind-concept-node shape-${data.visualKind} status-${statusTone(data.status || concept?.status || "planned")} ${data.located ? "is-located" : ""} ${data.branchFocused ? "is-branch-focused" : ""} ${data.branchDimmed ? "is-branch-dimmed" : ""} ${data.animationMode ? `is-animating-${data.animationMode}` : ""} ${data.recent ? "is-recent-knowledge" : ""}`}
      style={{ width: data.width, ["--branch-color" as any]: data.accent, ["--enter-delay" as any]: `${data.delay}ms`, ["--node-anim-duration" as any]: `${data.animationMode === "collapse" ? COLLAPSE_NODE_DURATION : EXPAND_NODE_DURATION}ms` }}
    >
      <Handle id={targetHandle(data.side)} type="target" position={targetPosition(data.side)} className="knowledge-handle" />
      <strong className="mind-concept-title"><span className="mind-concept-pip" aria-hidden="true" /><span>{data.label}</span></strong>
      <div className="mind-node-meta">
        <span>{concept ? statusLabel(concept.status) : "Concept / skill"}</span>
        {assessed ? <b>{Math.round(concept!.mastery)}%</b> : null}
      </div>
      {assessed ? <div className="mind-node-track"><i style={{ width: `${concept!.mastery}%` }} /></div> : <small>Not studied yet</small>}
    </div>
  );
}

const nodeTypes = { root: RootNode, subject: SubjectNode, topic: TopicNode, concept: ConceptNode };

function loadGuestMap() {
  try {
    const raw = localStorage.getItem(GUEST_MAP_KEY);
    return raw ? normalizeGlobalKnowledgeMap(JSON.parse(raw)) : emptyGlobalKnowledgeMap();
  } catch {
    return emptyGlobalKnowledgeMap();
  }
}

function loadGuestPlan() {
  try {
    const raw = localStorage.getItem(GUEST_PLAN_KEY) || localStorage.getItem(OLD_GUEST_PLAN_KEY);
    return raw ? normalizeStudyPlan(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function loadGuestQuizzes(): SavedQuiz[] {
  try {
    const raw = localStorage.getItem(GUEST_QUIZZES_KEY);
    const records = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(records)) return [];
    return records.flatMap((record: SavedQuiz) => {
      const quiz = normalizeQuizSet(record?.quiz);
      return quiz ? [{ ...record, id: record.id || quiz.id, quiz }] : [];
    }).slice(0, 30);
  } catch {
    return [];
  }
}

export default function KnowledgeMapWorkspace({ authUser, history, userName = "", recentKnowledgeKeys = [] }: { authUser: SignedInUser | null; history: HistorySession[]; userName?: string; recentKnowledgeKeys?: string[] }) {
  const [map, setMap] = useState<GlobalKnowledgeMapState>(() => emptyGlobalKnowledgeMap());
  const [ready, setReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<KnowledgeFilter>("all");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [initialBranchesReady, setInitialBranchesReady] = useState(false);
  const [hoveredId, setHoveredId] = useState("");
  const [flow, setFlow] = useState<ReactFlowInstance<MindFlowNode, Edge> | null>(null);
  const [branchAnimation, setBranchAnimation] = useState<BranchAnimationState | null>(null);
  const [branchAnimationActive, setBranchAnimationActive] = useState(false);
  const graphCardRef = useRef<HTMLElement | null>(null);
  const hoverClearRef = useRef<number | null>(null);
  const branchAnimationTimeoutRef = useRef<number | null>(null);
  const settleFrameRef = useRef<number | null>(null);
  const settleReleaseFrameRef = useRef<number | null>(null);

  const historyFingerprint = useMemo(() => history.map((item) => `${item.id}:${item.updatedAt}:${item.session.turnCount}`).join("|"), [history]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setError("");
        setReady(false);
        const [baseMap, studyPlan, quizRecords] = authUser
          ? await Promise.all([loadCloudKnowledgeMap(authUser.uid), loadCloudStudyPlan(authUser.uid), loadCloudQuizzes(authUser.uid)])
          : [loadGuestMap(), loadGuestPlan(), loadGuestQuizzes()] as const;
        let next = normalizeGlobalKnowledgeMap(baseMap || emptyGlobalKnowledgeMap());
        if (studyPlan) next = mergeStudyPlanIntoKnowledgeMap(next, studyPlan);
        for (const item of history) next = mergeSessionIntoKnowledgeMap(next, item.session);
        for (const record of quizRecords) {
          const quiz = normalizeQuizSet(record.quiz);
          if (quiz) next = mergeQuizIntoKnowledgeMap(next, quiz, record.attempt || null);
        }
        next = normalizeGlobalKnowledgeMap(next);
        if (cancelled) return;
        setMap(next);
        setReady(true);
        setSyncing(true);
        try {
          if (authUser) await saveCloudKnowledgeMap(authUser.uid, next);
          else localStorage.setItem(GUEST_MAP_KEY, JSON.stringify(next));
        } finally {
          if (!cancelled) setSyncing(false);
        }
      } catch {
        if (!cancelled) {
          setError("Your knowledge map could not be synced. The rest of SocraticMap can continue normally.");
          setReady(true);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [authUser?.uid, history, historyFingerprint]);

  const summary = useMemo(() => globalKnowledgeSummary(map), [map]);
  const tree = useMemo(() => buildMindMapTree(map), [map]);
  const rootLabel = useMemo(() => {
    const explicitName = userName.trim();
    if (explicitName) return explicitName;
    const accountName = authUser?.displayName?.trim();
    if (accountName) return accountName;
    const emailName = authUser?.email?.split("@")[0]?.trim();
    return emailName || "Learner";
  }, [userName, authUser?.displayName, authUser?.email]);
  const filteredTree = useMemo(() => filterMindMapTree(tree, filter), [tree, filter]);
  const filteredIndex = useMemo(() => indexMindMap(filteredTree), [filteredTree]);
  const locatedIds = useMemo(() => searchMindMap(filteredTree, query), [filteredTree, query]);
  const locatedKey = useMemo(() => [...locatedIds].sort().join("|"), [locatedIds]);
  const branchFocusIds = useMemo(() => branchIdsForHover(hoveredId, filteredIndex), [hoveredId, filteredIndex]);
  const recentKnowledgeKeySet = useMemo(() => new Set(recentKnowledgeKeys), [recentKnowledgeKeys]);
  const recentNodeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const key of recentKnowledgeKeySet) {
      const item = filteredIndex.itemsByKey.get(key);
      if (item) ids.add(item.id);
    }
    return ids;
  }, [recentKnowledgeKeySet, filteredIndex.itemsByKey]);

  useEffect(() => () => {
    if (hoverClearRef.current) window.clearTimeout(hoverClearRef.current);
    if (branchAnimationTimeoutRef.current) window.clearTimeout(branchAnimationTimeoutRef.current);
    if (settleFrameRef.current) window.cancelAnimationFrame(settleFrameRef.current);
    if (settleReleaseFrameRef.current) window.cancelAnimationFrame(settleReleaseFrameRef.current);
  }, []);

  const finishBranchAnimation = useCallback(() => {
    const card = graphCardRef.current;
    card?.classList.add("is-branch-settling");
    setBranchAnimation(null);
    setBranchAnimationActive(false);
    settleFrameRef.current = window.requestAnimationFrame(() => {
      settleReleaseFrameRef.current = window.requestAnimationFrame(() => {
        card?.classList.remove("is-branch-settling");
        settleFrameRef.current = null;
        settleReleaseFrameRef.current = null;
      });
    });
  }, []);

  const toggleCollapsed = useCallback((id: string) => {
    const item = filteredIndex.itemsById.get(id);
    if (!item || branchAnimationActive) return;
    setHoveredId("");

    const isCollapsed = collapsedIds.has(id);
    if (isCollapsed) {
      const nextCollapsed = new Set(collapsedIds);
      nextCollapsed.delete(id);
      const animation = visibleDescendantAnimation(item, nextCollapsed, "expand");
      setCollapsedIds(nextCollapsed);
      if (!animation.ids.size) return;
      setBranchAnimation(animation);
      setBranchAnimationActive(true);
      branchAnimationTimeoutRef.current = window.setTimeout(() => {
        finishBranchAnimation();
        branchAnimationTimeoutRef.current = null;
      }, branchAnimationTotalMs(animation));
      return;
    }

    const animation = visibleDescendantAnimation(item, collapsedIds, "collapse");
    if (!animation.ids.size) {
      setCollapsedIds((previous) => new Set(previous).add(id));
      return;
    }
    setBranchAnimation(animation);
    setBranchAnimationActive(true);
    branchAnimationTimeoutRef.current = window.setTimeout(() => {
      const card = graphCardRef.current;
      card?.classList.add("is-branch-settling");
      setCollapsedIds((previous) => {
        const next = new Set(previous);
        next.add(id);
        return next;
      });
      setBranchAnimation(null);
      setBranchAnimationActive(false);
      settleFrameRef.current = window.requestAnimationFrame(() => {
        settleReleaseFrameRef.current = window.requestAnimationFrame(() => {
          card?.classList.remove("is-branch-settling");
          settleFrameRef.current = null;
          settleReleaseFrameRef.current = null;
        });
      });
      branchAnimationTimeoutRef.current = null;
    }, branchAnimationTotalMs(animation));
  }, [branchAnimationActive, collapsedIds, filteredIndex.itemsById, finishBranchAnimation]);

  useEffect(() => {
    if (!ready || initialBranchesReady || !tree.length) return;
    setCollapsedIds(new Set(tree.filter((item) => item.children.length > 0).map((item) => item.id)));
    setInitialBranchesReady(true);
  }, [ready, initialBranchesReady, tree]);

  useEffect(() => {
    if (!initialBranchesReady || !recentNodeIds.size) return;
    setFilter("all");
    setCollapsedIds((previous) => {
      const next = new Set(previous);
      for (const id of recentNodeIds) {
        let cursor = filteredIndex.parentById.get(id);
        while (cursor && cursor !== ROOT_ID) {
          next.delete(cursor);
          cursor = filteredIndex.parentById.get(cursor);
        }
      }
      return next;
    });
  }, [initialBranchesReady, recentNodeIds, filteredIndex.parentById]);

  useEffect(() => {
    if (!query.trim() || !locatedIds.size) return;
    setCollapsedIds((previous) => {
      const next = new Set(previous);
      let changed = false;
      for (const id of locatedIds) {
        let cursor = filteredIndex.parentById.get(id);
        while (cursor && cursor !== ROOT_ID) {
          if (next.delete(cursor)) changed = true;
          cursor = filteredIndex.parentById.get(cursor);
        }
      }
      return changed ? next : previous;
    });
  }, [query, locatedKey, filteredIndex.parentById, locatedIds]);

  const displayedCollapsedIds = useMemo(() => {
    if (initialBranchesReady || !tree.length) return collapsedIds;
    return new Set(tree.filter((item) => item.children.length > 0).map((item) => item.id));
  }, [initialBranchesReady, tree, collapsedIds]);

  const graph = useMemo(
    () => layoutMindMap(filteredTree, displayedCollapsedIds, locatedIds, branchFocusIds, recentNodeIds, toggleCollapsed, summary, rootLabel, branchAnimation),
    [filteredTree, displayedCollapsedIds, locatedIds, branchFocusIds, recentNodeIds, toggleCollapsed, summary, rootLabel, branchAnimation],
  );

  const handleFlowInit = useCallback((instance: ReactFlowInstance<MindFlowNode, Edge>) => {
    setFlow(instance);
  }, []);


  const handleNodeClick = useCallback((_: unknown, node: Node) => {
    const data = node.data as MindNodeData;
    if (data.kind === "root" || !data.collapsible) return;
    toggleCollapsed(data.id);
  }, [toggleCollapsed]);

  const handleNodeHoverStart = useCallback((node: Node) => {
    if (branchAnimationActive) return;
    const data = node.data as MindNodeData;
    if (data.kind === "root") return;
    if (hoverClearRef.current) window.clearTimeout(hoverClearRef.current);
    hoverClearRef.current = null;
    setHoveredId(data.id);
  }, [branchAnimationActive]);

  const handleNodeHoverEnd = useCallback((node: Node) => {
    if (branchAnimationActive) return;
    const data = node.data as MindNodeData;
    if (hoverClearRef.current) window.clearTimeout(hoverClearRef.current);
    hoverClearRef.current = window.setTimeout(() => {
      setHoveredId((current) => current === data.id ? "" : current);
      hoverClearRef.current = null;
    }, 140);
  }, [branchAnimationActive]);

  function locateQuery() {
    if (!flow) return;
    const matches = [...locatedIds].filter((id) => graph.visibleIds.has(id));
    if (!query.trim()) {
      flow.fitView({ padding: 0.14, duration: 650, maxZoom: 0.84 });
      return;
    }
    if (!matches.length) return;
    const firstMatch = matches[0];
    const node = graph.nodes.find((item) => item.id === firstMatch);
    if (node) {
      const width = typeof node.data.width === "number" ? node.data.width : NODE_WIDTH.concept;
      const height = node.type === "subject" ? NODE_HEIGHT.subject : node.type === "topic" ? NODE_HEIGHT.topic : NODE_HEIGHT.concept;
      flow.setCenter(node.position.x + width / 2, node.position.y + height / 2, { zoom: 1.02, duration: 680 });
    } else {
      flow.fitView({ nodes: [{ id: firstMatch }], padding: 0.7, duration: 680, maxZoom: 1.02 });
    }
  }

  const visibleSubjectCount = filteredTree.length;

  return (
    <div className="knowledge-workspace-page">
      <header className="global-knowledge-header">
        <div>
          <span className="eyebrow">Your long-term learning structure</span>
          <h1>Knowledge Map</h1>
          <p>A living academic mind map of studied concepts, developing knowledge, and planned syllabus topics.</p>
        </div>
        <div className="global-knowledge-sync"><span className={syncing ? "is-syncing" : ""} />{syncing ? "Syncing map..." : authUser ? "Saved to your account" : "Saved on this device"}</div>
      </header>

      <div className="global-knowledge-stats">
        <article><span>Subjects</span><strong>{summary.subjects}</strong><small>main branches</small></article>
        <article><span>Mapped items</span><strong>{summary.concepts}</strong><small>topics and concepts</small></article>
        <article><span>Learned</span><strong>{summary.studied}</strong><small>with evidence</small></article>
        <article><span>Strong knowledge</span><strong>{summary.strong}</strong><small>solid understanding</small></article>
        <article><span>Not started</span><strong>{summary.toStudy}</strong><small>planned future topics</small></article>
      </div>

      <div className="global-knowledge-toolbar global-knowledge-toolbar--mindmap">
        <label className="global-knowledge-search">
          <span>Search</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") locateQuery(); }}
            placeholder="Find a subject, topic, or concept"
          />
          {query ? <button type="button" className="global-search-clear" onClick={() => setQuery("")} aria-label="Clear search">x</button> : null}
        </label>
        <div className="global-status-filter" aria-label="Knowledge status filter">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={filter === item.id ? "active" : ""}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button type="button" className="global-locate-button" onClick={locateQuery} disabled={Boolean(query.trim()) && !locatedIds.size}>
          {query.trim() ? locatedIds.size ? `Locate ${locatedIds.size === 1 ? "match" : `${locatedIds.size} matches`}` : "No match" : "Fit map"}
        </button>
        <span className="global-locator-hint">{filter === "all" ? "Click a branch to expand or collapse it. Your choice stays fixed while you zoom." : `Showing ${filterLabel(filter).toLowerCase()} items across ${visibleSubjectCount} subject branches.`}</span>
      </div>

      {error ? <div className="global-knowledge-error">{error}</div> : null}
      {recentNodeIds.size ? <div className="knowledge-map-update-banner"><span>✦</span><div><strong>Knowledge Map updated</strong><small>{recentNodeIds.size} recent node{recentNodeIds.size === 1 ? "" : "s"} highlighted from your latest learning.</small></div></div> : null}

      <div className="global-knowledge-main mind-knowledge-layout">
        <section ref={graphCardRef} className="global-knowledge-graph-card mind-knowledge-card">
          {!ready ? (
            <div className="global-map-loading"><div className="global-map-loading-brain">KM</div><strong>Building your knowledge map...</strong><span>Collecting subjects, concepts, and future topics</span></div>
          ) : map.subjects.length || map.concepts.length ? (
            <>
              <div className="mind-map-atmosphere" aria-hidden="true">
                <span className="mind-map-glow mind-map-glow--one" />
                <span className="mind-map-glow mind-map-glow--two" />
                <span className="mind-map-glow mind-map-glow--three" />
                <svg className="mind-map-neural-network" viewBox="0 0 1200 760" preserveAspectRatio="none">
                  <g className="mind-map-neural-group mind-map-neural-group--one">
                    <path d="M-30 160 C130 70 210 280 365 185 S620 65 745 195 S1010 335 1230 170" />
                    <path d="M25 560 C170 430 285 640 430 505 S690 360 845 505 S1055 620 1240 500" />
                    <path d="M165 -40 C245 125 150 260 290 355 S485 540 420 800" />
                    <path d="M910 -35 C820 120 955 265 835 365 S690 575 790 805" />
                  </g>
                  <g className="mind-map-neural-group mind-map-neural-group--two">
                    <path d="M70 325 C220 235 305 350 430 305 S690 230 790 300 S1010 410 1165 315" />
                    <path d="M330 40 C395 170 535 175 565 285 S515 500 650 610 S865 650 925 760" />
                  </g>
                  <g className="mind-map-neural-dots">
                    <circle cx="120" cy="118" r="5" /><circle cx="286" cy="214" r="4" /><circle cx="445" cy="130" r="5" />
                    <circle cx="675" cy="151" r="4" /><circle cx="835" cy="280" r="5" /><circle cx="1045" cy="248" r="4" />
                    <circle cx="180" cy="520" r="4" /><circle cx="390" cy="545" r="5" /><circle cx="610" cy="430" r="4" />
                    <circle cx="815" cy="545" r="5" /><circle cx="1040" cy="560" r="4" />
                  </g>
                </svg>
                <span className="mind-map-orbit mind-map-orbit--one" />
                <span className="mind-map-orbit mind-map-orbit--two" />
                <span className="mind-map-orbit mind-map-orbit--three" />
                {Array.from({ length: 12 }, (_, index) => (
                  <i key={index} className={`mind-map-spark mind-map-spark--${index + 1}`} />
                ))}
              </div>
              <ReactFlow
              nodes={graph.nodes}
              edges={graph.edges}
              nodeTypes={nodeTypes}
              onInit={handleFlowInit}
              fitView
              fitViewOptions={{ padding: 0.14, maxZoom: 0.84 }}
              minZoom={0.18}
              maxZoom={1.45}
              nodesConnectable={false}
              nodesDraggable
              elementsSelectable
              onlyRenderVisibleElements
              onNodeClick={handleNodeClick}
              onNodeMouseEnter={(_, node) => handleNodeHoverStart(node)}
              onNodeMouseLeave={(_, node) => handleNodeHoverEnd(node)}
              proOptions={{ hideAttribution: true }}
            >
              <Controls showInteractive={false} />
            </ReactFlow>
            </>
          ) : (
            <div className="global-map-empty"><div className="global-map-empty-brain">KM</div><h2>Your map starts with real learning</h2><p>Start a chat or add subjects in Study Plan. The map will grow from there.</p></div>
          )}
          <div className="global-map-legend mind-map-legend">
            <span data-kind="mastered"><i />Mastered</span>
            <span data-kind="strong"><i />Strong</span>
            <span data-kind="developing"><i />Developing</span>
            <span data-kind="emerging"><i />Emerging</span>
            <span data-kind="planned"><i />Not started</span>
            <small>Click a branch to open or close it. Hover only highlights the branch.</small>
          </div>
        </section>
      </div>
    </div>
  );
}
