import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "./gemini";

export type WrittenGrade = {
  score: 0 | 0.5 | 1;
  verdict: "correct" | "partial" | "review";
  feedback: string;
};

const GRADE_SCHEMA = {
  type: "object",
  properties: {
    score: { type: "number", enum: [0, 0.5, 1] },
    verdict: { type: "string", enum: ["correct", "partial", "review"] },
    feedback: { type: "string" },
  },
  required: ["score", "verdict", "feedback"],
};

function client() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw Object.assign(new Error("GEMINI_API_KEY is not configured."), { status: 500 });
  return new GoogleGenAI({ apiKey });
}

function cleanJson(text: string) {
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
}

export async function gradeWrittenQuizAnswer(input: {
  type: "short_answer" | "code_answer";
  prompt: string;
  learnerAnswer: string;
  modelAnswer: string;
  explanation: string;
  codeLanguage?: string;
}): Promise<WrittenGrade> {
  const prompt = `You are grading one learner response in an educational practice app.

Give credit for meaning and reasoning, not wording. For code, judge whether the solution is logically correct for the task; do not require it to match the model solution exactly.

SCORING (use only these exact values):
- 1 = correct or essentially correct. Minor notation/style issues do not matter.
- 0.5 = partially correct: shows meaningful understanding or a substantially correct approach, but has an important omission, mistake, bug, or incomplete conclusion.
- 0 = incorrect, irrelevant, too incomplete to demonstrate the requested understanding, or empty.

Return concise feedback addressed directly to the learner. State what was right and, if needed, the single most important correction. Do not reveal private reasoning. Do not inflate scores.

ITEM TYPE: ${input.type}
${input.codeLanguage ? `LANGUAGE: ${input.codeLanguage}` : ""}
QUESTION:
${input.prompt.slice(0, 2200)}

LEARNER ANSWER:
${input.learnerAnswer.slice(0, 6000)}

MODEL ANSWER / REFERENCE:
${input.modelAnswer.slice(0, 3500)}

REFERENCE EXPLANATION:
${input.explanation.slice(0, 2500)}`;

  const response = await client().models.generateContent({
    model: GEMINI_MODEL,
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: GRADE_SCHEMA,
      maxOutputTokens: 500,
      thinkingConfig: { thinkingLevel: "minimal" },
    },
  } as any);

  const text = typeof response.text === "string" ? response.text : "";
  if (!text.trim()) throw new Error("Gemini returned an empty grade.");
  const parsed = cleanJson(text) as WrittenGrade;
  const score = parsed.score === 1 ? 1 : parsed.score === 0.5 ? 0.5 : 0;
  return {
    score,
    verdict: score === 1 ? "correct" : score === 0.5 ? "partial" : "review",
    feedback: String(parsed.feedback || "").trim().slice(0, 1200) || (score === 1 ? "Correct." : score === 0.5 ? "Partly correct." : "This needs another look."),
  };
}
