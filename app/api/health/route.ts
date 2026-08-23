import { NextResponse } from "next/server";

export const runtime = "nodejs";

function primaryProvider() {
  return String(process.env.AI_PROVIDER || "gemini").toLowerCase() === "groq" ? "groq" : "gemini";
}

function providerLabel(provider: "gemini" | "groq") {
  return provider === "gemini" ? "Gemini" : "GroqCloud";
}

function providerModel(provider: "gemini" | "groq") {
  return provider === "gemini"
    ? process.env.GEMINI_MODEL || "gemini-3.7-flash"
    : process.env.GROQ_EXPERT_MODEL || process.env.GROQ_MODEL || "openai/gpt-oss-120b";
}

function providerConfigured(provider: "gemini" | "groq") {
  return provider === "gemini" ? Boolean(process.env.GEMINI_API_KEY) : Boolean(process.env.GROQ_API_KEY);
}

export async function GET() {
  const first = primaryProvider();
  const second = first === "gemini" ? "groq" : "gemini";
  const primaryAvailable = providerConfigured(first);
  const fallbackAvailable = providerConfigured(second);
  const aiEnabled = primaryAvailable || fallbackAvailable;

  return NextResponse.json({
    ok: aiEnabled,
    aiEnabled,
    provider: providerLabel(first),
    model: providerModel(first),
    primaryProvider: providerLabel(first),
    primaryModel: providerModel(first),
    primaryAvailable,
    fallbackProvider: providerLabel(second),
    fallbackModel: providerModel(second),
    fallbackAvailable,
    tutorModel: first === "gemini" ? providerModel("gemini") : process.env.GROQ_TUTOR_MODEL || process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b",
    visionModel: first === "gemini" ? providerModel("gemini") : process.env.GROQ_VISION_MODEL || "qwen/qwen3.6-27b",
    error: aiEnabled ? undefined : "AI service is not configured for this deployment.",
  });
}
