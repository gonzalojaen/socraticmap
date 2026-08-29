import { NextResponse } from "next/server";
import { generateQuizWithGemini } from "@/lib/quizzes-ai";
import { normalizeQuizSet, type QuizMode } from "@/lib/quizzes";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const ALLOWED_MODES: QuizMode[] = ["smart", "flashcards", "quick", "challenge", "game", "sprint"];
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const ALLOWED_FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp"]);

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function safeJson(value: string, fallback: unknown) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function normalizeMime(file: File) {
  if (file.type === "image/jpg") return "image/jpeg";
  if (file.type) return file.type;
  if (/\.pdf$/i.test(file.name)) return "application/pdf";
  if (/\.png$/i.test(file.name)) return "image/png";
  if (/\.webp$/i.test(file.name)) return "image/webp";
  return "image/jpeg";
}

function isAllowedFile(file: File) {
  const mime = normalizeMime(file);
  return ALLOWED_FILE_TYPES.has(mime) || /\.(pdf|png|jpe?g|webp)$/i.test(file.name);
}

async function formPayload(request: Request) {
  const form = await request.formData();
  const modeValue = cleanText(form.get("mode"), 30);
  const mode = (ALLOWED_MODES.includes(modeValue as QuizMode) ? modeValue : "smart") as QuizMode;
  const files = form.getAll("files").filter((value): value is File => value instanceof File && value.size > 0).slice(0, 3);
  let totalBytes = 0;
  const attachments: Array<{ name: string; mimeType: string; data: string }> = [];
  for (const file of files) {
    if (!isAllowedFile(file)) throw Object.assign(new Error("Only PDF, PNG, JPG, or WebP study material is supported."), { status: 415 });
    if (file.size > MAX_FILE_BYTES) throw Object.assign(new Error("Each study file must be 12 MB or smaller."), { status: 413 });
    totalBytes += file.size;
    if (totalBytes > MAX_TOTAL_BYTES) throw Object.assign(new Error("Study material is limited to 20 MB in total."), { status: 413 });
    attachments.push({
      name: file.name.slice(0, 180),
      mimeType: normalizeMime(file),
      data: Buffer.from(await file.arrayBuffer()).toString("base64"),
    });
  }
  return {
    request: cleanText(form.get("request"), 1800),
    mode,
    profile: safeJson(cleanText(form.get("profile"), 5000), {}),
    recentLearning: safeJson(cleanText(form.get("recentLearning"), 12000), []),
    studyContext: safeJson(cleanText(form.get("studyContext"), 16000), {}),
    recentQuizPerformance: safeJson(cleanText(form.get("recentQuizPerformance"), 8000), []),
    attachments,
  };
}

async function jsonPayload(request: Request) {
  const body = await request.json();
  const mode = (ALLOWED_MODES.includes(body?.mode) ? body.mode : "smart") as QuizMode;
  return {
    request: cleanText(body?.request, 1800),
    mode,
    profile: body?.profile && typeof body.profile === "object" ? body.profile : {},
    recentLearning: Array.isArray(body?.recentLearning) ? body.recentLearning.slice(0, 4) : [],
    studyContext: body?.studyContext && typeof body.studyContext === "object" ? body.studyContext : {},
    recentQuizPerformance: Array.isArray(body?.recentQuizPerformance) ? body.recentQuizPerformance.slice(0, 4) : [],
    attachments: [] as Array<{ name: string; mimeType: string; data: string }>,
  };
}

export async function POST(request: Request) {
  try {
    const allowed = rateLimit(request, "quiz-generate", 12, 15 * 60 * 1000);
    if (!allowed.ok) return NextResponse.json({ error: "You have generated several practice sets recently. Please wait a moment and try again." }, { status: 429 });

    const contentType = request.headers.get("content-type") || "";
    const input = contentType.includes("multipart/form-data") ? await formPayload(request) : await jsonPayload(request);
    const result = await generateQuizWithGemini({
      request: input.request,
      mode: input.mode,
      profile: input.profile && typeof input.profile === "object" ? input.profile as Record<string, unknown> : {},
      recentLearning: Array.isArray(input.recentLearning) ? input.recentLearning.slice(0, 4) : [],
      studyContext: input.studyContext && typeof input.studyContext === "object" ? input.studyContext : {},
      recentQuizPerformance: Array.isArray(input.recentQuizPerformance) ? input.recentQuizPerformance.slice(0, 4) : [],
      attachments: input.attachments,
    });

    const quiz = normalizeQuizSet({
      ...result,
      id: crypto.randomUUID(),
      mode: input.mode,
      request: input.request,
      createdAt: new Date().toISOString(),
    });
    if (!quiz) return NextResponse.json({ error: "Gemini returned an unusable practice set. Please try again." }, { status: 502 });
    return NextResponse.json({ quiz });
  } catch (error) {
    console.error("Quiz generation failed", error);
    const status = Number((error as any)?.status) || 503;
    return NextResponse.json({ error: status === 503 ? "Gemini is temporarily busy. Your request is safe — please try again in a moment." : (error instanceof Error ? error.message : "Could not generate practice.") }, { status });
  }
}
