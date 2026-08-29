import { NextResponse } from "next/server";
import {
  streamSocraticReply,
  updateConceptMap,
  type GeminiConceptUpdate,
  type GeminiTelemetry,
  type TutorChatImage,
} from "@/lib/gemini";
import { masteryStatus } from "@/lib/mastery-engine";
import { rateLimit } from "@/lib/rate-limit";
import { sanitizeUserText, signSession, validateSessionShape, verifySessionSignature } from "@/lib/session-security";
import type { AttachmentRef, ChatMessage, ConceptState, EvidenceLedgerEntry, SessionState, TutorTelemetry, TutorTurnResult } from "@/lib/types";

export const runtime = "nodejs";

const MAX_TURNS_PER_SESSION = 60;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function normalizeImageMime(file: File | { name: string; type?: string; mimeType?: string }) {
  const raw = "mimeType" in file ? file.mimeType : file.type;
  if (raw?.toLowerCase() === "image/jpg") return "image/jpeg";
  if (raw && IMAGE_TYPES.has(raw.toLowerCase())) return raw.toLowerCase();
  if (/\.png$/i.test(file.name)) return "image/png";
  if (/\.webp$/i.test(file.name)) return "image/webp";
  if (/\.jpe?g$/i.test(file.name)) return "image/jpeg";
  return "";
}

function displayOnlyAttachments(attachments: AttachmentRef[]) {
  return attachments.map(({ extractedText: _text, ...rest }) => rest);
}

