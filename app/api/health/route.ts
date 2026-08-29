import { NextResponse } from "next/server";
import { GEMINI_MODEL } from "@/lib/gemini";

export const runtime = "nodejs";

export async function GET() {
  const aiEnabled = Boolean(process.env.GEMINI_API_KEY);
  return NextResponse.json({
    ok: aiEnabled,
    aiEnabled,
    provider: "Gemini",
    model: GEMINI_MODEL,
    tutorModel: GEMINI_MODEL,
    visionModel: GEMINI_MODEL,
    error: aiEnabled ? undefined : "GEMINI_API_KEY is not configured for this deployment.",
  });
}
