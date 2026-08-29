import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "./gemini";
import type { QuizMode, QuizSet } from "./quizzes";

const QUIZ_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    subject: { type: "string" },
    topic: { type: "string" },
    rationale: { type: "string" },
    estimatedMinutes: { type: "number" },
    knowledgeConcepts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          parentLabel: { type: "string" },
        },
        required: ["label", "parentLabel"],
      },
    },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          type: { type: "string" },
          prompt: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          answer: { type: "string" },
          explanation: { type: "string" },
          hint: { type: "string" },
          codeLanguage: { type: "string" },
          pairs: {
            type: "array",
            items: {
              type: "object",
              properties: { left: { type: "string" }, right: { type: "string" } },
              required: ["left", "right"],
            },
          },
        },
        required: ["id", "type", "prompt", "options", "answer", "explanation", "hint", "pairs", "codeLanguage"],
      },
    },
  },
  required: ["title", "subtitle", "subject", "topic", "rationale", "estimatedMinutes", "knowledgeConcepts", "items"],
};

function client() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw Object.assign(new Error("GEMINI_API_KEY is not configured."), { status: 500 });
  return new GoogleGenAI({ apiKey });
}

function cleanJson(text: string) {
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
}

function statusOf(error: unknown) {
  const value = error as any;
  const status = Number(value?.status ?? value?.code ?? value?.response?.status ?? value?.error?.code);
  if (Number.isFinite(status) && status > 0) return status;
  const message = error instanceof Error ? error.message : String(error || "");
  if (/\b503\b|UNAVAILABLE/i.test(message)) return 503;
  return 500;
}

function modeInstructions(mode: QuizMode) {
  if (mode === "flashcards") return "Create exactly 7 flashcard items only. type=flashcard. prompt is the front; answer is the back. Make cards concise and useful for active recall.";
  if (mode === "quick") return "Create exactly 6 fast questions, mostly multiple_choice and true_false, with at most 1 short_answer item.";
  if (mode === "challenge") return "Create exactly 5 open-response tasks that require the learner to write, reason, derive, explain, or solve. Prefer short_answer. If the topic/request is programming, software, algorithms, SQL, HTML/CSS, or coding, use code_answer for most items and set codeLanguage to the most appropriate language. Do not use multiple_choice in this mode.";
  if (mode === "game") return "Create exactly 6 playful but academically useful mini-game items using ONLY matching and ordering: exactly 3 matching items and exactly 3 ordering items. For matching, provide 3 to 6 unique pairs. For ordering, put 3 to 6 steps in the correct order inside options; answer can be empty. In Mini Games mode, if study material is attached, derive the matching pairs or ordering steps directly from what is visible in the material whenever possible. Do not create multiple_choice, true_false, flashcards, written responses, images, maps, graphs, or any other game type in Mini Games mode. Keep prompts short, clear, and satisfying to interact with.";
  if (mode === "sprint") return "Create exactly 8 very short rapid-fire items using only multiple_choice and true_false. Questions must be answerable quickly, increase gently in difficulty, and avoid long calculations or long reading.";
  return "Create exactly 7 items using a varied concise mix among multiple_choice, true_false, flashcard, short_answer and matching. If the learner is practising programming and an item requires writing code, code_answer is allowed.";
}

type QuizAttachment = { name: string; mimeType: string; data: string };

