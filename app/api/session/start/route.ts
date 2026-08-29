import { NextResponse } from "next/server";
import { startSocraticSession, type TutorChatImage } from "@/lib/gemini";
import { createSession } from "@/lib/initial-state";
import { rateLimit } from "@/lib/rate-limit";
import { sanitizeUserText, signSession, validateProfile } from "@/lib/session-security";
import { masteryStatus } from "@/lib/mastery-engine";
import type { AttachmentRef, ConceptState, LearnerProfile } from "@/lib/types";

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);

function normalizeImageMime(file: File) {
  if (file.type === "image/jpg") return "image/jpeg";
  if (IMAGE_TYPES.has(file.type)) return file.type;
  if (/\.png$/i.test(file.name)) return "image/png";
  if (/\.webp$/i.test(file.name)) return "image/webp";
  if (/\.jpe?g$/i.test(file.name)) return "image/jpeg";
  return "";
}

function displayOnlyAttachments(attachments: AttachmentRef[]) {
  return attachments.map(({ extractedText: _text, ...rest }) => rest);
}

async function parseRequest(request: Request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    const body = await request.json();
    return {
      text: body.text,
      profile: body.profile,
      attachments: [] as AttachmentRef[],
      images: [] as TutorChatImage[],
    };
  }

  const form = await request.formData();
  const text = form.get("text");
  const rawProfile = form.get("profile");
  const profile = typeof rawProfile === "string" && rawProfile ? JSON.parse(rawProfile) : {};
  const rawAttachments = form.get("attachments");
  const metadata = typeof rawAttachments === "string" && rawAttachments
    ? (JSON.parse(rawAttachments) as AttachmentRef[]).slice(0, 8)
    : [];
  const files = form.getAll("images").filter((item): item is File => item instanceof File).slice(0, 8);
  const attachments: AttachmentRef[] = [];
  const images: TutorChatImage[] = [];

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const mimeType = normalizeImageMime(file);
    if (!mimeType) throw Object.assign(new Error("Only JPG, PNG, or WebP images are supported right now."), { status: 415 });
    if (file.size > MAX_IMAGE_BYTES) throw Object.assign(new Error("Images are limited to 10 MB."), { status: 413 });
    const meta = metadata[index];
    const id = typeof meta?.id === "string" ? meta.id.slice(0, 100) : crypto.randomUUID();
    const name = (typeof meta?.name === "string" ? meta.name : file.name).slice(0, 160);
    const previewUrl = typeof meta?.previewUrl === "string" ? meta.previewUrl.slice(0, 1200) : undefined;
    const bytes = Buffer.from(await file.arrayBuffer());
    attachments.push({
      id,
      name,
      mimeType,
      size: file.size,
      kind: "image",
      extractionMethod: "Gemini vision",
      previewUrl,
    });
    images.push({ id, name, mimeType, data: bytes.toString("base64") });
  }

  return { text, profile, attachments, images };
}

function publicError(message: string, detail: string, status = 500) {
  const body: Record<string, string> = { error: message };
  if (process.env.NODE_ENV !== "production") body.detail = detail;
  return NextResponse.json(body, { status });
}

export async function POST(request: Request) {
  try {
    const allowed = rateLimit(request, "session-start", 30, 15 * 60 * 1000);
    if (!allowed.ok) return NextResponse.json({ error: "Too many new sessions. Please wait a few minutes and try again." }, { status: 429 });

    const parsed = await parseRequest(request);
    const language = "en" as const;
    const profile: LearnerProfile = validateProfile(parsed.profile) ?? {
      displayName: "",
      language,
      academicStage: "",
      courseProgramme: "",
      curriculum: "",
      goals: "",
      detailPreference: "balanced",
      pacePreference: "balanced",
      accessibility: "",
      interests: "",
      ageRange: "",
    };
    const text = sanitizeUserText(parsed.text, 9000);
    if (!text && !parsed.images.length) {
      return NextResponse.json({ error: "Write a problem or attach an image." }, { status: 400 });
    }

    const detected = await startSocraticSession({ text, profile, attachments: parsed.attachments, images: parsed.images });
    const concepts: ConceptState[] = detected.concepts.map((concept) => ({
      id: concept.id,
      label: concept.label,
      parentId: concept.parentId || undefined,
      mastery: 0,
      initialMastery: 0,
      status: masteryStatus(0),
      evidence: [],
      confidence: 0.08,
      evidenceCount: 0,
    }));

    const session = createSession({
      subject: detected.subject,
      topic: detected.topic,
      level: detected.level,
      objective: detected.objective,
      language,
      problem: detected.normalizedProblem,
      learningMode: "solve-with-me",
      profile: { ...profile, language },
      attachments: parsed.attachments,
      concepts,
      opening: detected.openingQuestion,
      pedagogicalSummary: "SocraticMap initialized the problem and concept map. The map will update from the learner's reasoning.",
    });

    session.messages = [
      {
        id: crypto.randomUUID(),
        role: "student",
        content: (text || "I attached an image. Help me reason through it.").slice(0, 5000),
        createdAt: session.startedAt,
        attachments: displayOnlyAttachments(parsed.attachments),
      },
      ...session.messages,
    ];

    return NextResponse.json({ session, signature: signSession(session), telemetry: detected.telemetry });
  } catch (error) {
    console.error("Session start failed", error);
    const status = Number((error as any)?.status) || 503;
    return publicError(
      "Gemini could not start the session. Please check the API key/quota and try again.",
      error instanceof Error ? error.message : "Unknown Gemini error",
      status,
    );
  }
}
