"use client";

import { ClipboardEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import KnowledgeMap, { KnowledgeMapModal } from "./KnowledgeMap";
import LearningReport from "./LearningReport";
import ProfileModal from "./ProfileModal";
import ContextModal from "./ContextModal";
import { defaultProfile } from "@/lib/initial-state";
import type { AttachmentRef, LearnerProfile, SessionState, TutorTelemetry } from "@/lib/types";

type SavedChat = {
  id: string;
  title: string;
  session: SessionState;
  signature: string;
  updatedAt: string;
};

function titleForSession(session: SessionState) {
  return (session.topic || session.problem || "SocraticMap").replace(/\s+/g, " ").trim().slice(0, 46);
}

function displayText(value: string) {
  return String(value || "")
    .replaceAll("\\(", "")
    .replaceAll("\\)", "")
    .replaceAll("\\[", "")
    .replaceAll("\\]", "");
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

export default function SocraticMapApp() {
  const [screen, setScreen] = useState<"intro" | "workspace">("intro");
  const [profile, setProfile] = useState<LearnerProfile>({ ...defaultProfile, language: "en" });
  const [history, setHistory] = useState<SavedChat[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [session, setSession] = useState<SessionState | null>(null);
  const [signature, setSignature] = useState("");
  const [prompt, setPrompt] = useState("");
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [pendingStudent, setPendingStudent] = useState("");
  const [pendingStudentAttachments, setPendingStudentAttachments] = useState<AttachmentRef[]>([]);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [providerName, setProviderName] = useState("Gemini");
  const [providerModel, setProviderModel] = useState("gemini-3.7-flash");
  const [providerError, setProviderError] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyStage, setBusyStage] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const [showMap, setShowMap] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [contextBusy, setContextBusy] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [expandedWhyId, setExpandedWhyId] = useState<string | null>(null);
  const [lastTelemetry, setLastTelemetry] = useState<TutorTelemetry | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const language = "en" as const;

  useEffect(() => {
    try {
      const savedProfile = localStorage.getItem("socraticmap-profile-v6.3");
      const savedHistory = localStorage.getItem("socraticmap-history-v6.3");
      if (savedProfile) setProfile({ ...defaultProfile, ...JSON.parse(savedProfile), language: "en" });
      if (savedHistory) setHistory(JSON.parse(savedHistory));
    } catch {
      // Local persistence is optional; malformed values should never block the app.
    } finally {
      setHydrated(true);
    }

    fetch("/api/health")
      .then((response) => response.json())
      .then((data) => {
        setAiEnabled(Boolean(data.aiEnabled));
        setProviderError(data.error ? String(data.error) : "");
        if (data.provider) setProviderName(String(data.provider));
        if (data.model) setProviderModel(String(data.model));
      })
      .catch(() => { setAiEnabled(false); setProviderError("AI service status is temporarily unavailable."); });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem("socraticmap-profile-v6.3", JSON.stringify({ ...profile, language: "en" }));
  }, [profile, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem("socraticmap-history-v6.3", JSON.stringify(history.slice(0, 18)));
  }, [history, hydrated]);

  useEffect(() => {
    if (!session || !signature) return;
    setHistory((current) => {
      const item: SavedChat = {
        id: session.id,
        title: titleForSession(session),
        session,
        signature,
        updatedAt: session.updatedAt,
      };
      return [item, ...current.filter((saved) => saved.id !== session.id)].slice(0, 18);
    });
  }, [session, signature]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.messages.length, pendingStudent, busyStage]);

  const learnedSummary = useMemo(() => {
    const unique = new Set<string>();
    let evidence = 0;
    history.forEach((saved) => saved.session.concepts.forEach((concept) => {
      unique.add(`${saved.session.subject}:${concept.id}`);
      evidence += concept.evidenceCount;
    }));
    return { sessions: history.length, concepts: unique.size, evidence };
  }, [history]);

  function startNewChat() {
    setScreen("workspace");
    setSession(null);
    setSignature("");
    setPrompt("");
    setInput("");
    setAttachments([]);
    setPendingStudent("");
    setPendingStudentAttachments([]);
    setError("");
    setLastTelemetry(null);
    setShowReport(false);
    setShowMap(false);
  }

  function resumeChat(saved: SavedChat) {
    setScreen("workspace");
    setSession(saved.session);
    setSignature(saved.signature);
    setAttachments([]);
    setPendingStudent("");
    setPendingStudentAttachments([]);
    setError("");
    setLastTelemetry(null);
  }

  async function startLive(event?: FormEvent) {
    event?.preventDefault();
    if (busy || uploadBusy) return;
    if (!prompt.trim() && !attachments.length) return;
    if (!aiEnabled) {
      setError("AI tutoring is not available for this deployment yet. Please try again later.");
      return;
    }

    setBusy(true);
    setBusyStage(attachments.length ? "Reading your material and building a learning map…" : "Understanding your learning goal…");
    setError("");
    try {
      const response = await fetch("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "live",
          text: prompt.trim(),
          language,
          learningMode: "solve-with-me",
          profile: { ...profile, language },
          attachments,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || payload.error || "Could not start session");
      setSession(payload.session);
      setSignature(payload.signature);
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
    if (!session || !signature || busy || session.completed) return;
    if (!input.trim() && !attachments.length) return;

    const latest = input.trim();
    const outgoingAttachments = attachments;
    const pendingText = latest || "I attached new study material. Help me reason through what it shows.";
    setPendingStudent(pendingText);
    setPendingStudentAttachments(outgoingAttachments);
    setInput("");
    setAttachments([]);
    setBusy(true);
    setError("");
    setBusyStage(outgoingAttachments.length ? "Reading the new material and checking your reasoning…" : "Analyzing your reasoning…");
    const timer1 = window.setTimeout(() => setBusyStage("Updating the knowledge map…"), 1100);
    const timer2 = window.setTimeout(() => setBusyStage("Preparing the next Socratic question…"), 2800);

    try {
      const response = await fetch("/api/tutor/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session, signature, latestUserMessage: latest, attachments: outgoingAttachments }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || payload.error || "Tutor request failed");
      setSession(payload.session);
      setSignature(payload.signature);
      setLastTelemetry(payload.result?.telemetry ?? null);
      setPendingStudent("");
      setPendingStudentAttachments([]);
      if (payload.session?.completed) window.setTimeout(() => setShowReport(true), 500);
    } catch (requestError) {
      setPendingStudent("");
      setPendingStudentAttachments([]);
      setInput(latest);
      setAttachments(outgoingAttachments);
      setError(requestError instanceof Error ? requestError.message : "Tutor request failed");
    } finally {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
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

  async function editContext(fields: Pick<SessionState, "subject" | "topic" | "level" | "objective">) {
    if (!session || !signature) return;
    setContextBusy(true);
    try {
      const response = await fetch("/api/session/context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session, signature, fields }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not update context");
      setSession(payload.session);
      setSignature(payload.signature);
      setShowContext(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update context");
    } finally {
      setContextBusy(false);
    }
  }

  async function attachFile(file: File) {
    if (attachments.length >= 8) {
      setError("You can attach up to 8 files to one message.");
      return;
    }
    setError("");
    setUploadBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/files/upload", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "File upload failed");
      const attachment: AttachmentRef = {
        id: crypto.randomUUID(),
        name: payload.name || file.name,
        mimeType: payload.mimeType || file.type || "application/octet-stream",
        size: payload.size || file.size,
        kind: payload.kind === "image" ? "image" : "document",
        extractedText: payload.extractedText,
        extractionMethod: payload.extractionMethod,
        previewUrl: payload.kind === "image" ? URL.createObjectURL(file) : undefined,
      };
      setAttachments((current) => [...current, attachment].slice(0, 8));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "File upload failed");
    } finally {
      setUploadBusy(false);
    }
  }

  async function attachFiles(files: FileList | File[]) {
    const list = Array.from(files).slice(0, Math.max(0, 8 - attachments.length));
    for (const file of list) await attachFile(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (chatFileInputRef.current) chatFileInputRef.current.value = "";
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const imageItems = Array.from(event.clipboardData.items).filter((item) => item.kind === "file" && /^image\/(png|jpeg)$/i.test(item.type));
    if (!imageItems.length) return; // normal pasted text remains untouched
    event.preventDefault();
    const files = imageItems
      .map((item, index) => {
        const blob = item.getAsFile();
        if (!blob) return null;
        const extension = /png/i.test(blob.type) ? "png" : "jpg";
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
            <button className="text-button" onClick={() => setShowProfile(true)}>Profile</button>
            <span className="nav-badge">Prometheus August AI Challenge</span>
          </div>
        </nav>

        <section className="intro-hero">
          <div className="intro-copy">
            <span className="eyebrow">Socratic tutor + live knowledge map</span>
            <h1>AI should not do the thinking for you. It should help you think better.</h1>
            <p>SocraticMap reads your reasoning, notes, PDFs, screenshots, and photos, detects where your understanding breaks down, and adapts one question at a time. Your knowledge map updates only when there is evidence of learning.</p>
            <div className="intro-actions">
              <button className="primary-button intro-primary" onClick={startNewChat}>Try SocraticMap <span>→</span></button>
            </div>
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
  const phaseCopy = session?.phase === "orientation"
    ? { label: "Understanding your approach", detail: "First, SocraticMap learns how you would tackle the task before guiding the route." }
    : session?.phase === "task_complete"
      ? { label: "Original task complete", detail: "The requested result has been reached. The solving flow is finished." }
      : session?.phase === "deepening"
        ? { label: "Optional deeper understanding", detail: "The original task is already complete. This phase is only for deeper understanding." }
        : { label: "Working through the task", detail: "Your reasoning route and knowledge evidence update as you progress." };
  return (
    <main className={`app-shell ${rightCollapsed ? "right-collapsed" : ""}`}>
      <aside className="left-sidebar">
        <div className="sidebar-brand" onClick={() => setScreen("intro")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setScreen("intro"); } }} role="button" tabIndex={0}>
          <div className="brand-mark">S</div><strong>SocraticMap</strong>
        </div>
        <button className="new-chat-button" onClick={startNewChat}><span>＋</span>New chat</button>

        <div className="sidebar-section">
          <span className="sidebar-label">Recent</span>
          <div className="chat-history">
            {history.length ? history.map((saved) => (
              <button key={saved.id} className={`history-item ${session?.id === saved.id ? "active" : ""}`} onClick={() => resumeChat(saved)} title={saved.title}>
                <span className="history-icon">◇</span><span>{saved.title}</span>
              </button>
            )) : <p className="sidebar-empty">Your learning sessions will appear here.</p>}
          </div>
        </div>

        <div className="sidebar-spacer" />
        <div className="sidebar-provider" title={providerError || undefined}><span className={aiEnabled ? "provider-dot live" : "provider-dot"}/><div><strong>{providerName} · {providerModel}</strong><small>{aiEnabled ? "AI ready" : (providerError || "AI service unavailable")}</small></div></div>
        <button className="profile-button" onClick={() => setShowProfile(true)}>
          <span className="profile-avatar">{(profile.displayName || "L").slice(0, 1).toUpperCase()}</span>
          <span><strong>{profile.displayName || "Learner profile"}</strong><small>{profile.academicStage || "Configure preferences"}</small></span>
          <span>⋯</span>
        </button>
      </aside>

      <section className="center-column">
        <header className="chat-header">
          {session ? (
            <>
              <div className="context-chips">
                <button className="context-chip" onClick={() => setShowContext(true)}>{session.subject}</button>
                <button className="context-chip" onClick={() => setShowContext(true)}>{session.level}</button>
                <button className="context-chip context-chip--topic" onClick={() => setShowContext(true)}>{session.topic}</button>
                <span className="edit-chip-hint">✎</span>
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
              <p>Type or paste a problem, drop in a PDF, or paste a screenshot straight from your clipboard. SocraticMap will read the material, infer the context, and start from your reasoning rather than the solution.</p>

              <form
                className={`home-composer ${dragActive ? "composer-drag-active" : ""}`}
                onSubmit={startLive}
                onDragOver={handleDragOver}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
              >
                {dragActive ? <div className="drop-overlay">Drop files to study them</div> : null}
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
                    <button type="button" className="tool-button" disabled={uploadBusy} onClick={() => fileInputRef.current?.click()}>＋ {uploadBusy ? "Reading…" : "Add files"}</button>
                    <span className="paste-hint">PDF · Word · slides · spreadsheets · images · paste screenshot</span>
                    <input
                      ref={fileInputRef}
                      className="hidden-input"
                      type="file"
                      multiple
                      accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.csv,.json,.html,.xml,.yaml,.yml,.js,.ts,.tsx,.py,.ipynb,image/png,image/jpeg"
                      onChange={(event) => { if (event.target.files?.length) void attachFiles(event.target.files); }}
                    />
                  </div>
                  <button className="send-circle" type="submit" disabled={busy || uploadBusy || (!prompt.trim() && !attachments.length)} aria-label="Send">↑</button>
                </div>
              </form>

              <div className="input-capability-row">
                <div><span>⌘V</span><strong>Paste text or screenshot</strong></div>
                <div><span>▥</span><strong>Read notes and documents</strong></div>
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
                <p>{displayText(session.plan.canonicalTask || session.problem)}</p>
              </div>
              {session.messages.map((message) => (
                <article className={`chat-message chat-message--${message.role}`} key={message.id}>
                  <div className="chat-avatar">{message.role === "tutor" ? "S" : (profile.displayName || "Y").slice(0,1).toUpperCase()}</div>
                  <div className="chat-message-body">
                    <div className="chat-message-meta"><strong>{message.role === "tutor" ? "SocraticMap" : "You"}</strong>{message.role === "tutor" && message.interventionLevel !== undefined ? <span>L{message.interventionLevel}</span> : null}</div>
                    <MessageAttachments attachments={message.attachments} />
                    <div className="message-text">{displayText(typeof message.content === "string" ? message.content : String(message.content ?? ""))}</div>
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
                  <div className="chat-message-body"><div className="chat-message-meta"><strong>You</strong></div><MessageAttachments attachments={pendingStudentAttachments} /><div className="message-text">{pendingStudent}</div></div>
                </article>
              ) : null}
              {busyStage ? <article className="chat-message chat-message--tutor processing"><div className="chat-avatar">S</div><div className="chat-message-body"><div className="processing-line"><span className="thinking-dots"><i/><i/><i/></span><strong>{busyStage}</strong></div><div className="processing-steps"><span className={busyStage.includes("Analyz") || busyStage.includes("Reading") ? "active" : "done"}>1</span><i/><span className={busyStage.includes("map") ? "active" : busyStage.includes("Preparing") ? "done" : ""}>2</span><i/><span className={busyStage.includes("Preparing") ? "active" : ""}>3</span></div></div></article> : null}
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
                  {dragActive ? <div className="drop-overlay drop-overlay--compact">Drop files here</div> : null}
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
                      <button type="button" className="tool-button tool-button--compact" disabled={uploadBusy} onClick={() => chatFileInputRef.current?.click()}>＋ {uploadBusy ? "Reading…" : "Attach"}</button>
                      <input ref={chatFileInputRef} className="hidden-input" type="file" multiple accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.csv,.json,.html,.xml,.yaml,.yml,.js,.ts,.tsx,.py,.ipynb,image/png,image/jpeg" onChange={(event) => { if (event.target.files?.length) void attachFiles(event.target.files); }} />
                      <span className="composer-hint">Enter to send · Shift+Enter for a new line · paste screenshots with Ctrl/Cmd+V</span>
                    </div>
                    <button className="send-circle" type="submit" disabled={busy || uploadBusy || (!input.trim() && !attachments.length)}>↑</button>
                  </div>
                </form>
                </>
              )}
            </div>
          </>
        )}
      </section>

      <aside className="right-panel">
        <button className="collapse-map-button" onClick={() => setRightCollapsed((value) => !value)} aria-label="Show or hide map">{rightCollapsed ? "‹" : "›"}</button>
        {!rightCollapsed ? session ? (
          <div className="right-panel-inner">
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
            <div className="map-panel-header"><div><span className="eyebrow">Learned model</span><h2>Knowledge map</h2></div><button className="text-button" onClick={() => setShowMap(true)}>Expand ↗</button></div>
            <p className="map-disclaimer">This map updates only from evidence in your reasoning. No evidence means “not observed yet”, not “wrong”.</p>
            <div className="map-evidence-summary"><strong>{totalSessionEvidence}</strong><span>evidence observations recorded in this session</span></div>
            <div className="map-canvas map-canvas--sidebar"><KnowledgeMap concepts={session.concepts} compact language="en"/></div>
            <div className="concept-summary-list">
              {session.concepts.slice(0,5).map((concept) => <div key={concept.id}><span className={`status-dot status-${concept.status}`}/><span><strong>{concept.label}</strong><small>{statusLabel(concept.status)} · {concept.evidenceCount} evidence items</small></span><b>{Math.round(concept.mastery)}%</b></div>)}
            </div>
            {recentEvidence.length ? <div className="recent-evidence-card"><span className="eyebrow">Latest evidence</span>{recentEvidence.map((concept) => <div key={concept.id}><strong>{concept.label}</strong><p>{concept.lastEvidence}</p></div>)}</div> : null}

            {activeMisconception ? <div className="misconception-card"><div className="misconception-card__header"><span className="warning-mark">!</span><span className="eyebrow">Possible misconception</span></div><strong>{activeMisconception.label}</strong><p>{activeMisconception.description}</p></div> : null}

            {lastTutor ? <div className="decision-card"><span className="eyebrow">AI decision trace</span><dl><div><dt>Target</dt><dd>{conceptDisplayLabel(session, lastTutor.targetConceptId)}</dd></div><div><dt>Intervention</dt><dd>{lastTutor.interventionLevel ?? 0}/4</dd></div><div><dt>Policy</dt><dd>Guide, correct minimally, never solve</dd></div>{lastTelemetry ? <><div><dt>Provider</dt><dd>{lastTelemetry.provider}</dd></div><div><dt>Latency</dt><dd>{(lastTelemetry.totalMs / 1000).toFixed(1)}s</dd></div></> : null}</dl>{lastTelemetry?.degraded ? <><p className="telemetry-warning">The primary AI path needed a retry or fallback. Learning progress is only updated from a valid structured diagnosis.</p>{lastTelemetry.errors?.length ? <details className="telemetry-details"><summary>Technical details</summary><code>{lastTelemetry.errors.slice(-3).join("\n")}</code></details> : null}</> : null}</div> : null}

            {session.attachments.length ? <div className="source-card"><span className="eyebrow">Sources in this session</span><div>{session.attachments.slice(-5).map((attachment) => <AttachmentPill key={attachment.id} attachment={attachment} />)}</div><small>Documents are parsed locally where possible; images and scanned pages use the configured AI vision provider, and only study context is kept in the session.</small></div> : null}

            <button className="secondary-button secondary-button--wide" onClick={() => setShowReport(true)}>View learning report</button>
          </div>
        ) : (
          <div className="empty-map-panel"><span className="eyebrow">Knowledge map</span><h2>It will appear as you learn</h2><div className="empty-map-visual"><div>?</div><i/><div>?</div><i/><div>?</div></div><p>We do not assign mastery before observing your reasoning. Your first response creates the first real evidence.</p></div>
        ) : null}
      </aside>

      {showProfile ? <ProfileModal profile={profile} learnedSummary={learnedSummary} onSave={(next) => setProfile({ ...next, language })} onClose={() => setShowProfile(false)} /> : null}
      {session && showContext ? <ContextModal session={session} busy={contextBusy} onSave={editContext} onClose={() => setShowContext(false)} /> : null}
      {session && showMap ? <KnowledgeMapModal concepts={session.concepts} language="en" onClose={() => setShowMap(false)} /> : null}
      {session && showReport ? <LearningReport session={session} onClose={() => setShowReport(false)} /> : null}
    </main>
  );
}