export async function generateQuizWithGemini(input: {
  request: string;
  mode: QuizMode;
  profile: Record<string, unknown>;
  recentLearning: unknown[];
  studyContext: unknown;
  recentQuizPerformance: unknown[];
  attachments?: QuizAttachment[];
}): Promise<Omit<QuizSet, "id" | "mode" | "request" | "createdAt">> {
  const prompt = `You are the high-quality practice generator inside SocraticMap.

Create a concise, high-quality interactive practice set. Prioritise speed and clarity over elaborate wording.

LANGUAGE AND MATH:
- Write EVERYTHING visible to the learner in English.
- Use LaTeX delimiters \\( ... \\) for inline mathematics and \\[ ... \\] only for genuinely standalone, multi-line, or large equations.
- Keep ordinary formulas inline with the surrounding sentence whenever readable; do not put every formula on its own line.
- Never use bare TeX commands outside delimiters.

KNOWLEDGE MAP OUTPUT:
- subject must be the broad academic branch that should appear in the learner's long-term Knowledge Map. Examples: German, History, Biology, Mathematics, Geography, Japanese, Computer Science. Never use "General" if the request/material clearly belongs to a subject.
- topic must be the main practice topic inside that subject, concise enough to become a map node.
- knowledgeConcepts must contain 2 to 8 concise concepts actually trained by this set. These become Knowledge Map nodes. Use parentLabel to express useful hierarchy when one concept belongs under another; otherwise use the main topic as parentLabel. Do not add filler concepts.
- If the learner asks for a new language or subject, preserve that subject as a new top-level branch (for example German, Italian, Japanese, History).

PEDAGOGICAL RULES:
- Test understanding, retrieval and transfer, not only memorisation.
- Use the learner's real recent topics when context supports them. Do not invent course facts that are not provided.
- If recent evidence shows weak or partial understanding, target that gap without announcing a judgemental label.
- If the learner has strong evidence, use more transfer/application questions.
- If the request is custom, follow it even when it differs from recent history.
- If PDF/image study material is attached, ground the practice in that material. Prefer what is actually visible/provided over generic facts. Never claim the attachment says something it does not.
- Turn attached notes/slides/screenshots into active recall and application, not transcription questions.
- When the attached material is an image or screenshot, inspect what is visually present and infer the most useful study angle.
- If it is a map, ask about places, countries, regions, borders, capitals, or locations that are actually visible.
- If it is a biology/anatomy/genetics diagram, ask about the labelled or visible structures, parts, and functions.
- If it contains arrows, numbered callouts, labels, or pointers, convert those into identification or naming questions.
- If it is a chart, graph, or worked example, ask about interpretation, meaning, method, or the next step — not just copying what is shown.
- Every item needs a concise explanation teaching why the answer is right.
- Hints should nudge, not reveal the full answer.
- For multiple_choice, provide exactly 4 plausible options and put the exact correct option text in answer.
- For true_false, options must be ["True", "False"] and answer must be exactly one of those.
- For flashcard, options=[] and pairs=[]; prompt is the front, answer is the back.
- For short_answer, options=[] and pairs=[]; answer should be a concise expected answer or worked result; codeLanguage="".
- For code_answer, options=[] and pairs=[]; prompt must ask the learner to write or modify code, answer must contain a clean model solution, explanation should explain the important choices, and codeLanguage should be a short language label such as python, javascript, sql, html, css, java, c, cpp, or pseudocode.
- For matching, provide 3 to 6 unique pairs; options=[]; answer can be an empty string; codeLanguage="". Avoid ambiguous pairs.
- For ordering, provide 3 to 6 unique steps in options in the CORRECT order; pairs=[]; answer can be empty; codeLanguage="". The prompt must ask the learner to arrange a process, proof, chronology, algorithm, workflow, or causal sequence.
- IDs must be q1, q2, q3... in order.

FORMAT REQUEST:
${modeInstructions(input.mode)}

LEARNER REQUEST:
${input.request || "Use my recent learning and choose the most useful practice."}

LEARNER PROFILE:
${JSON.stringify(input.profile).slice(0, 1500)}

RECENT SOCRATIC LEARNING EVIDENCE:
${JSON.stringify(input.recentLearning).slice(0, 4500)}

STUDY PLAN CONTEXT:
${JSON.stringify(input.studyContext).slice(0, 4500)}

RECENT QUIZ PERFORMANCE:
${JSON.stringify(input.recentQuizPerformance).slice(0, 1800)}

ATTACHED MATERIAL (FILES OR SCREENSHOTS):
${input.attachments?.length ? input.attachments.map((attachment) => attachment.name).join(", ") : "None"}

Return only the structured quiz.`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const parts: any[] = [{ text: prompt }];
      for (const attachment of input.attachments || []) {
        parts.push({ text: `STUDY MATERIAL FILE: ${attachment.name}` });
        parts.push({ inlineData: { mimeType: attachment.mimeType, data: attachment.data } });
      }
      const response = await client().models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts }],
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: QUIZ_SCHEMA,
          maxOutputTokens: 3000,
          thinkingConfig: { thinkingLevel: "minimal" },
        },
      } as any);
      const text = typeof response.text === "string" ? response.text : "";
      if (!text.trim()) throw new Error("Gemini returned an empty quiz.");
      return cleanJson(text);
    } catch (error) {
      lastError = error;
      if (statusOf(error) !== 503 || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 350 * (2 ** attempt)));
    }
  }
  throw Object.assign(new Error(lastError instanceof Error ? lastError.message : "Gemini could not generate the quiz."), { status: statusOf(lastError) });
}
