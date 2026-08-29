import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "./gemini";

export type PdfInput = { name: string; mimeType: string; data: string };

const STUDY_PLAN_SCHEMA = {
  type: "object",
  properties: {
    startDate: { type: "string" },
    endDate: { type: "string" },
    summary: { type: "string" },
    subjects: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          notes: { type: "string" },
          topics: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                complexity: { type: "number" },
              },
              required: ["title", "complexity"],
            },
          },
        },
        required: ["name", "notes", "topics"],
      },
    },
    exams: {
      type: "array",
      items: {
        type: "object",
        properties: {
          subjectName: { type: "string" },
          title: { type: "string" },
          date: { type: "string" },
          topicNames: { type: "array", items: { type: "string" } },
        },
        required: ["subjectName", "title", "date", "topicNames"],
      },
    },
    assignments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          subjectName: { type: "string" },
          title: { type: "string" },
          dueDate: { type: "string" },
          description: { type: "string" },
          estimatedMinutes: { type: "number" },
          reviewMinutes: { type: "number" },
          reminderDaysBefore: { type: "array", items: { type: "number" } },
        },
        required: ["subjectName", "title", "dueDate", "description", "estimatedMinutes", "reviewMinutes", "reminderDaysBefore"],
      },
    },
    availabilityAdjustments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          weekday: { type: "string" },
          level: { type: "number" },
          reason: { type: "string" },
        },
        required: ["weekday", "level", "reason"],
      },
    },
    weekendPreference: { type: "string" },
  },
  required: ["startDate", "endDate", "summary", "subjects", "exams", "assignments", "availabilityAdjustments", "weekendPreference"],
};

const ASSIGNMENT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    subjectName: { type: "string" },
    dueDate: { type: "string" },
    description: { type: "string" },
    deliverables: { type: "array", items: { type: "string" } },
    estimatedMinutes: { type: "number" },
    reviewMinutes: { type: "number" },
    reminderDaysBefore: { type: "array", items: { type: "number" } },
    estimateReason: { type: "string" },
  },
  required: ["title", "subjectName", "dueDate", "description", "deliverables", "estimatedMinutes", "reviewMinutes", "reminderDaysBefore", "estimateReason"],
};

function client() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw Object.assign(new Error("GEMINI_API_KEY is not configured."), { status: 500 });
  return new GoogleGenAI({ apiKey });
}

function cleanJson(text: string) {
  const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(raw);
}

function statusOf(error: unknown) {
  const anyError = error as any;
  const status = Number(anyError?.status ?? anyError?.code ?? anyError?.response?.status ?? anyError?.error?.code);
  if (Number.isFinite(status) && status > 0) return status;
  const message = error instanceof Error ? error.message : String(error || "");
  if (/\b503\b|UNAVAILABLE/i.test(message)) return 503;
  return 500;
}

async function generateJson(prompt: string, schema: object, pdfs: PdfInput[], maxOutputTokens = 2200) {
  const parts: any[] = [{ text: prompt }];
  for (const pdf of pdfs) {
    parts.push({ text: `PDF FILE: ${pdf.name}` });
    parts.push({ inlineData: { mimeType: pdf.mimeType, data: pdf.data } });
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await client().models.generateContent({
        model: GEMINI_MODEL,
        contents: parts,
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: schema,
          maxOutputTokens,
          thinkingConfig: { thinkingLevel: "minimal" },
        },
      } as any);
      const text = typeof response.text === "string" ? response.text : "";
      if (!text.trim()) throw new Error("Gemini returned an empty response.");
      return cleanJson(text);
    } catch (error) {
      lastError = error;
      if (statusOf(error) !== 503 || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 450 * (2 ** attempt)));
    }
  }
  throw Object.assign(new Error(lastError instanceof Error ? lastError.message : "Gemini could not analyze the study plan."), { status: statusOf(lastError) });
}

