"use client";

import { ClipboardEvent, DragEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import KnowledgeMap, { KnowledgeMapModal } from "./KnowledgeMap";
import KnowledgeMapWorkspace from "./KnowledgeMapWorkspace";
import LearningReport from "./LearningReport";
import ProfileModal from "./ProfileModal";
import MathText from "./MathText";
import Quizzes from "./Quizzes";
import StudyPlan from "./StudyPlan";
import { defaultProfile } from "@/lib/initial-state";
import {
  deleteCloudChat,
  firebaseConfigured,
  loadCloudChats,
  loadCloudProfile,
  mergeCloudKnowledgeSession,
  saveCloudChat,
  saveCloudProfile,
  signInWithGoogle,
  signOutFirebase,
  subscribeToAuth,
  type SignedInUser,
} from "@/lib/firebase-client";
import type { AttachmentRef, LearnerProfile, SessionState, TutorTelemetry } from "@/lib/types";
import { emptyGlobalKnowledgeMap, isNoteworthyKnowledgeDelta, knowledgeMapDelta, mergeSessionIntoKnowledgeMap, normalizeGlobalKnowledgeMap, type KnowledgeMapDelta } from "@/lib/global-knowledge";

type SavedChat = {
  id: string;
  title: string;
  session: SessionState;
  signature: string;
  updatedAt: string;
  pinned?: boolean;
};

type PendingAttachment = AttachmentRef & { file?: File };
type WorkspaceSection = "chat" | "quizzes" | "knowledge" | "study-plan" | "progress";
type VoiceTarget = "prompt" | "input";

const SUPPORTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const MAX_VOICE_RECORDING_MS = 90_000;
const GUEST_KNOWLEDGE_MAP_KEY = "socraticmap-guest-knowledge-map-v1";
const RECENT_KNOWLEDGE_UPDATE_KEY = "socraticmap-recent-knowledge-update-v1";

function isSupportedImage(file: File) {
  return SUPPORTED_IMAGE_TYPES.has(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
}

function imageMimeType(file: File) {
  if (file.type === "image/jpg") return "image/jpeg";
  if (SUPPORTED_IMAGE_TYPES.has(file.type)) return file.type;
  if (/\.png$/i.test(file.name)) return "image/png";
  if (/\.webp$/i.test(file.name)) return "image/webp";
  return "image/jpeg";
}

function attachmentMeta(attachment: PendingAttachment): AttachmentRef {
  const { file: _file, ...meta } = attachment;
  return meta;
}

function titleForSession(session: SessionState) {
  return (session.topic || session.problem || "SocraticMap").replace(/\s+/g, " ").trim().slice(0, 46);
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    unknown: "No evidence",
    fragile: "Emerging",
    developing: "Developing",
    strong: "Strong",
    mastered: "Very strong",
  };
  return labels[status] ?? status;
}

function conceptDisplayLabel(session: SessionState | null, id?: string) {
  if (!id) return "Baseline";
  const label = session?.concepts.find((concept) => concept.id === id)?.label;
  if (label) return label;
  return id
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function attachmentIcon(attachment: AttachmentRef) {
  if (attachment.kind === "image") return "▧";
  if (/pdf/i.test(attachment.mimeType) || /\.pdf$/i.test(attachment.name)) return "PDF";
  if (/spreadsheet|excel|csv/i.test(attachment.mimeType) || /\.(xlsx|csv)$/i.test(attachment.name)) return "▦";
  if (/presentation|powerpoint/i.test(attachment.mimeType) || /\.pptx$/i.test(attachment.name)) return "▤";
  return "▥";
}

function MicrophoneIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 14.25a3.75 3.75 0 0 0 3.75-3.75V6.75a3.75 3.75 0 1 0-7.5 0v3.75A3.75 3.75 0 0 0 12 14.25Z" />
      <path d="M5.75 10.5a6.25 6.25 0 0 0 12.5 0M12 16.75v3.5M9.25 20.25h5.5" />
    </svg>
  );
}

function formatVoiceTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function AttachmentPill({ attachment, onRemove }: { attachment: AttachmentRef; onRemove?: () => void }) {
  return (
    <span className={`attachment-chip ${attachment.kind === "image" ? "attachment-chip--image" : ""}`}>
      {attachment.kind === "image" && attachment.previewUrl ? (
        <img src={attachment.previewUrl} alt="" className="attachment-thumb" />
      ) : (
        <span className="attachment-file-icon">{attachmentIcon(attachment)}</span>
      )}
      <span className="attachment-name">{attachment.name}</span>
      {onRemove ? <button type="button" onClick={onRemove} aria-label={`Remove ${attachment.name}`}>×</button> : null}
    </span>
  );
}

function MessageAttachments({ attachments }: { attachments?: AttachmentRef[] }) {
  if (!attachments?.length) return null;
  return (
    <div className="message-attachments">
      {attachments.map((attachment) => attachment.kind === "image" && attachment.previewUrl ? (
        <a key={attachment.id} className="message-image-card" href={attachment.previewUrl} target="_blank" rel="noreferrer" title={attachment.name}>
          <img src={attachment.previewUrl} alt={attachment.name} />
          <span>{attachment.name}</span>
        </a>
      ) : (
        <div key={attachment.id} className="message-file-card">
          <span>{attachmentIcon(attachment)}</span>
          <div><strong>{attachment.name}</strong><small>Attached source</small></div>
        </div>
      ))}
    </div>
  );
}


function StudyPlanCalendarIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={`socratic-calendar-icon ${className}`} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.25" y="4.75" width="17.5" height="15.5" rx="3.2" />
      <path d="M3.7 9.1h16.6" />
      <path d="M7.5 3.5v3.1M16.5 3.5v3.1" />
      <path className="calendar-knowledge-link" d="M7.6 13.1h4.4m0 0h4.4M12 13.1l-2.2 3.3m2.2-3.3 2.2 3.3" />
      <circle className="calendar-knowledge-node" cx="7.4" cy="13.1" r="1.25" />
      <circle className="calendar-knowledge-node calendar-knowledge-node--core" cx="12" cy="13.1" r="1.35" />
      <circle className="calendar-knowledge-node" cx="16.6" cy="13.1" r="1.25" />
      <circle className="calendar-knowledge-node" cx="9.8" cy="16.7" r="1.15" />
      <circle className="calendar-knowledge-node" cx="14.2" cy="16.7" r="1.15" />
    </svg>
  );
}

