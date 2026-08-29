import { NextResponse } from "next/server";
import { analyzeAssignmentWithGemini, analyzeSyllabusWithGemini, type PdfInput } from "@/lib/study-plan-ai";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_PDFS = 5;
const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;

function isPdf(file: File) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

async function pdfInputs(files: File[]) {
  if (files.length > MAX_PDFS) throw Object.assign(new Error(`Attach at most ${MAX_PDFS} PDFs at a time.`), { status: 400 });
  let total = 0;
  const result: PdfInput[] = [];
  for (const file of files) {
    if (!isPdf(file)) throw Object.assign(new Error("Study Plan AI accepts PDF files only."), { status: 415 });
    if (!file.size) continue;
    if (file.size > MAX_PDF_BYTES) throw Object.assign(new Error(`${file.name} is larger than 8 MB.`), { status: 413 });
    total += file.size;
    if (total > MAX_TOTAL_BYTES) throw Object.assign(new Error("The selected PDFs are larger than 24 MB in total."), { status: 413 });
    result.push({ name: file.name.slice(0, 180), mimeType: "application/pdf", data: Buffer.from(await file.arrayBuffer()).toString("base64") });
  }
  return result;
}

function parseJsonField(form: FormData, key: string) {
  const raw = form.get(key);
  if (typeof raw !== "string" || !raw.trim()) return {};
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error(`Invalid ${key} payload.`), { status: 400 }); }
}

export async function POST(request: Request) {
  const limited = rateLimit(request, "study-plan-ai", 18, 60_000);
  if (!limited.ok) return NextResponse.json({ error: "Too many planning requests. Please wait a moment." }, { status: 429 });

  try {
    const form = await request.formData();
    const action = String(form.get("action") || "");
    const files = form.getAll("files").filter((item): item is File => item instanceof File);
    const pdfs = await pdfInputs(files);

    if (action === "syllabus") {
      const answers = parseJsonField(form, "answers");
      const existingSubjects = parseJsonField(form, "existingSubjects");
      const result = await analyzeSyllabusWithGemini({
        answers: answers && typeof answers === "object" ? answers : {},
        existingSubjects: Array.isArray(existingSubjects) ? existingSubjects.map(String).slice(0, 30) : [],
        pdfs,
      });
      return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "assignment") {
      const context = parseJsonField(form, "context") as any;
      const result = await analyzeAssignmentWithGemini({
        subjectNames: Array.isArray(context.subjectNames) ? context.subjectNames.map(String).slice(0, 30) : [],
        subjectHint: String(context.subjectHint || "").slice(0, 120),
        titleHint: String(context.titleHint || "").slice(0, 180),
        dueDateHint: String(context.dueDateHint || "").slice(0, 20),
        notes: String(context.notes || "").slice(0, 4000),
        pdfs,
      });
      return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({ error: "Unknown Study Plan AI action." }, { status: 400 });
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    const message = error instanceof Error ? error.message : "Study Plan AI request failed.";
    return NextResponse.json({ error: message }, { status });
  }
}