export async function analyzeSyllabusWithGemini(input: {
  answers: Record<string, unknown>;
  existingSubjects: string[];
  pdfs: PdfInput[];
}) {
  const prompt = `You are the planning assistant inside SocraticMap. Build a useful first draft of a student's study plan from optional PDFs and ONE free-text note.

IMPORTANT OUTPUT RULES:
- Write EVERYTHING in English, even when the source material or user's note is in another language.
- Extract facts from the PDFs and note. Do not invent exam dates, assignment due dates, course dates or syllabus topics.
- If an exact date is unknown, return an empty string. Never fabricate a date.
- A student may name a subject before having its syllabus. Return that subject with topics=[] rather than dropping it.
- Detect subjects, syllabus topics, exams/tests and assignments/deadlines whenever they are explicitly supported.
- For assignments, estimatedMinutes may be 0 when there is not enough information for a useful estimate. If the brief is clear enough, estimate realistic focused work time and review time.
- Deduplicate overlapping subjects/topics and keep titles concise. Keep syllabus topics in the teaching/chapter order shown by the source whenever that order is available.
- For each topic, complexity must be 1, 2 or 3: 1=lighter/introductory, 2=standard, 3=demanding. Infer relative study effort from the scope and academic level; use 2 when uncertain.
- For exam scope, topicNames must only contain topics explicitly stated as included.
- startDate/endDate must be ISO YYYY-MM-DD only when explicitly known, otherwise "".

AVAILABILITY / REAL-LIFE CONSTRAINTS:
- Interpret recurring activities in the free-text note and use them to adjust weekly availability.
- weekday must be one of mon,tue,wed,thu,fri,sat,sun.
- level means 0=unavailable, 1=light, 2=free, 3=very free.
- A normal recurring extracurricular activity (for example "piano every Wednesday" or "football on Tuesday evenings") should usually make that day LIGHTER, not completely unavailable. Prefer level 1 unless the user explicitly says the whole day is unavailable.
- A user saying a day is especially free can justify level 3.
- Only return days that the user's note clearly gives information about. Do not rewrite every weekday.
- weekendPreference must be exactly "keep", "include", or "exclude". Use "keep" unless the user clearly says they do or do not want weekend study.
- The client will recalculate the entire calendar immediately after these adjustments.

STUDENT / CURRENT PLAN CONTEXT:
${JSON.stringify(input.answers, null, 2)}

EXISTING SUBJECT NAMES (avoid duplicates):
${input.existingSubjects.join(", ") || "none"}

Analyze the note and attached PDFs, then return a clean draft. Everything remains editable by the student.`;

  return generateJson(prompt, STUDY_PLAN_SCHEMA, input.pdfs, 3000);
}

export async function analyzeAssignmentWithGemini(input: {
  subjectNames: string[];
  subjectHint: string;
  titleHint: string;
  dueDateHint: string;
  notes: string;
  pdfs: PdfInput[];
}) {
  const prompt = `You are the assignment-planning assistant inside SocraticMap. Analyze the student's assignment brief and estimate a realistic amount of focused student work.

IMPORTANT OUTPUT RULES:
- Write EVERYTHING in English, even if the brief is in another language.
- Extract title, subject, deliverables, requirements and due date when explicitly available.
- Never invent a due date. If it is not stated and the user did not provide it, return "".
- subjectName should best match one of the known subject names when possible.
- estimatedMinutes is a realistic TOTAL focused-work estimate for an average student, including reading/research/drafting/building but excluding final review. Minimum 30, maximum 3000.
- reviewMinutes is a separate final checking/revision estimate, 0 to 360.
- reminderDaysBefore should contain 1 to 4 sensible reminders, such as [7,2] or [14,7,2], adjusted for the task size. Do not include negative values.
- estimateReason must briefly explain what drives the time estimate.
- Be conservative when the PDF is vague: describe uncertainty instead of pretending precision.

KNOWN SUBJECTS:
${input.subjectNames.join(", ") || "none yet"}

USER HINTS:
subject=${input.subjectHint || "not specified"}
title=${input.titleHint || "not specified"}
dueDate=${input.dueDateHint || "not specified"}
notes=${input.notes || "none"}`;

  return generateJson(prompt, ASSIGNMENT_SCHEMA, input.pdfs, 1800);
}