export default function SocraticMapApp() {
  const [screen, setScreen] = useState<"intro" | "workspace">("intro");
  const [workspaceSection, setWorkspaceSection] = useState<WorkspaceSection>("chat");
  const [profile, setProfile] = useState<LearnerProfile>({ ...defaultProfile, language: "en" });
  const [history, setHistory] = useState<SavedChat[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [session, setSession] = useState<SessionState | null>(null);
  const [signature, setSignature] = useState("");
  const [prompt, setPrompt] = useState("");
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [pendingStudent, setPendingStudent] = useState("");
  const [pendingStudentAttachments, setPendingStudentAttachments] = useState<AttachmentRef[]>([]);
  const [streamingTutor, setStreamingTutor] = useState<{ id: string; content: string; interventionLevel?: number } | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [providerName, setProviderName] = useState("Gemini");
  const [providerModel, setProviderModel] = useState("gemini-3.1-flash-lite");
  const [providerError, setProviderError] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyStage, setBusyStage] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const [showMap, setShowMap] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [freshSessionId, setFreshSessionId] = useState<string | null>(null);
  const [rightPulse, setRightPulse] = useState(false);
  const [expandedWhyId, setExpandedWhyId] = useState<string | null>(null);
  const [openHistoryMenuId, setOpenHistoryMenuId] = useState<string | null>(null);
  const [lastTelemetry, setLastTelemetry] = useState<TutorTelemetry | null>(null);
  const [authUser, setAuthUser] = useState<SignedInUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [guestMode, setGuestMode] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [knowledgeUpdate, setKnowledgeUpdate] = useState<KnowledgeMapDelta | null>(null);
  const [knowledgeHighlightKeys, setKnowledgeHighlightKeys] = useState<string[]>([]);
  const [knowledgeMapFocusKeys, setKnowledgeMapFocusKeys] = useState<string[]>([]);
  const [knowledgeMapUnread, setKnowledgeMapUnread] = useState(false);
  const [recordingTarget, setRecordingTarget] = useState<VoiceTarget | null>(null);
  const [transcribingTarget, setTranscribingTarget] = useState<VoiceTarget | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastRightUpdatedAtRef = useRef<string | null>(null);
  const historyRef = useRef<SavedChat[]>([]);
  const cloudHydratedUidRef = useRef<string | null>(null);
  const cloudLoadedUidRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingTimeoutRef = useRef<number | null>(null);
  const knowledgeToastTimerRef = useRef<number | null>(null);
  const language = "en" as const;

  const handleKnowledgeUpdate = useCallback((delta: KnowledgeMapDelta) => {
    if (!isNoteworthyKnowledgeDelta(delta)) return;
    setKnowledgeUpdate(delta);
    setKnowledgeHighlightKeys(delta.highlightKeys.slice(0, 40));
    setKnowledgeMapUnread(true);
    try { localStorage.setItem(RECENT_KNOWLEDGE_UPDATE_KEY, JSON.stringify(delta)); } catch { /* optional */ }
    if (knowledgeToastTimerRef.current) window.clearTimeout(knowledgeToastTimerRef.current);
    knowledgeToastTimerRef.current = window.setTimeout(() => {
      setKnowledgeUpdate(null);
      knowledgeToastTimerRef.current = null;
    }, 8000);
  }, []);

  useEffect(() => {
    try {
      const savedProfile = localStorage.getItem("socraticmap-guest-profile-v1") || localStorage.getItem("socraticmap-profile-v6.3");
      const savedHistory = localStorage.getItem("socraticmap-guest-history-v1") || localStorage.getItem("socraticmap-history-v6.3");
      const savedAccessMode = localStorage.getItem("socraticmap-access-mode-v1");
      const recentKnowledgeRaw = localStorage.getItem(RECENT_KNOWLEDGE_UPDATE_KEY);
      if (savedProfile) setProfile({ ...defaultProfile, ...JSON.parse(savedProfile), language: "en" });
      if (savedHistory) setHistory(JSON.parse(savedHistory));
      if (savedAccessMode === "guest") setGuestMode(true);
      if (recentKnowledgeRaw) {
        const recentKnowledge = JSON.parse(recentKnowledgeRaw) as KnowledgeMapDelta;
        const age = Date.now() - new Date(recentKnowledge.updatedAt).getTime();
        if (Number.isFinite(age) && age >= 0 && age < 48 * 60 * 60 * 1000) {
          setKnowledgeHighlightKeys((recentKnowledge.highlightKeys || []).slice(0, 40));
          setKnowledgeMapUnread(Boolean((recentKnowledge.highlightKeys || []).length));
        }
      }
    } catch {
      // Guest persistence is optional; malformed browser data should never block the app.
    } finally {
      setHydrated(true);
    }

    const unsubscribe = subscribeToAuth((user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        setGuestMode(false);
        void hydrateCloudAccount(user);
      }
    });

    fetch("/api/health")
      .then((response) => response.json())
      .then((data) => {
        setAiEnabled(Boolean(data.aiEnabled));
        setProviderError(data.error ? String(data.error) : "");
        if (data.provider) setProviderName(String(data.provider));
        if (data.model) setProviderModel(String(data.model));
      })
      .catch(() => { setAiEnabled(false); setProviderError("AI service status is temporarily unavailable."); });

    return unsubscribe;
  }, []);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    if (!hydrated || !authReady) return;
    if (authUser) {
      if (cloudLoadedUidRef.current !== authUser.uid) return;
      const timer = window.setTimeout(() => {
        void saveCloudProfile(authUser.uid, { ...profile, language: "en" }).catch(() => {
          setAccountError("Your profile could not be synced right now. Your chat can continue normally.");
        });
      }, 250);
      return () => window.clearTimeout(timer);
    }
    if (guestMode) {
      localStorage.setItem("socraticmap-guest-profile-v1", JSON.stringify({ ...profile, language: "en" }));
    }
  }, [profile, hydrated, authReady, authUser?.uid, guestMode]);

  useEffect(() => {
    if (!hydrated || !authReady || authUser || !guestMode) return;
    localStorage.setItem("socraticmap-guest-history-v1", JSON.stringify(history.slice(0, 40)));
  }, [history, hydrated, authReady, authUser?.uid, guestMode]);

  useEffect(() => {
    if (!session || !signature) return;
    const existing = historyRef.current.find((saved) => saved.id === session.id);
    const item: SavedChat = {
      id: session.id,
      title: existing?.title ?? titleForSession(session),
      session,
      signature,
      updatedAt: session.updatedAt,
      pinned: existing?.pinned ?? false,
    };
    setHistory((current) => [item, ...current.filter((saved) => saved.id !== session.id)]
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 40));
    if (authUser) {
      setCloudSyncing(true);
      void Promise.all([
        saveCloudChat(authUser.uid, item),
        mergeCloudKnowledgeSession(authUser.uid, session),
      ])
        .then(([, delta]) => handleKnowledgeUpdate(delta))
        .catch(() => setAccountError("This session is on screen, but it could not fully sync to your account."))
        .finally(() => setCloudSyncing(false));
    } else if (guestMode) {
      try {
        const raw = localStorage.getItem(GUEST_KNOWLEDGE_MAP_KEY);
        const current = raw ? normalizeGlobalKnowledgeMap(JSON.parse(raw)) : emptyGlobalKnowledgeMap();
        const next = mergeSessionIntoKnowledgeMap(current, session);
        localStorage.setItem(GUEST_KNOWLEDGE_MAP_KEY, JSON.stringify(next));
        handleKnowledgeUpdate(knowledgeMapDelta(current, next, "session"));
      } catch { /* guest knowledge persistence is best effort */ }
    }
  }, [session, signature, authUser?.uid, guestMode, handleKnowledgeUpdate]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.messages.length, pendingStudent, busyStage, streamingTutor?.content]);

  useEffect(() => {
    if (!openHistoryMenuId) return;
    const closeMenu = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".history-actions")) setOpenHistoryMenuId(null);
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [openHistoryMenuId]);

  useEffect(() => {
    if (!session?.updatedAt) return;
    const previousUpdatedAt = lastRightUpdatedAtRef.current;
    lastRightUpdatedAtRef.current = session.updatedAt;
    if (!previousUpdatedAt || freshSessionId === session.id) return;
    setRightPulse(false);
    const frame = window.requestAnimationFrame(() => setRightPulse(true));
    const timer = window.setTimeout(() => setRightPulse(false), 520);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [session?.updatedAt]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      if (recordingTimeoutRef.current) window.clearTimeout(recordingTimeoutRef.current);
      if (knowledgeToastTimerRef.current) window.clearTimeout(knowledgeToastTimerRef.current);
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const learnedSummary = useMemo(() => {
    const unique = new Set<string>();
    let evidence = 0;
    history.forEach((saved) => saved.session.concepts.forEach((concept) => {
      unique.add(`${saved.session.subject}:${concept.id}`);
      evidence += concept.evidenceCount;
    }));
    return { sessions: history.length, concepts: unique.size, evidence };
  }, [history]);

  async function hydrateCloudAccount(user: SignedInUser) {
    if (cloudHydratedUidRef.current === user.uid) return;
    cloudHydratedUidRef.current = user.uid;
    setCloudSyncing(true);
    setAccountError("");
    try {
      let guestChats: SavedChat[] = [];
      let guestProfile: LearnerProfile = { ...defaultProfile, language: "en" };
      try {
        const rawChats = localStorage.getItem("socraticmap-guest-history-v1") || localStorage.getItem("socraticmap-history-v6.3");
        const rawProfile = localStorage.getItem("socraticmap-guest-profile-v1") || localStorage.getItem("socraticmap-profile-v6.3");
        if (rawChats) guestChats = JSON.parse(rawChats);
        if (rawProfile) guestProfile = { ...guestProfile, ...JSON.parse(rawProfile), language: "en" };
      } catch { /* ignore malformed guest cache */ }

      const [remoteChats, remoteProfile] = await Promise.all([
        loadCloudChats(user.uid),
        loadCloudProfile(user.uid),
      ]);
      const mergedById = new Map<string, SavedChat>();
      [...guestChats, ...remoteChats].forEach((chat) => {
        const existing = mergedById.get(chat.id);
        if (!existing || chat.updatedAt > existing.updatedAt) mergedById.set(chat.id, chat);
      });
      const mergedChats = [...mergedById.values()]
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 40);
      const nextProfile = {
        ...defaultProfile,
        ...(remoteProfile || guestProfile),
        displayName: remoteProfile?.displayName || guestProfile.displayName || user.displayName || "",
        language: "en" as const,
      };
      setHistory(mergedChats);
      historyRef.current = mergedChats;
      setProfile(nextProfile);

      if (guestChats.length) {
        const remoteById = new Map(remoteChats.map((chat) => [chat.id, chat]));
        const guestChatsToUpload = guestChats.filter((chat) => {
          const remote = remoteById.get(chat.id);
          return !remote || chat.updatedAt > remote.updatedAt;
        });
        await Promise.all(guestChatsToUpload.map((chat) => saveCloudChat(user.uid, chat)));
      }
      if (!remoteProfile) await saveCloudProfile(user.uid, nextProfile);
      cloudLoadedUidRef.current = user.uid;
      localStorage.removeItem("socraticmap-guest-history-v1");
      localStorage.removeItem("socraticmap-history-v6.3");
      localStorage.removeItem("socraticmap-profile-v6.3");
      localStorage.removeItem("socraticmap-access-mode-v1");
    } catch {
      cloudHydratedUidRef.current = null;
      cloudLoadedUidRef.current = null;
      setAccountError("We could not load your cloud data. Check Firebase configuration and Firestore rules.");
    } finally {
      setCloudSyncing(false);
    }
  }

  async function handleGoogleSignIn() {
    if (!firebaseConfigured) {
      setAccountError("Google sign-in is not configured yet. Add the Firebase values from .env.example.");
      return;
    }
    setAccountBusy(true);
    setAccountError("");
    try {
      const user = await signInWithGoogle();
      if (user) {
        setAuthUser(user);
        setGuestMode(false);
        void hydrateCloudAccount(user);
        setScreen("workspace");
        setWorkspaceSection("chat");
      }
    } catch (signInError) {
      setAccountError(signInError instanceof Error ? signInError.message : "Google sign-in failed.");
    } finally {
      setAccountBusy(false);
    }
  }

  function continueAsGuest() {
    setGuestMode(true);
    localStorage.setItem("socraticmap-access-mode-v1", "guest");
    startNewChat();
  }

  async function handleSignOut() {
    setAccountBusy(true);
    setAccountError("");
    try {
      await signOutFirebase();
      cloudHydratedUidRef.current = null;
      cloudLoadedUidRef.current = null;
      setAuthUser(null);
      setGuestMode(false);
      localStorage.removeItem("socraticmap-access-mode-v1");
      let guestChats: SavedChat[] = [];
      let guestProfile: LearnerProfile = { ...defaultProfile, language: "en" };
      try {
        const rawChats = localStorage.getItem("socraticmap-guest-history-v1");
        const rawProfile = localStorage.getItem("socraticmap-guest-profile-v1");
        if (rawChats) guestChats = JSON.parse(rawChats);
        if (rawProfile) guestProfile = { ...guestProfile, ...JSON.parse(rawProfile), language: "en" };
      } catch { /* optional guest cache */ }
      setHistory(guestChats);
      historyRef.current = guestChats;
      setProfile(guestProfile);
      setSession(null);
      setSignature("");
      setScreen("intro");
      setWorkspaceSection("chat");
    } catch {
      setAccountError("Could not sign out. Please try again.");
    } finally {
      setAccountBusy(false);
    }
  }

  function openWorkspaceSection(section: WorkspaceSection) {
    setScreen("workspace");
    setWorkspaceSection(section);
    if (section === "knowledge") {
      const showFreshUpdate = knowledgeMapUnread && knowledgeHighlightKeys.length > 0;
      setKnowledgeMapFocusKeys(showFreshUpdate ? knowledgeHighlightKeys : []);
      setKnowledgeMapUnread(false);
      if (showFreshUpdate) {
        try { localStorage.removeItem(RECENT_KNOWLEDGE_UPDATE_KEY); } catch { /* optional */ }
      }
    } else {
      setKnowledgeMapFocusKeys([]);
    }
    setOpenHistoryMenuId(null);
    setRenamingChatId(null);
  }

  function startNewChat() {
    setScreen("workspace");
    setWorkspaceSection("chat");
    setSession(null);
    setSignature("");
    setPrompt("");
    setInput("");
    setAttachments([]);
    setPendingStudent("");
    setPendingStudentAttachments([]);
    setStreamingTutor(null);
    setError("");
    setLastTelemetry(null);
    setOpenHistoryMenuId(null);
    setRenamingChatId(null);
    setFreshSessionId(null);
    setShowReport(false);
    setShowMap(false);
  }

  function resumeChat(saved: SavedChat) {
    setScreen("workspace");
    setWorkspaceSection("chat");
    setSession(saved.session);
    setSignature(saved.signature);
    setAttachments([]);
    setPendingStudent("");
    setPendingStudentAttachments([]);
    setStreamingTutor(null);
    setError("");
    setLastTelemetry(null);
    setOpenHistoryMenuId(null);
    setRenamingChatId(null);
    setFreshSessionId(saved.id);
    window.setTimeout(() => setFreshSessionId((current) => current === saved.id ? null : current), 1000);
  }

  function togglePinChat(id: string) {
    const existing = historyRef.current.find((saved) => saved.id === id);
    const updated = existing ? { ...existing, pinned: !existing.pinned } : null;
    setHistory((current) => current
      .map((saved) => saved.id === id ? { ...saved, pinned: !saved.pinned } : saved)
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt.localeCompare(a.updatedAt)));
    if (authUser && updated) void saveCloudChat(authUser.uid, updated).catch(() => setAccountError("Pin change could not be synced."));
    setOpenHistoryMenuId(null);
  }

  function deleteChat(id: string) {
    setHistory((current) => current.filter((saved) => saved.id !== id));
    // Deleting a transcript intentionally does not erase distilled concept-level
    // knowledge from the long-term Knowledge Map.
    if (authUser) {
      void deleteCloudChat(authUser.uid, id)
        .catch(() => setAccountError("Chat deletion could not be synced."));
    }
    setOpenHistoryMenuId(null);
    if (session?.id === id) startNewChat();
  }

  function beginRenameChat(saved: SavedChat) {
    setRenamingChatId(saved.id);
    setRenameDraft(saved.title);
    setOpenHistoryMenuId(null);
  }

  function commitRenameChat(id: string) {
    const nextTitle = renameDraft.replace(/\s+/g, " ").trim().slice(0, 64);
    if (nextTitle) {
      const existing = historyRef.current.find((saved) => saved.id === id);
      const updated = existing ? { ...existing, title: nextTitle } : null;
      setHistory((current) => current.map((saved) => saved.id === id ? { ...saved, title: nextTitle } : saved));
      if (authUser && updated) void saveCloudChat(authUser.uid, updated).catch(() => setAccountError("Rename could not be synced."));
    }
    setRenamingChatId(null);
    setRenameDraft("");
  }

  function cancelRenameChat() {
    setRenamingChatId(null);
    setRenameDraft("");
  }

  function clearVoiceTimers() {
    if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
    if (recordingTimeoutRef.current) window.clearTimeout(recordingTimeoutRef.current);
    recordingTimerRef.current = null;
    recordingTimeoutRef.current = null;
  }

  function stopVoiceTracks() {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  }

  function stopVoiceRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  async function transcribeVoiceRecording(blob: Blob, target: VoiceTarget) {
    if (!blob.size) {
      setError("I couldn't hear anything in that recording. Please try again.");
      return;
    }

    setTranscribingTarget(target);
    setError("");
    try {
      const form = new FormData();
      const extension = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      form.append("audio", blob, `voice-message.${extension}`);
      form.append("language", profile.language || language);
      const response = await fetch("/api/transcribe", { method: "POST", body: form });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not transcribe the recording.");
      const transcript = String(payload.transcript || "").trim();
      if (!transcript) throw new Error("The recording did not contain any recognizable speech.");

      const appendTranscript = (current: string) => {
        if (!current.trim()) return transcript;
        return `${current.trimEnd()} ${transcript}`;
      };
      if (target === "prompt") setPrompt(appendTranscript);
      else setInput(appendTranscript);
    } catch (voiceError) {
      setError(voiceError instanceof Error ? voiceError.message : "Could not transcribe the recording.");
    } finally {
      setTranscribingTarget(null);
    }
  }

  async function toggleVoiceRecording(target: VoiceTarget) {
    if (busy || uploadBusy || transcribingTarget) return;

    if (recordingTarget) {
      stopVoiceRecording();
      return;
    }

    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice input is not supported by this browser. Try a recent version of Chrome, Edge, Firefox, or Safari.");
      return;
    }

    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      mediaStreamRef.current = stream;
      voiceChunksRef.current = [];

      const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
      const mimeType = preferredTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size) voiceChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        clearVoiceTimers();
        stopVoiceTracks();
        setRecordingTarget(null);
        setRecordingSeconds(0);
        setError("The microphone recording stopped unexpectedly. Please try again.");
      };
      recorder.onstop = () => {
        clearVoiceTimers();
        stopVoiceTracks();
        const finalType = recorder.mimeType || mimeType || "audio/webm";
        const recording = new Blob(voiceChunksRef.current, { type: finalType });
        voiceChunksRef.current = [];
        mediaRecorderRef.current = null;
        setRecordingTarget(null);
        setRecordingSeconds(0);
        void transcribeVoiceRecording(recording, target);
      };

      recorder.start(300);
      setRecordingTarget(target);
      setRecordingSeconds(0);
      const startedAt = Date.now();
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
      }, 500);
      recordingTimeoutRef.current = window.setTimeout(() => stopVoiceRecording(), MAX_VOICE_RECORDING_MS);
    } catch (voiceError) {
      clearVoiceTimers();
      stopVoiceTracks();
      setRecordingTarget(null);
      const name = (voiceError as DOMException)?.name;
      if (name === "NotAllowedError" || name === "SecurityError") {
        setError("Microphone access was blocked. Allow microphone permission for this site and try again.");
      } else if (name === "NotFoundError") {
        setError("No microphone was found on this device.");
      } else {
        setError("Could not start the microphone. Please check your browser permissions and try again.");
      }
    }
  }

  async function startLive(event?: FormEvent) {
    event?.preventDefault();
    if (busy || uploadBusy || recordingTarget || transcribingTarget) return;
    if (!prompt.trim() && !attachments.length) return;
    if (!aiEnabled) {
      setError("AI tutoring is not available for this deployment yet. Please try again later.");
      return;
    }

    setBusy(true);
    setBusyStage(attachments.length ? "Building a learning map from your prompt and image…" : "Understanding your learning goal…");
    setError("");
    try {
      const form = new FormData();
      form.append("text", prompt.trim());
      form.append("profile", JSON.stringify({ ...profile, language }));
      form.append("attachments", JSON.stringify(attachments.map(attachmentMeta)));
      attachments.forEach((attachment) => {
        if (attachment.file) form.append("images", attachment.file, attachment.name);
      });
      const response = await fetch("/api/session/start", {
        method: "POST",
        body: form,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not start session");
      setFreshSessionId(payload.session.id);
      setSession(payload.session);
      setSignature(payload.signature);
      window.setTimeout(() => setFreshSessionId((current) => current === payload.session.id ? null : current), 1100);
      setPrompt("");
      setAttachments([]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not start session");
    } finally {
      setBusy(false);
      setBusyStage("");
    }
  }

  async function submitReasoning(event?: FormEvent) {
    event?.preventDefault();
    if (!session || !signature || busy || session.completed || recordingTarget || transcribingTarget) return;
    if (!input.trim() && !attachments.length) return;

    const latest = input.trim();
    const outgoingAttachments = attachments;
    const outgoingAttachmentMeta = outgoingAttachments.map(attachmentMeta);
    const pendingText = latest || "I attached new study material. Help me reason through what it shows.";
    setPendingStudent(pendingText);
    setPendingStudentAttachments(outgoingAttachmentMeta);
    setStreamingTutor(null);
    setInput("");
    setAttachments([]);
    setBusy(true);
    setError("");
    setBusyStage("Connecting to the live tutor…");

    try {
      const form = new FormData();
      form.append("session", JSON.stringify(session));
      form.append("signature", signature);
      form.append("latestUserMessage", latest);
      form.append("attachments", JSON.stringify(outgoingAttachmentMeta));
      outgoingAttachments.forEach((attachment) => {
        if (attachment.file) form.append("images", attachment.file, attachment.name);
      });

      const response = await fetch("/api/tutor/turn", {
        method: "POST",
        body: form,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Tutor request failed");
      }
      if (!response.body) throw new Error("Tutor stream did not start.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalPayload: any = null;
      let fatalError: Error | null = null;

      const handleEvent = (eventPayload: any) => {
        switch (eventPayload.type) {
          case "assistant_start":
            setStreamingTutor({ id: String(eventPayload.id || "streaming-tutor"), content: "" });
            setBusyStage("");
            break;
          case "assistant_delta":
            setStreamingTutor((current) => ({
              id: current?.id || String(eventPayload.id || "streaming-tutor"),
              content: `${current?.content || ""}${String(eventPayload.delta || "")}`,
            }));
            setBusyStage("");
            break;
          case "map_update_start":
            setBusyStage("Updating the concept map…");
            break;
          case "state_update":
          case "done":
            if (eventPayload.session && eventPayload.signature) {
              finalPayload = eventPayload;
              setSession(eventPayload.session);
              setSignature(eventPayload.signature);
              setLastTelemetry(eventPayload.result?.telemetry ?? null);
            }
            break;
          case "telemetry":
            if (eventPayload.telemetry) setLastTelemetry(eventPayload.telemetry);
            break;
          case "recoverable_error":
            console.warn(eventPayload.error || "Structured analysis failed after tutor stream.");
            break;
          case "fatal_error":
            fatalError = new Error(eventPayload.error || "Tutor request failed");
            break;
          default:
            break;
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            if (!line.trim()) continue;
            handleEvent(JSON.parse(line));
            if (fatalError) break;
          }
        }
        if (done || fatalError) break;
      }
      if (buffer.trim() && !fatalError) handleEvent(JSON.parse(buffer));
      if (fatalError) throw fatalError;
      if (!finalPayload) throw new Error("Tutor stream ended before the session was signed.");

      setPendingStudent("");
      setPendingStudentAttachments([]);
      setStreamingTutor(null);
      if (finalPayload.session?.completed) window.setTimeout(() => setShowReport(true), 500);
    } catch (requestError) {
      setPendingStudent("");
      setPendingStudentAttachments([]);
      setStreamingTutor(null);
      setInput(latest);
      setAttachments(outgoingAttachments);
      setError(requestError instanceof Error ? requestError.message : "Tutor request failed");
    } finally {
      setBusy(false);
      setBusyStage("");
    }
  }

  async function startDeepening() {
    if (!session || !signature || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/session/deepen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session, signature }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not start optional deepening");
      setSession(payload.session);
      setSignature(payload.signature);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not start optional deepening");
    } finally {
      setBusy(false);
    }
  }


  async function attachFile(file: File) {
    if (attachments.length >= 8) {
      setError("You can attach up to 8 images to one message.");
      return;
    }
    if (!isSupportedImage(file)) {
      setError("Only JPG, PNG, or WebP images are supported right now.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError("Images are limited to 10 MB.");
      return;
    }
    setError("");
    const attachment: PendingAttachment = {
      id: crypto.randomUUID(),
      name: file.name,
      mimeType: imageMimeType(file),
      size: file.size,
      kind: "image",
      extractionMethod: "local image validation",
      previewUrl: URL.createObjectURL(file),
      file,
    };
    setAttachments((current) => [...current, attachment].slice(0, 8));
  }

  async function attachFiles(files: FileList | File[]) {
    const list = Array.from(files).slice(0, Math.max(0, 8 - attachments.length));
    for (const file of list) await attachFile(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (chatFileInputRef.current) chatFileInputRef.current.value = "";
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const imageItems = Array.from(event.clipboardData.items).filter((item) => item.kind === "file" && /^image\/(png|jpeg|webp)$/i.test(item.type));
    if (!imageItems.length) return; // normal pasted text remains untouched
    event.preventDefault();
    const files = imageItems
      .map((item, index) => {
        const blob = item.getAsFile();
        if (!blob) return null;
        const extension = /png/i.test(blob.type) ? "png" : /webp/i.test(blob.type) ? "webp" : "jpg";
        return new File([blob], `pasted-screenshot-${Date.now()}-${index + 1}.${extension}`, { type: blob.type });
      })
      .filter(Boolean) as File[];
    void attachFiles(files);
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    if (event.dataTransfer.types.includes("Files")) setDragActive(true);
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer.files.length) void attachFiles(event.dataTransfer.files);
  }

  if (screen === "intro") {
    return (
      <main className="intro-shell">
        <nav className="top-nav">
          <div className="brand-lockup">
            <div className="brand-mark">S</div>
            <div><strong>SocraticMap</strong><span>Think first. Learn visibly.</span></div>
          </div>
          <div className="intro-nav-actions">
            {authUser ? <span className="account-state-pill"><i />{authUser.displayName || authUser.email || "Signed in"}</span> : guestMode ? <span className="account-state-pill account-state-pill--guest">Guest · this device</span> : null}
            <button className="text-button" onClick={() => setShowProfile(true)}>Profile</button>
            {authUser ? <button className="text-button text-button--muted" onClick={() => void handleSignOut()} disabled={accountBusy}>Sign out</button> : null}
            <span className="nav-badge">Prometheus August AI Challenge</span>
          </div>
        </nav>

        <section className="intro-hero">
          <div className="intro-copy">
            <span className="eyebrow">Socratic tutor + live knowledge map</span>
            <h1>AI should not do the thinking for you. It should help you think better.</h1>
            <p>SocraticMap reads your reasoning, screenshots, and photos, detects where your understanding breaks down, and adapts one question at a time. Your knowledge map updates only when there is evidence of learning.</p>
            <div className="intro-auth-card">
              {authUser ? (
                <>
                  <span className="auth-kicker">Welcome back</span>
                  <button className="primary-button intro-primary auth-google-button" onClick={startNewChat}>
                    {authUser.photoURL ? <img src={authUser.photoURL} alt="" /> : <span className="google-mark">G</span>}
                    Continue as {authUser.displayName || "your account"}<span>→</span>
                  </button>
                  <small>Your chats and learner profile are synced privately to your account.</small>
                </>
              ) : (
                <>
                  <button className="primary-button intro-primary auth-google-button" onClick={() => void handleGoogleSignIn()} disabled={accountBusy || !authReady || !firebaseConfigured}>
                    <span className="google-mark">G</span>{accountBusy ? "Connecting…" : "Continue with Google"}
                  </button>
                  <div className="auth-divider"><span />or<span /></div>
                  <button className="secondary-button intro-secondary auth-guest-button" onClick={continueAsGuest}>Continue without an account <span>→</span></button>
                  <small>{firebaseConfigured ? "Sign in to sync across devices, or stay local as a guest." : "Guest mode works now. Add Firebase configuration to enable Google sign-in."}</small>
                </>
              )}
            </div>
            {accountError ? <div className="account-inline-error">{accountError}</div> : null}
            <div className="intro-trust-row">
              <span>01 · No answer delivery</span>
              <span>02 · Multimodal understanding</span>
              <span>03 · Evidence-based progress</span>
            </div>
          </div>

          <div className="intro-product-preview" aria-hidden="true">
            <div className="preview-top"><span className="preview-dot"/><span>SocraticMap</span><small>{providerModel}</small></div>
            <div className="preview-grid">
              <div className="preview-chat">
                <div className="preview-message tutor">What relationship do you notice between the coefficients before choosing a method?</div>
                <div className="preview-message student">I think I need two numbers whose product is 6…</div>
                <div className="preview-message tutor">What would those same numbers need to add to so the middle term matches?</div>
                <div className="preview-composer">Paste text, a screenshot, or your reasoning… <span>↑</span></div>
              </div>
              <div className="preview-map">
                <span className="eyebrow">Live map</span>
                <div className="mini-node solid">Structure <b>Strong</b></div>
                <i />
                <div className="mini-node developing">Factorization <b>Developing</b></div>
                <i />
                <div className="mini-node unknown">Zero product <b>No evidence</b></div>
                <small>Session-based estimates</small>
              </div>
            </div>
          </div>
        </section>

        {error ? <div className="intro-error">{error}</div> : null}
        {showProfile ? <ProfileModal profile={profile} learnedSummary={learnedSummary} onSave={(next) => setProfile({ ...next, language })} onClose={() => setShowProfile(false)} /> : null}
      </main>
    );
  }

  const activeMisconception = session ? [...session.misconceptions].reverse().find((item) => !item.resolved) : undefined;
  const lastTutor = session ? [...session.messages].reverse().find((message) => message.role === "tutor") : undefined;
  const activeStrategy = session?.plan.strategies.find((strategy) => strategy.id === session.plan.activeStrategyId) ?? session?.plan.strategies[0];
  const activeRouteStep = activeStrategy?.steps.find((step) => step.id === session?.plan.activeStepId);
  const routeCompleted = activeStrategy?.steps.filter((step) => step.status === "completed").length ?? 0;
  const routeTotal = activeStrategy?.steps.length ?? 0;
  const routePercent = routeTotal ? Math.round((routeCompleted / routeTotal) * 100) : 0;
  const totalSessionEvidence = session?.concepts.reduce((sum, concept) => sum + concept.evidenceCount, 0) ?? 0;
  const recentEvidence = session?.concepts.filter((concept) => concept.lastEvidence).sort((a, b) => b.evidenceCount - a.evidenceCount).slice(0, 3) ?? [];
  const verifiedFacts = session?.plan.verifiedFacts.slice(-5) ?? [];
  const pinnedChats = history.filter((saved) => saved.pinned);
  const recentChats = history.filter((saved) => !saved.pinned);
  const phaseCopy = session?.phase === "orientation"
    ? { label: "Understanding your approach", detail: "First, SocraticMap learns how you would tackle the task before guiding the route." }
    : session?.phase === "task_complete"
      ? { label: "Original task complete", detail: "The requested result has been reached. The solving flow is finished." }
      : session?.phase === "deepening"
        ? { label: "Optional deeper understanding", detail: "The original task is already complete. This phase is only for deeper understanding." }
        : { label: "Working through the task", detail: "Your reasoning route and knowledge evidence update as you progress." };
  const featureCopy: Record<Exclude<WorkspaceSection, "chat">, { icon: string; title: string; detail: string }> = {
    quizzes: { icon: "✓", title: "Quizzes", detail: "Adaptive practice generated from what you have actually learned." },
    knowledge: { icon: "⌘", title: "Knowledge map", detail: "A cross-session view of concepts, evidence, and connections." },
    "study-plan": { icon: "", title: "Study plan", detail: "A focused route through the topics that need your attention next." },
    progress: { icon: "◌", title: "Progress", detail: "Session history, learning signals, streaks, and long-term growth." },
  };

  const renderHistoryRow = (saved: SavedChat, pinned: boolean) => (
    <div key={saved.id} className={`history-row ${session?.id === saved.id ? "active" : ""} ${renamingChatId === saved.id ? "renaming" : ""}`}>
      {renamingChatId === saved.id ? (
        <div className="history-rename-wrap">
          <span className={`history-icon ${pinned ? "history-icon--pinned" : ""}`}>{pinned ? "◆" : "◇"}</span>
          <input
            autoFocus
            className="history-rename-input"
            value={renameDraft}
            maxLength={64}
            aria-label={`Rename ${saved.title}`}
            onChange={(event) => setRenameDraft(event.target.value)}
            onBlur={() => commitRenameChat(saved.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); commitRenameChat(saved.id); }
              if (event.key === "Escape") { event.preventDefault(); cancelRenameChat(); }
            }}
          />
        </div>
      ) : (
        <button className="history-item" onClick={() => resumeChat(saved)} title={saved.title}>
          <span className={`history-icon ${pinned ? "history-icon--pinned" : ""}`}>{pinned ? "◆" : "◇"}</span><span>{saved.title}</span>
        </button>
      )}
      <div className="history-actions">
        <button
          type="button"
          className="history-more"
          aria-label={`Actions for ${saved.title}`}
          aria-expanded={openHistoryMenuId === saved.id}
          onClick={(event) => { event.stopPropagation(); setOpenHistoryMenuId((current) => current === saved.id ? null : saved.id); }}
        >•••</button>
        {openHistoryMenuId === saved.id ? (
          <div className="history-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => beginRenameChat(saved)}><span>✎</span>Rename</button>
            <button type="button" role="menuitem" onClick={() => togglePinChat(saved.id)}><span>{pinned ? "◇" : "◆"}</span>{pinned ? "Unpin" : "Pin"}</button>
            <button type="button" role="menuitem" className="danger" onClick={() => deleteChat(saved.id)}><span>×</span>Delete</button>
          </div>
        ) : null}
      </div>
    </div>
  );
  return (
    <main className={`app-shell ${rightCollapsed ? "right-collapsed" : ""} ${leftCollapsed ? "left-collapsed" : ""} ${workspaceSection !== "chat" ? "feature-page" : ""} ${freshSessionId === session?.id ? "fresh-session" : ""}`}>
      <aside className="left-sidebar">
        <button className="collapse-chat-button" onClick={() => setLeftCollapsed((value) => !value)} aria-label="Show or hide chat history"><span className={`collapse-chevron collapse-chevron--left ${leftCollapsed ? "is-collapsed" : ""}`}>‹</span></button>
        <div className="left-sidebar-inner">
        <div className="sidebar-brand" onClick={() => setScreen("intro")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setScreen("intro"); } }} role="button" tabIndex={0}>
          <div className="brand-mark">S</div><strong>SocraticMap</strong>
        </div>
        <button className={`new-chat-button ${workspaceSection === "chat" && !session ? "active" : ""}`} onClick={startNewChat}><span>＋</span>New chat</button>

        <nav className="sidebar-nav" aria-label="Learning areas">
          <button className={workspaceSection === "quizzes" ? "active" : ""} onClick={() => openWorkspaceSection("quizzes")}><span>✓</span><b>Quizzes</b></button>
          <button className={workspaceSection === "knowledge" ? "active" : ""} onClick={() => openWorkspaceSection("knowledge")}><span>⌘</span><b>Knowledge map</b>{knowledgeMapUnread ? <i className="knowledge-nav-badge">NEW</i> : null}</button>
          <button className={workspaceSection === "study-plan" ? "active" : ""} onClick={() => openWorkspaceSection("study-plan")}><span className="sidebar-custom-icon"><StudyPlanCalendarIcon /></span><b>Study plan</b></button>
        </nav>

        {pinnedChats.length ? (
          <div className="sidebar-section sidebar-section--pinned">
            <span className="sidebar-label">Pinned</span>
            <div className="chat-history">
              {pinnedChats.map((saved) => renderHistoryRow(saved, true))}
            </div>
          </div>
        ) : null}

        <div className="sidebar-section">
          <span className="sidebar-label">Recent</span>
          <div className="chat-history">
            {recentChats.length ? recentChats.map((saved) => renderHistoryRow(saved, false)) : <p className="sidebar-empty">{history.length ? "Pinned sessions stay above." : "Your learning sessions will appear here."}</p>}
          </div>
        </div>

        <div className="sidebar-spacer" />
        <div className="sidebar-provider" title={providerError || undefined}><span className={aiEnabled ? "provider-dot live" : "provider-dot"}/><div><strong>{providerName} · {providerModel}</strong><small>{aiEnabled ? "AI ready" : (providerError || "AI service unavailable")}</small></div></div>
        <div className="sidebar-account-row">
          <button className="profile-button" onClick={() => setShowProfile(true)}>
            {authUser?.photoURL ? <img className="profile-avatar profile-avatar--photo" src={authUser.photoURL} alt="" /> : <span className="profile-avatar">{(profile.displayName || authUser?.displayName || "L").slice(0, 1).toUpperCase()}</span>}
            <span><strong>{profile.displayName || authUser?.displayName || "Learner profile"}</strong><small>{authUser ? (cloudSyncing ? "Syncing…" : "Saved to your account") : "Guest · saved on this device"}</small></span>
            <span>⋯</span>
          </button>
          {authUser ? <button className="sidebar-signout" onClick={() => void handleSignOut()} title="Sign out" aria-label="Sign out">↪</button> : null}
        </div>
        </div>
      </aside>

      <section className={`center-column ${workspaceSection !== "chat" ? "feature-active" : ""}`}>
        {workspaceSection === "quizzes" ? (
          <Quizzes authUser={authUser} profile={profile} sessions={history} onKnowledgeUpdate={handleKnowledgeUpdate} />
        ) : workspaceSection === "study-plan" ? (
          <StudyPlan authUser={authUser} profile={profile} />
        ) : workspaceSection === "knowledge" ? (
          <KnowledgeMapWorkspace authUser={authUser} history={history} userName={profile.displayName || authUser?.displayName || ""} recentKnowledgeKeys={knowledgeMapFocusKeys} />
        ) : workspaceSection !== "chat" ? (
          <div className="feature-placeholder">
            <div className="feature-placeholder-inner">
              <span className={`feature-placeholder-icon ${workspaceSection === "study-plan" ? "feature-placeholder-icon--calendar" : ""}`}>{workspaceSection === "study-plan" ? <StudyPlanCalendarIcon /> : featureCopy[workspaceSection].icon}</span>
              <span className="eyebrow">Learning area</span>
              <h1>{featureCopy[workspaceSection].title}</h1>
              <p>{featureCopy[workspaceSection].detail}</p>
              <div className="feature-empty-card"><span>Designed into the navigation</span><strong>Feature space reserved</strong><small>The data layer is ready for this to become a per-account experience later.</small></div>
            </div>
          </div>
        ) : null}
        <header className="chat-header">
          {session ? (
            <>
              <div className="context-chips" aria-label="AI-detected context">
                <span className="context-chip context-chip--readonly">{session.subject}</span>
                <span className="context-chip context-chip--readonly">{session.level}</span>
                <span className="context-chip context-chip--topic context-chip--readonly">{session.topic}</span>
              </div>
              <div className="mode-badge live">
                <span className="mode-dot" />
                {providerName} · {providerModel}
              </div>
            </>
          ) : (
            <div className="chat-header-empty"><span>New learning session</span></div>
          )}
        </header>

        {!session ? (
          <div className="empty-chat">
            <div className="empty-chat-inner">
              <div className="empty-logo">S</div>
              <h1>What are you trying to understand?</h1>
              <p>Type or paste a problem, add a JPG/PNG/WebP image, or paste a screenshot straight from your clipboard. SocraticMap will infer the context and start from your reasoning rather than the solution.</p>

              <form
                className={`home-composer ${dragActive ? "composer-drag-active" : ""}`}
                onSubmit={startLive}
                onDragOver={handleDragOver}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
              >
                {dragActive ? <div className="drop-overlay">Drop images to study them</div> : null}
                <textarea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  onPaste={handlePaste}
                  placeholder="Paste an exercise, notes, or a question. You can also paste a screenshot here."
                  rows={4}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void startLive();
                    }
                  }}
                />
                {attachments.length ? (
                  <div className="attachment-row">
                    {attachments.map((attachment) => (
                      <AttachmentPill key={attachment.id} attachment={attachment} onRemove={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))} />
                    ))}
                  </div>
                ) : null}
                <div className="home-composer-footer">
                  <div className="composer-tools">
                    <button type="button" className="tool-button" disabled={uploadBusy} onClick={() => fileInputRef.current?.click()}>＋ Add image</button>
                    <span className="paste-hint">JPG · PNG · WebP · paste screenshot · voice</span>
                    <input
                      ref={fileInputRef}
                      className="hidden-input"
                      type="file"
                      multiple
                      accept={IMAGE_ACCEPT}
                      onChange={(event) => { if (event.target.files?.length) void attachFiles(event.target.files); }}
                    />
                  </div>
                  <div className="composer-actions">
                    {recordingTarget === "prompt" ? <span className="voice-recording-time"><i />{formatVoiceTime(recordingSeconds)}</span> : null}
                    <button
                      type="button"
                      className={`mic-button ${recordingTarget === "prompt" ? "is-recording" : ""} ${transcribingTarget === "prompt" ? "is-transcribing" : ""}`}
                      disabled={busy || uploadBusy || Boolean(transcribingTarget)}
                      onClick={() => void toggleVoiceRecording("prompt")}
                      aria-label={recordingTarget === "prompt" ? "Stop recording and transcribe" : transcribingTarget === "prompt" ? "Transcribing voice message" : "Record voice message"}
                      title={recordingTarget === "prompt" ? "Stop and transcribe" : "Voice input"}
                    >
                      {transcribingTarget === "prompt" ? <span className="mic-spinner" /> : <MicrophoneIcon />}
                    </button>
                    <button className="send-circle" type="submit" disabled={busy || uploadBusy || Boolean(recordingTarget) || Boolean(transcribingTarget) || (!prompt.trim() && !attachments.length)} aria-label="Send">↑</button>
                  </div>
                </div>
              </form>

              <div className="input-capability-row">
                <div><span>⌘V</span><strong>Paste text or screenshot</strong></div>
                <div><span>▧</span><strong>Use screenshots and photos</strong></div>
                <div><span>◉</span><strong>Understand photos and diagrams</strong></div>
              </div>

              {busyStage ? <div className="start-loading"><span className="thinking-dots"><i/><i/><i/></span>{busyStage}</div> : null}
              {error ? <div className="error-banner home-error">{error}</div> : null}
            </div>
          </div>
        ) : (
          <>
            <div className="session-objective">
              <div><span className="eyebrow">Current objective</span><strong>{session.currentObjective}</strong></div>
              <div className="intervention-compact"><span>Intervention {session.hintLevel}/4</span><div>{[0,1,2,3,4].map((level) => <i key={level} className={level <= session.hintLevel ? "active" : ""}/>)}</div></div>
            </div>

            <div className="messages" aria-live="polite">
              <div className="problem-card-inline">
                <span className="eyebrow">Learning task</span>
                <p className="message-text"><MathText>{session.plan.canonicalTask || session.problem}</MathText></p>
              </div>
              {session.messages.map((message) => (
                <article className={`chat-message chat-message--${message.role}`} key={message.id}>
                  <div className="chat-avatar">{message.role === "tutor" ? "S" : (profile.displayName || "Y").slice(0,1).toUpperCase()}</div>
                  <div className="chat-message-body">
                    <div className="chat-message-meta"><strong>{message.role === "tutor" ? "SocraticMap" : "You"}</strong>{message.role === "tutor" && message.interventionLevel !== undefined ? <span>L{message.interventionLevel}</span> : null}</div>
                    <MessageAttachments attachments={message.attachments} />
                    <div className="message-text"><MathText>{typeof message.content === "string" ? message.content : String(message.content ?? "")}</MathText></div>
                    {message.role === "tutor" && message.why ? (
                      <div className="why-wrap">
                        <button className="why-button" onClick={() => setExpandedWhyId(expandedWhyId === message.id ? null : message.id)}>Why this question?</button>
                        {expandedWhyId === message.id ? <div className="why-panel"><span className="eyebrow">Pedagogical trace</span><p>{message.why}</p>{message.targetConceptId ? <code>target: {conceptDisplayLabel(session, message.targetConceptId)}</code> : null}</div> : null}
                      </div>
                    ) : null}
                  </div>
                </article>
              ))}
              {pendingStudent ? (
                <article className="chat-message chat-message--student pending">
                  <div className="chat-avatar">{(profile.displayName || "Y").slice(0,1).toUpperCase()}</div>
                  <div className="chat-message-body"><div className="chat-message-meta"><strong>You</strong></div><MessageAttachments attachments={pendingStudentAttachments} /><div className="message-text"><MathText>{pendingStudent}</MathText></div></div>
                </article>
              ) : null}
              {streamingTutor ? (
                <article className="chat-message chat-message--tutor processing">
                  <div className="chat-avatar">S</div>
                  <div className="chat-message-body">
                    <div className="chat-message-meta"><strong>SocraticMap</strong>{streamingTutor.interventionLevel !== undefined ? <span>L{streamingTutor.interventionLevel}</span> : null}</div>
                    <div className="message-text">{streamingTutor.content ? <MathText>{streamingTutor.content}</MathText> : <span className="thinking-dots"><i/><i/><i/></span>}</div>
                  </div>
                </article>
              ) : null}
              {busyStage && !streamingTutor ? <article className="chat-message chat-message--tutor processing"><div className="chat-avatar">S</div><div className="chat-message-body"><div className="processing-line"><span className="thinking-dots"><i/><i/><i/></span><strong>{busyStage}</strong></div><div className="processing-steps"><span className={busyStage.includes("Analyz") || busyStage.includes("Reading") ? "active" : "done"}>1</span><i/><span className={busyStage.includes("map") ? "active" : busyStage.includes("Preparing") ? "done" : ""}>2</span><i/><span className={busyStage.includes("Preparing") ? "active" : ""}>3</span></div></div></article> : null}
              <div ref={messagesEndRef}/>
            </div>

            <div className="bottom-composer-wrap">
              {error ? <div className="error-banner">{error}</div> : null}
              {session.completed ? (
                <div className="completed-banner">
                  <span>✓</span>
                  <div><strong>Original task complete</strong><p>You reached the requested result, so the exercise ends here. Any questions after this point are optional and only meant to deepen your understanding.</p></div>
                  <div className="completed-actions"><button className="secondary-button" onClick={() => setShowReport(true)}>View report</button><button className="primary-button" disabled={busy} onClick={() => void startDeepening()}>Optional deeper review</button></div>
                </div>
              ) : (
                <>
                  {session.phase === "deepening" ? <div className="deepening-disclaimer"><strong>Optional deeper review</strong><span>The original task is already complete. Questions from here are only to strengthen understanding, explanation, or transfer.</span></div> : null}
                <form
                  className={`chat-composer ${dragActive ? "composer-drag-active" : ""}`}
                  onSubmit={submitReasoning}
                  onDragOver={handleDragOver}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                >
                  {dragActive ? <div className="drop-overlay drop-overlay--compact">Drop images here</div> : null}
                  <textarea
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onPaste={handlePaste}
                    placeholder="Write your reasoning, paste text, or paste a screenshot…"
                    rows={2}
                    disabled={busy}
                    onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submitReasoning(); } }}
                  />
                  {attachments.length ? <div className="attachment-row">{attachments.map((attachment) => <AttachmentPill key={attachment.id} attachment={attachment} onRemove={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))} />)}</div> : null}
                  <div className="chat-composer-footer">
                    <div className="composer-tools">
                      <button type="button" className="tool-button tool-button--compact" disabled={uploadBusy} onClick={() => chatFileInputRef.current?.click()}>＋ Attach</button>
                      <input ref={chatFileInputRef} className="hidden-input" type="file" multiple accept={IMAGE_ACCEPT} onChange={(event) => { if (event.target.files?.length) void attachFiles(event.target.files); }} />
                      <span className="composer-hint">Enter to send · Shift+Enter for a new line · microphone transcribes into the message</span>
                    </div>
                    <div className="composer-actions">
                      {recordingTarget === "input" ? <span className="voice-recording-time"><i />{formatVoiceTime(recordingSeconds)}</span> : null}
                      <button
                        type="button"
                        className={`mic-button ${recordingTarget === "input" ? "is-recording" : ""} ${transcribingTarget === "input" ? "is-transcribing" : ""}`}
                        disabled={busy || uploadBusy || Boolean(transcribingTarget)}
                        onClick={() => void toggleVoiceRecording("input")}
                        aria-label={recordingTarget === "input" ? "Stop recording and transcribe" : transcribingTarget === "input" ? "Transcribing voice message" : "Record voice message"}
                        title={recordingTarget === "input" ? "Stop and transcribe" : "Voice input"}
                      >
                        {transcribingTarget === "input" ? <span className="mic-spinner" /> : <MicrophoneIcon />}
                      </button>
                      <button className="send-circle" type="submit" disabled={busy || uploadBusy || Boolean(recordingTarget) || Boolean(transcribingTarget) || (!input.trim() && !attachments.length)}>↑</button>
                    </div>
                  </div>
                </form>
                </>
              )}
            </div>
          </>
        )}
      </section>

      <aside className={`right-panel ${workspaceSection !== "chat" ? "right-panel--feature-hidden" : ""}`}>
        <button className="collapse-map-button" onClick={() => setRightCollapsed((value) => !value)} aria-label="Show or hide map"><span className={`collapse-chevron ${rightCollapsed ? "is-collapsed" : ""}`}>›</span></button>
        <div className={`right-panel-slide ${rightCollapsed ? "is-collapsed" : ""}`}>
        {session ? (
          <div className={`right-panel-inner ${rightPulse ? "is-updating" : ""}`}>
            <div className={`session-stage-card session-stage-card--${session.phase}`}>
              <div className="session-stage-top"><div><span className="eyebrow">Session stage</span><h3>{phaseCopy.label}</h3></div><div className="stage-route-count"><strong>{routeCompleted}/{routeTotal}</strong><small>{session.phase === "task_complete" ? "suggested route steps evidenced" : "route steps evidenced"}</small></div></div>
              <p>{phaseCopy.detail}</p>
              <div className="session-progress-track"><i style={{ width: `${routePercent}%` }} /></div>
            </div>
            {activeStrategy ? (
              <div className="reasoning-route-card">
                <div className="route-header">
                  <div><span className="eyebrow">{session.phase === "orientation" ? "Likely reasoning route" : session.phase === "deepening" ? "Completed task route" : "Reasoning route"}</span><h3>{activeStrategy.label}</h3></div>
                  <span className="route-count">{activeStrategy.steps.filter((step) => step.status === "completed").length}/{activeStrategy.steps.length}</span>
                </div>
                <p className="route-current">{session.phase === "orientation" ? <>Next after your approach: <strong>{activeRouteStep?.label ?? "first reasoning step"}</strong></> : session.phase === "task_complete" ? (routeCompleted === routeTotal ? "Core route fully evidenced" : `Required completion criteria met · ${routeTotal - routeCompleted} suggested route step${routeTotal - routeCompleted === 1 ? "" : "s"} not directly observed`) : session.phase === "deepening" ? "Original solving route is closed · optional review only" : routeCompleted === routeTotal ? "Core route fully evidenced" : activeRouteStep ? <>Now: <strong>{activeRouteStep.label}</strong></> : "Route complete"}</p>
                <div className="route-steps">
                  {activeStrategy.steps.map((step, index) => (
                    <div key={step.id} className={`route-step route-step--${step.status}`}>
                      <span>{step.status === "completed" ? "✓" : index + 1}</span>
                      <div><strong>{step.label}</strong>{step.status === "active" ? <small>{step.objective}</small> : null}</div>
                    </div>
                  ))}
                </div>
                {session.plan.strategies.length > 1 ? <small className="route-alternatives">Other valid route{session.plan.strategies.length > 2 ? "s" : ""}: {session.plan.strategies.filter((item) => item.id !== activeStrategy.id).map((item) => item.label).join(" · ")}</small> : null}
              </div>
            ) : null}
            {verifiedFacts.length ? (
              <div className="recent-evidence-card">
                <span className="eyebrow">Verified facts</span>
                {verifiedFacts.map((fact) => (
                  <div key={fact.id}>
                    <strong>{fact.statement}</strong>
                    <p>{fact.kind.replace("-", " ")} · {Math.round(fact.confidence * 100)}% confidence</p>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="knowledge-map-section">
              <div className="map-panel-header"><div><span className="eyebrow">Learned model</span><h2>Knowledge map</h2></div><button className="text-button" onClick={() => setShowMap(true)}>Expand ↗</button></div>
              <p className="map-disclaimer">This map updates only from evidence in your reasoning. No evidence means “not observed yet”, not “wrong”.</p>
              <div className="map-evidence-summary"><strong>{totalSessionEvidence}</strong><span>evidence observations recorded in this session</span></div>
              <div className="map-canvas map-canvas--sidebar"><KnowledgeMap concepts={session.concepts} compact language="en"/></div>
              <div className="concept-summary-list">
                {session.concepts.slice(0,5).map((concept) => <div key={concept.id}><span className={`status-dot status-${concept.status}`}/><span><strong>{concept.label}</strong><small>{statusLabel(concept.status)} · {concept.evidenceCount} evidence items</small></span><b>{Math.round(concept.mastery)}%</b></div>)}
              </div>
              {recentEvidence.length ? <div className="recent-evidence-card"><span className="eyebrow">Latest evidence</span>{recentEvidence.map((concept) => <div key={concept.id}><strong>{concept.label}</strong><p>{concept.lastEvidence}</p></div>)}</div> : null}
            </div>

            {activeMisconception ? <div className="misconception-card"><div className="misconception-card__header"><span className="warning-mark">!</span><span className="eyebrow">Possible misconception</span></div><strong>{activeMisconception.label}</strong><p>{activeMisconception.description}</p></div> : null}

            {lastTutor ? <div className="decision-card"><span className="eyebrow">AI decision trace</span><dl><div><dt>Target</dt><dd>{conceptDisplayLabel(session, lastTutor.targetConceptId)}</dd></div><div><dt>Intervention</dt><dd>{lastTutor.interventionLevel ?? 0}/4</dd></div><div><dt>Policy</dt><dd>Guide, correct minimally, never solve</dd></div>{lastTelemetry ? <><div><dt>Provider</dt><dd>{lastTelemetry.provider}</dd></div><div><dt>Latency</dt><dd>{(lastTelemetry.totalMs / 1000).toFixed(1)}s</dd></div></> : null}</dl>{lastTelemetry?.degraded ? <><p className="telemetry-warning">Gemini reported a degraded call. The previous valid session state is preserved when an AI request fails.</p>{lastTelemetry.errors?.length ? <details className="telemetry-details"><summary>Technical details</summary><code>{lastTelemetry.errors.slice(-3).join("\n")}</code></details> : null}</> : null}</div> : null}

            {session.attachments.length ? <div className="source-card"><span className="eyebrow">Sources in this session</span><div>{session.attachments.slice(-5).map((attachment) => <AttachmentPill key={attachment.id} attachment={attachment} />)}</div><small>Images are validated locally and sent to the tutor only for the current turn; raw image data is not kept in the session.</small></div> : null}

            <button className="secondary-button secondary-button--wide" onClick={() => setShowReport(true)}>View learning report</button>
          </div>
        ) : (
          <div className="empty-map-panel"><span className="eyebrow">Knowledge map</span><h2>It will appear as you learn</h2><div className="empty-map-visual"><div>?</div><i/><div>?</div><i/><div>?</div></div><p>We do not assign mastery before observing your reasoning. Your first response creates the first real evidence.</p></div>
        )}
        </div>
      </aside>

      {knowledgeUpdate ? <div className={`knowledge-growth-toast ${knowledgeUpdate.newSubjects.length ? "is-major" : ""}`} role="status" aria-live="polite">
        <span className="knowledge-growth-icon">✦</span>
        <div>
          <small>{knowledgeUpdate.newSubjects.length ? "New knowledge branch" : knowledgeUpdate.newConcepts.length ? "More knowledge unlocked" : "Knowledge strengthened"}</small>
          <strong>{knowledgeUpdate.newSubjects.length
            ? `${knowledgeUpdate.newSubjects[0].name}${knowledgeUpdate.newSubjects.length > 1 ? ` +${knowledgeUpdate.newSubjects.length - 1}` : ""} added to your map`
            : knowledgeUpdate.newConcepts.length
              ? `${knowledgeUpdate.newConcepts.length} new node${knowledgeUpdate.newConcepts.length === 1 ? "" : "s"} added`
              : `${knowledgeUpdate.strengthenedConcepts.length} node${knowledgeUpdate.strengthenedConcepts.length === 1 ? "" : "s"} strengthened`}</strong>
          <span>Your Knowledge Map has been updated from real learning evidence.</span>
        </div>
        <button type="button" onClick={() => { setKnowledgeUpdate(null); openWorkspaceSection("knowledge"); }}>View map →</button>
        <button type="button" className="knowledge-growth-close" onClick={() => setKnowledgeUpdate(null)} aria-label="Dismiss knowledge update">×</button>
      </div> : null}
      {accountError ? <div className="account-toast" role="status"><span>{accountError}</span><button onClick={() => setAccountError("")} aria-label="Dismiss sync message">×</button></div> : null}
      {showProfile ? <ProfileModal profile={profile} learnedSummary={learnedSummary} onSave={(next) => setProfile({ ...next, language })} onClose={() => setShowProfile(false)} /> : null}
      {session && showMap ? <KnowledgeMapModal concepts={session.concepts} language="en" onClose={() => setShowMap(false)} /> : null}
      {session && showReport ? <LearningReport session={session} onClose={() => setShowReport(false)} /> : null}
    </main>
  );
}
