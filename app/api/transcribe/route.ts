import { NextResponse } from "next/server";
import { transcribeAudio } from "@/lib/gemini";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const SUPPORTED_AUDIO_PREFIXES = ["audio/webm", "audio/mp4", "audio/mpeg", "audio/wav", "audio/ogg", "audio/aac"];

function isSupportedAudio(mimeType: string) {
  const normalized = mimeType.toLowerCase();
  return SUPPORTED_AUDIO_PREFIXES.some((type) => normalized.startsWith(type));
}

export async function POST(request: Request) {
  const limit = rateLimit(request, "audio-transcription", 20, 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: "Too many transcription requests. Please wait a moment." }, { status: 429 });
  }

  try {
    const form = await request.formData();
    const audio = form.get("audio");
    const languageHint = typeof form.get("language") === "string" ? String(form.get("language")) : "";

    if (!(audio instanceof File)) {
      return NextResponse.json({ error: "No audio recording was received." }, { status: 400 });
    }
    if (!audio.size) {
      return NextResponse.json({ error: "The recording is empty. Please try again." }, { status: 400 });
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: "Voice messages are limited to 12 MB." }, { status: 413 });
    }

    const mimeType = (audio.type || "audio/webm").toLowerCase();
    if (!isSupportedAudio(mimeType)) {
      return NextResponse.json({ error: "This browser produced an unsupported audio format." }, { status: 415 });
    }

    const data = Buffer.from(await audio.arrayBuffer()).toString("base64");
    const result = await transcribeAudio({ mimeType, data, languageHint });

    return NextResponse.json(
      { transcript: result.transcript },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    const message = error instanceof Error ? error.message : "Could not transcribe the recording.";
    return NextResponse.json({ error: message }, { status });
  }
}