function mergeAttachments(existing: AttachmentRef[], incoming: AttachmentRef[]) {
  const seen = new Set<string>();
  return [...existing, ...incoming].filter((item) => {
    const key = item.id || `${item.name}:${item.size}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(-8);
}

function cleanMetadata(input: unknown) {
  return (Array.isArray(input) ? input : []).filter((item: any) => item?.kind === "image" && typeof item?.name === "string").slice(0, 8) as AttachmentRef[];
}

function parseJsonField(value: FormDataEntryValue | null, fallback: unknown) {
  if (typeof value !== "string" || !value.trim()) return fallback;
  return JSON.parse(value);
}

async function parseTurnRequest(request: Request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    const body = await request.json();
    return {
      session: body.session as SessionState,
      signature: typeof body.signature === "string" ? body.signature : "",
      latestUserMessage: body.latestUserMessage,
      turnAttachments: cleanMetadata(body.attachments),
      images: [] as TutorChatImage[],
    };
  }

  const form = await request.formData();
  const session = parseJsonField(form.get("session"), null) as SessionState;
  const signature = String(form.get("signature") || "");
  const latestUserMessage = form.get("latestUserMessage") || "";
  const metadata = cleanMetadata(parseJsonField(form.get("attachments"), []));
  const files = form.getAll("images").filter((item): item is File => item instanceof File).slice(0, 8);
  const attachments: AttachmentRef[] = [];
  const images: TutorChatImage[] = [];

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const mimeType = normalizeImageMime(file);
    if (!mimeType) throw new HttpError("Only JPG, PNG, or WebP images are supported right now.", 415);
    if (file.size > MAX_IMAGE_BYTES) throw new HttpError("Images are limited to 10 MB.", 413);
    const meta = metadata[index];
    const id = meta?.id || crypto.randomUUID();
    const name = (meta?.name || file.name).slice(0, 160);
    const bytes = Buffer.from(await file.arrayBuffer());
    attachments.push({ id, name, mimeType, size: file.size, kind: "image", extractionMethod: "Gemini vision", previewUrl: meta?.previewUrl });
    images.push({ id, name, mimeType, data: bytes.toString("base64") });
  }

  return {
    session,
    signature,
    latestUserMessage,
    turnAttachments: mergeAttachments(metadata, attachments),
    images,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function interventionLevelForTurn(session: SessionState, latestUserMessage: string) {
  const text = latestUserMessage.trim().toLowerCase();
  const explicitSolution = /\b(dame|dime|quiero|muestra|ens[eé]ñame)\b.{0,28}\b(soluci[oó]n|respuesta|resultado|resu[eé]lvelo)\b|\b(give|show|tell)\b.{0,24}\b(answer|solution)\b|\bsolve it\b/i.test(text);
  const asksHint = /\b(pista|ayuda|hint|help|orienta|gu[ií]a)\b/i.test(text);
  const stuck = /^(no s[eé]|ni idea|no tengo idea|no entiendo|idk|i don'?t know|not sure|help|ayuda)[.!? ]*$/i.test(text)
    || (text.length < 42 && /\b(no s[eé]|no entiendo|i don'?t know|not sure)\b/i.test(text));

  if (session.phase === "orientation") {
    if (explicitSolution) return 2;
    if (asksHint || stuck) return 1;
    return 0;
  }

  if (explicitSolution) return Math.max(3, session.hintLevel);
  if (asksHint || stuck) return clamp(Math.max(2, session.hintLevel + 1), 0, 4);
  return clamp(Math.min(session.hintLevel || 1, 1), 0, 4);
}

function applyConceptUpdates(current: ConceptState[], updates: GeminiConceptUpdate[]) {
  const map = new Map(current.map((concept) => [concept.id, { ...concept, evidence: [...concept.evidence] }]));
  for (const update of updates) {
    const existing = map.get(update.id);
    const evidence = update.evidence?.trim();
    const evidenceList = evidence
      ? [evidence, ...(existing?.evidence ?? [])].filter((item, index, all) => all.indexOf(item) === index).slice(0, 8)
      : [...(existing?.evidence ?? [])];
    const mastery = clamp(update.mastery, 0, 100);
    const confidence = clamp(update.confidence, 0, 1);
    map.set(update.id, {
      id: update.id,
      label: update.label || existing?.label || update.id,
      parentId: update.parentId || existing?.parentId,
      mastery,
      initialMastery: existing?.initialMastery ?? 0,
      status: masteryStatus(mastery),
      evidence: evidenceList,
      lastEvidence: evidence || existing?.lastEvidence,
      confidence,
      evidenceCount: (existing?.evidenceCount ?? 0) + (evidence ? 1 : 0),
    });
  }

  const concepts = Array.from(map.values()).slice(0, 14);
  const ids = new Set(concepts.map((concept) => concept.id));
  return concepts.map((concept) => ({
    ...concept,
    parentId: concept.parentId && ids.has(concept.parentId) && concept.parentId !== concept.id ? concept.parentId : undefined,
  }));
}

function evidenceEntries(conceptsBefore: ConceptState[], conceptsAfter: ConceptState[]): EvidenceLedgerEntry[] {
  const before = new Map(conceptsBefore.map((concept) => [concept.id, concept]));
  return conceptsAfter.flatMap((concept) => {
    const previous = before.get(concept.id);
    if (!concept.lastEvidence || previous?.lastEvidence === concept.lastEvidence) return [];
    return [{
      id: crypto.randomUUID(),
      conceptId: concept.id,
      conceptLabel: concept.label,
      evidenceType: concept.mastery >= 65 ? "explanation" as const : concept.mastery >= 30 ? "correct" as const : "partial" as const,
      confidence: concept.confidence,
      rationale: concept.lastEvidence,
      helpReliance: "none" as const,
      createdAt: new Date().toISOString(),
    }];
  });
}

function updatePlan(session: SessionState, concepts: ConceptState[], shouldFinish: boolean) {
  const plan = structuredClone(session.plan);
  const strategy = plan.strategies.find((item) => item.id === plan.activeStrategyId) ?? plan.strategies[0];
  if (!strategy) return plan;
  const average = concepts.length ? concepts.reduce((sum, concept) => sum + concept.mastery, 0) / concepts.length : 0;
  const reached = shouldFinish ? strategy.steps.length : average >= 65 ? 3 : average >= 40 ? 2 : average >= 15 ? 1 : 0;
  strategy.steps.forEach((step, index) => {
    step.status = index < reached ? "completed" : index === reached ? "active" : "not_started";
  });
  const active = strategy.steps.find((step) => step.status === "active") ?? strategy.steps.at(-1);
  if (active) plan.activeStepId = active.id;
  plan.completedStepIds = strategy.steps.filter((step) => step.status === "completed").map((step) => step.id);
  plan.revision += 1;
  return plan;
}

function publicError(message: string, detail: string, status = 500) {
  const body: Record<string, string> = { error: message };
  if (process.env.NODE_ENV !== "production") body.detail = detail;
  return NextResponse.json(body, { status });
}

function mergeTelemetry(chat: GeminiTelemetry, map?: GeminiTelemetry, mapError?: unknown): TutorTelemetry {
  const mapErrorTelemetry = (mapError as any)?.telemetry as GeminiTelemetry | undefined;
  const mapTelemetry = map ?? mapErrorTelemetry;
  return {
    provider: "Gemini",
    model: chat.model,
    tutorMs: chat.totalMs,
    analysisMs: mapTelemetry?.totalMs,
    totalMs: chat.totalMs + (mapTelemetry?.totalMs ?? 0),
    retries: chat.retries + (mapTelemetry?.retries ?? 0),
    degraded: Boolean(chat.degraded || mapTelemetry?.degraded || mapError),
    errors: [...(chat.errors ?? []), ...(mapTelemetry?.errors ?? []), ...(mapError ? [mapError instanceof Error ? mapError.message : String(mapError)] : [])].slice(-4),
    calls: [...(chat.calls ?? []), ...(mapTelemetry?.calls ?? [])],
  };
}

export async function POST(request: Request) {
  try {
    const allowed = rateLimit(request, "tutor-turn", 180, 15 * 60 * 1000);
    if (!allowed.ok) return NextResponse.json({ error: "Too many tutoring turns. Please wait a few minutes and try again." }, { status: 429 });

    const parsed = await parseTurnRequest(request);
    const { session, signature, turnAttachments, images } = parsed;
    const latestUserMessage = sanitizeUserText(parsed.latestUserMessage) || (images.length ? "I attached an image. Help me reason through it." : "");

    if (!validateSessionShape(session) || !latestUserMessage) return NextResponse.json({ error: "Invalid session or empty message." }, { status: 400 });
    if (!verifySessionSignature(session, signature)) return NextResponse.json({ error: "Session integrity check failed. Reload or start a new chat." }, { status: 409 });
    if (session.completed) return NextResponse.json({ error: "This session is already complete." }, { status: 409 });
    if (session.turnCount >= MAX_TURNS_PER_SESSION) return NextResponse.json({ error: "This session reached the 60-turn limit. Start a new chat to continue." }, { status: 429 });

    const studentMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "student",
      content: latestUserMessage,
      createdAt: new Date().toISOString(),
      attachments: turnAttachments.length ? displayOnlyAttachments(turnAttachments) : undefined,
    };
    const interventionLevel = interventionLevelForTurn(session, latestUserMessage);
    const workingSession: SessionState = {
      ...session,
      hintLevel: interventionLevel,
      messages: [...session.messages, studentMessage].slice(-80),
      attachments: mergeAttachments(session.attachments, turnAttachments),
    };

    const tutorMessageId = crypto.randomUUID();
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const emit = (event: Record<string, unknown>) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        emit({ type: "assistant_start", id: tutorMessageId, provider: "Gemini", model: process.env.GEMINI_MODEL || "gemini-3.1-flash-lite" });

        let chat;
        try {
          chat = await streamSocraticReply({
            session: workingSession,
            images,
            onDelta(delta) {
              emit({ type: "assistant_delta", id: tutorMessageId, delta });
            },
          });
        } catch (error) {
          emit({
            type: "fatal_error",
            error: error instanceof Error ? error.message : "Gemini could not stream this turn.",
          });
          controller.close();
          return;
        }

        emit({ type: "map_update_start" });

        let mapResult: Awaited<ReturnType<typeof updateConceptMap>> | null = null;
        let mapError: unknown = null;
        try {
          mapResult = await updateConceptMap({
            session: workingSession,
            latestUserMessage,
            tutorMessage: chat.tutorMessage,
          });
        } catch (error) {
          mapError = error;
          emit({
            type: "recoverable_error",
            error: "The reply was delivered, but Gemini could not update the concept map on this turn. The existing map was preserved.",
          });
        }

        const conceptUpdates = mapResult?.conceptUpdates ?? [];
        const concepts = applyConceptUpdates(workingSession.concepts, conceptUpdates);
        const newEvidence = evidenceEntries(workingSession.concepts, concepts);
        const shouldFinish = mapResult?.shouldFinish ?? false;
        const plan = updatePlan(workingSession, concepts, shouldFinish);
        const requestedTarget = mapResult?.targetConceptId || concepts[0]?.id || "problem-understanding";
        const targetConceptId = concepts.some((concept) => concept.id === requestedTarget) ? requestedTarget : concepts[0]?.id || "problem-understanding";
        const whyThisQuestion = mapResult?.whyThisQuestion || "This question focuses on the next useful reasoning step.";
        const currentObjective = mapResult?.currentObjective || workingSession.currentObjective;
        const telemetry = mergeTelemetry(chat.telemetry, mapResult?.telemetry, mapError);

        const tutorMessage: ChatMessage = {
          id: tutorMessageId,
          role: "tutor",
          content: chat.tutorMessage,
          createdAt: new Date().toISOString(),
          why: whyThisQuestion,
          targetConceptId,
          interventionLevel,
        };

        const updated: SessionState = {
          ...workingSession,
          messages: [...workingSession.messages, tutorMessage].slice(-80),
          concepts,
          currentObjective,
          hintLevel: interventionLevel,
          turnCount: session.turnCount + 1,
          completed: shouldFinish,
          phase: shouldFinish
            ? "task_complete"
            : workingSession.phase === "orientation" && mapResult?.orientationComplete
              ? "working"
              : workingSession.phase,
          taskCompletedAt: shouldFinish ? new Date().toISOString() : workingSession.taskCompletedAt,
          pedagogicalSummary: `Gemini is guiding the learner one question at a time. ${whyThisQuestion}`.slice(0, 900),
          plan,
          evidenceLedger: [...workingSession.evidenceLedger, ...newEvidence].slice(-200),
          referenceModel: {
            ...workingSession.referenceModel,
            requiredConceptIds: concepts.slice(0, 14).map((concept) => concept.id),
          },
          updatedAt: new Date().toISOString(),
        };

        const signed = signSession(updated);
        const result: TutorTurnResult = {
          tutorMessage: chat.tutorMessage,
          whyThisQuestion,
          targetConceptId,
          interventionLevel,
          concepts,
          misconception: null,
          currentObjective,
          shouldFinish,
          pedagogicalSummary: updated.pedagogicalSummary,
          plan,
          evidenceLedgerEntries: newEvidence,
          guard: { checked: false, rewrote: false, reason: "Single-provider Gemini flow; no fallback model." },
          mode: "live",
          telemetry,
        };

        emit({ type: "state_update", session: updated, signature: signed, result });
        emit({ type: "telemetry", telemetry });
        emit({ type: "done", session: updated, signature: signed, result });
        controller.close();
      },
    });

    return new Response(stream, { headers: STREAM_HEADERS });
  } catch (error) {
    if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Tutor turn failed", error);
    return publicError("The tutor could not process that turn.", error instanceof Error ? error.message : "Unknown error", 500);
  }
}
