import { NextResponse } from "next/server";
import { detectLearningContext } from "@/lib/ai-provider";
import { createSession } from "@/lib/initial-state";
import { rateLimit } from "@/lib/rate-limit";
import { signSession, sanitizeUserText, validateProfile } from "@/lib/session-security";
import type { AttachmentRef } from "@/lib/types";

export const runtime = "nodejs";


function cleanAttachments(input: unknown): AttachmentRef[] {
  return (Array.isArray(input) ? input : [])
    .filter((a: any) => a && typeof a.id === "string" && typeof a.name === "string")
    .slice(0, 8)
    .map((a: any): AttachmentRef => ({
      id: String(a.id).slice(0, 100),
      name: String(a.name).slice(0, 160),
      mimeType: String(a.mimeType || "application/octet-stream").slice(0, 120),
      size: Math.max(0, Math.min(25_000_000, Number(a.size) || 0)),
      kind: a.kind === "image" ? "image" : "document",
      extractedText: typeof a.extractedText === "string" ? a.extractedText.slice(0, 24_000) : undefined,
      extractionMethod: typeof a.extractionMethod === "string" ? a.extractionMethod.slice(0, 80) : undefined,
    }))
    .filter((a) => Boolean(a.extractedText));
}

function displayOnlyAttachments(attachments: AttachmentRef[]): AttachmentRef[] {
  return attachments.map(({ extractedText: _text, extractionMethod, ...rest }) => ({ ...rest, extractionMethod }));
}

function publicError(error: string, detail: string, status = 500) {
  const body: Record<string, string> = { error };
  if (process.env.NODE_ENV !== "production") body.detail = detail;
  return NextResponse.json(body, { status });
}

export async function POST(request: Request) {
  try {
    const allowed = rateLimit(request, "session-start", 30, 15 * 60 * 1000);
    if (!allowed.ok) {
      return NextResponse.json({ error: "Too many new sessions from this connection. Please wait a few minutes and try again." }, { status: 429 });
    }

    const body = await request.json();
    const language = "en" as const;
    const profile = validateProfile(body.profile) ?? {
      displayName: "",
      language,
      academicStage: "",
      curriculum: "",
      goals: "",
      detailPreference: "balanced" as const,
      pacePreference: "balanced" as const,
      accessibility: "",
      interests: "",
      ageRange: "",
    };

    const text = sanitizeUserText(body.text, 9000);
    const learningMode = "solve-with-me" as const;
    const attachments = cleanAttachments(body.attachments);

    if (!text && !attachments.length) {
      return NextResponse.json({ error: "Write a learning request, paste text, or attach study material." }, { status: 400 });
    }

    let detected;
    try {
      detected = await detectLearningContext({ text, learningMode, profile, attachments });
    } catch (error) {
      console.error("Context detection failed", error);
      return publicError(
        "The AI provider is temporarily unavailable. Your prompt was not lost; please try again in a moment.",
        error instanceof Error ? error.message : "Context detection failed",
        503,
      );
    }

    if (!detected.concepts?.length || !detected.plan || !detected.referenceModel) {
      console.error("Context detection returned an incomplete learning map", {
        concepts: detected.concepts?.length ?? 0,
        hasPlan: Boolean(detected.plan),
        hasReferenceModel: Boolean(detected.referenceModel),
      });
      return publicError(
        "The AI provider could not build a reliable learning map for this task. Please try again in a moment.",
        "Context detection returned an incomplete learning map.",
        503,
      );
    }

    const session = createSession({
      subject: detected.subject,
      topic: detected.topic,
      level: detected.level,
      objective: detected.objective,
      language,
      problem: detected.normalizedProblem,
      learningMode,
      mode: "live",
      profile: { ...profile, language },
      attachments,
      concepts: detected.concepts,
      opening: detected.openingQuestion,
      pedagogicalSummary: "Session initialized from the learner request and attached material. No mastery evidence has been observed yet.",
      plan: detected.plan,
      referenceModel: detected.referenceModel,
    });

    const learnerOpening = text || "I want to work through the attached material.";
    session.messages = [
      {
        id: crypto.randomUUID(),
        role: "student",
        content: learnerOpening.slice(0, 5000),
        createdAt: session.startedAt,
        attachments: displayOnlyAttachments(attachments),
      },
      ...session.messages,
    ];

    if (detected.telemetry) {
      console.info("SocraticMap session start", {
        provider: detected.telemetry.provider,
        model: detected.telemetry.model,
        totalMs: detected.telemetry.totalMs,
        retries: detected.telemetry.retries,
        degraded: detected.telemetry.degraded ?? false,
        calls: detected.telemetry.calls?.length ?? 0,
        inputTokens: detected.telemetry.calls?.reduce((sum: number, call: any) => sum + (call.inputTokens ?? call.promptTokenEstimate), 0),
        cachedTokens: detected.telemetry.calls?.reduce((sum: number, call: any) => sum + (call.cachedTokens ?? 0), 0),
        outputTokens: detected.telemetry.calls?.reduce((sum: number, call: any) => sum + (call.completionTokens ?? 0), 0),
        attachments: attachments.length,
      });
    }

    return NextResponse.json({ session, signature: signSession(session), telemetry: detected.telemetry });
  } catch (error) {
    console.error("Session start failed", error);
    return publicError("Could not start the learning session.", error instanceof Error ? error.message : "Unknown error", 500);
  }
}
