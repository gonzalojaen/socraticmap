import {
  GEMINI_MODEL,
  detectLearningContext as detectGeminiLearningContext,
  geminiHealthCheck,
  inspectStudyImage as inspectGeminiStudyImage,
  liveTurn as geminiLiveTurn,
} from "./gemini";
import {
  GROQ_EXPERT_MODEL,
  GROQ_TUTOR_MODEL,
  GROQ_VISION_MODEL,
  detectLearningContext as detectGroqLearningContext,
  groqHealthCheck,
  inspectStudyImage as inspectGroqStudyImage,
  liveTurn as groqLiveTurn,
} from "./groq";
import { providerUnavailableTurn } from "./provider-fallback";
import type { AttachmentRef, LearnerProfile, LearningMode, ProviderCallTelemetry, SessionState } from "./types";

export type AiProviderName = "gemini" | "groq";

export function primaryProvider(): AiProviderName {
  return String(process.env.AI_PROVIDER || "gemini").toLowerCase() === "groq" ? "groq" : "gemini";
}

export function providerLabel(provider = primaryProvider()) {
  return provider === "gemini" ? "Gemini" : "GroqCloud";
}

export function primaryModel(provider = primaryProvider()) {
  return provider === "gemini" ? GEMINI_MODEL : GROQ_EXPERT_MODEL;
}

function providerConfigured(provider: AiProviderName) {
  return provider === "gemini" ? Boolean(process.env.GEMINI_API_KEY) : Boolean(process.env.GROQ_API_KEY);
}

function fallbackProvider(provider: AiProviderName): AiProviderName {
  return provider === "gemini" ? "groq" : "gemini";
}

function isUnavailableResult(result: { telemetry?: { provider?: string } }) {
  return result.telemetry?.provider === "provider-unavailable" || result.telemetry?.provider === "local-fallback";
}

export async function detectLearningContext(input: {
  text: string;
  learningMode: LearningMode;
  profile: LearnerProfile;
  attachments: AttachmentRef[];
}) {
  const first = primaryProvider();
  const second = fallbackProvider(first);
  const errors: string[] = [];

  if (providerConfigured(first)) {
    try {
      return first === "gemini" ? await detectGeminiLearningContext(input) : await detectGroqLearningContext(input);
    } catch (error) {
      errors.push(`${providerLabel(first)} context: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  } else {
    errors.push(`${providerLabel(first)} context: provider not configured`);
  }

  if (providerConfigured(second)) {
    try {
      const detected = second === "gemini" ? await detectGeminiLearningContext(input) : await detectGroqLearningContext(input);
      detected.telemetry = {
        ...detected.telemetry,
        degraded: true,
        errors: [...errors, ...(detected.telemetry?.errors ?? [])],
      } as any;
      return detected;
    } catch (error) {
      errors.push(`${providerLabel(second)} context: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  } else {
    errors.push(`${providerLabel(second)} context: provider not configured`);
  }

  throw new Error(`No capable AI provider is currently available. ${errors.join(" | ")}`);
}

export async function liveTurn(session: SessionState, latestUserMessage: string, currentAttachments: AttachmentRef[] = []) {
  const started = Date.now();
  const first = primaryProvider();
  const second = fallbackProvider(first);
  const errors: string[] = [];
  const calls: ProviderCallTelemetry[] = [];

  if (providerConfigured(first)) {
    try {
      const result = first === "gemini"
        ? await geminiLiveTurn(session, latestUserMessage, currentAttachments)
        : await groqLiveTurn(session, latestUserMessage, currentAttachments);
      if (!isUnavailableResult(result)) return result;
      errors.push(...(result.telemetry.errors ?? [`${providerLabel(first)} unavailable`]));
      calls.push(...(result.telemetry.calls ?? []));
    } catch (error) {
      errors.push(`${providerLabel(first)} turn: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  } else {
    errors.push(`${providerLabel(first)} turn: provider not configured`);
  }

  if (providerConfigured(second)) {
    try {
      const result = second === "gemini"
        ? await geminiLiveTurn(session, latestUserMessage, currentAttachments)
        : await groqLiveTurn(session, latestUserMessage, currentAttachments);
      if (!isUnavailableResult(result)) {
        const fallbackCalls = [...calls, ...(result.telemetry.calls ?? [])];
        return {
          ...result,
          telemetry: {
            ...result.telemetry,
            totalMs: Date.now() - started,
            degraded: true,
            errors: [...errors, ...(result.telemetry.errors ?? [])],
            calls: fallbackCalls,
          },
        };
      }
      errors.push(...(result.telemetry.errors ?? [`${providerLabel(second)} unavailable`]));
      calls.push(...(result.telemetry.calls ?? []));
    } catch (error) {
      errors.push(`${providerLabel(second)} turn: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  } else {
    errors.push(`${providerLabel(second)} turn: provider not configured`);
  }

  return providerUnavailableTurn(session, started, {
    provider: first === "gemini" ? "Gemini" : "GroqCloud",
    model: primaryModel(first),
    errors,
    calls,
    retries: 0,
    reason: "Neither Gemini nor the optional GroqCloud fallback returned a reliable structured tutoring judgment.",
  });
}

export async function inspectStudyImage(dataUrl: string, name: string) {
  const first = primaryProvider();
  const second = fallbackProvider(first);
  const errors: string[] = [];
  if (providerConfigured(first)) {
    try {
      return first === "gemini" ? await inspectGeminiStudyImage(dataUrl, name) : await inspectGroqStudyImage(dataUrl, name);
    } catch (error) {
      errors.push(`${providerLabel(first)} image: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  if (providerConfigured(second)) {
    try {
      return second === "gemini" ? await inspectGeminiStudyImage(dataUrl, name) : await inspectGroqStudyImage(dataUrl, name);
    } catch (error) {
      errors.push(`${providerLabel(second)} image: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  throw new Error(`Image understanding is temporarily unavailable. ${errors.join(" | ") || "No provider is configured."}`);
}

export function hasVisionProvider() {
  return providerConfigured(primaryProvider()) || providerConfigured(fallbackProvider(primaryProvider()));
}

export async function aiHealthCheck() {
  const first = primaryProvider();
  const second = fallbackProvider(first);
  const primary = first === "gemini" ? await geminiHealthCheck() : await groqHealthCheck();
  const fallback = second === "gemini" ? await geminiHealthCheck() : await groqHealthCheck();
  const primaryOk = Boolean(primary.ok);
  const fallbackOk = Boolean(fallback.ok);
  return {
    ok: primaryOk || fallbackOk,
    aiEnabled: primaryOk || fallbackOk,
    provider: providerLabel(first),
    model: primaryModel(first),
    primaryProvider: providerLabel(first),
    primaryModel: primaryModel(first),
    primaryAvailable: primaryOk,
    fallbackProvider: providerLabel(second),
    fallbackModel: second === "gemini" ? GEMINI_MODEL : GROQ_EXPERT_MODEL,
    fallbackAvailable: fallbackOk,
    tutorModel: first === "gemini" ? GEMINI_MODEL : GROQ_TUTOR_MODEL,
    visionModel: first === "gemini" ? GEMINI_MODEL : GROQ_VISION_MODEL,
    error: primaryOk || fallbackOk
      ? undefined
      : [("error" in primary ? primary.error : ""), ("error" in fallback ? fallback.error : "")].filter(Boolean).join(" | ") || "No AI provider is configured.",
  };
}
