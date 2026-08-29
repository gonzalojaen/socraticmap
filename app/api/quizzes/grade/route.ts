import { NextResponse } from "next/server";
import { gradeWrittenQuizAnswer } from "@/lib/quizzes-grading";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 30;

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function POST(request: Request) {
  try {
    const allowed = rateLimit(request, "quiz-grade", 80, 15 * 60 * 1000);
    if (!allowed.ok) return NextResponse.json({ error: "Too many answers were graded recently. Please wait a moment." }, { status: 429 });

    const body = await request.json();
    const type = body?.type === "code_answer" ? "code_answer" : "short_answer";
    const learnerAnswer = clean(body?.learnerAnswer, 6000);
    if (!learnerAnswer) return NextResponse.json({ error: "Write an answer before asking for grading." }, { status: 400 });

    const grade = await gradeWrittenQuizAnswer({
      type,
      prompt: clean(body?.prompt, 2200),
      learnerAnswer,
      modelAnswer: clean(body?.modelAnswer, 3500),
      explanation: clean(body?.explanation, 2500),
      codeLanguage: clean(body?.codeLanguage, 40),
    });
    return NextResponse.json({ grade });
  } catch (error) {
    console.error("Quiz grading failed", error);
    const status = Number((error as any)?.status) || 503;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not grade this answer." }, { status });
  }
}
