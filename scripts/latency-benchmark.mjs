#!/usr/bin/env node

const baseUrl = process.env.SOCRATICMAP_BASE_URL || "http://127.0.0.1:3000";
const reps = Number(process.env.SOCRATICMAP_BENCH_REPS || 1);
const turnDelayMs = Number(process.env.SOCRATICMAP_BENCH_TURN_DELAY_MS || 15_000);

const scenario = {
  id: "simultaneous-equations-text",
  prompt: "Solve x + y = 1 and x - y = 3 with me. I need x and y.",
  turns: [
    "I need to find x and y.",
    "I choose elimination.",
    "Adding them cancels y.",
    "2x = 4, so x = 2.",
    "Substitute x = 2 into x + y = 1.",
    "Then y = -1, and both original equations check.",
  ],
};

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

function summarize(values) {
  return {
    count: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: values.length ? Math.max(...values) : 0,
  };
}

async function postJson(path, body) {
  const started = Date.now();
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${path} HTTP ${response.status}: ${payload.detail || payload.error || "unknown error"}`);
  }
  return { payload, durationMs: Date.now() - started };
}

function callStats(calls) {
  const inputTokens = calls.reduce((sum, call) => sum + (call.inputTokens ?? call.promptTokenEstimate ?? 0), 0);
  const cachedTokens = calls.reduce((sum, call) => sum + (call.cachedTokens ?? 0), 0);
  const outputTokens = calls.reduce((sum, call) => sum + (call.completionTokens ?? 0), 0);
  const retries = Math.max(0, ...calls.map((call) => call.retryNumber ?? 0));
  const escalated = calls.some((call) => /120b/.test(call.model) && /expert/.test(call.operation));
  return {
    calls: calls.length,
    inputTokens,
    cachedTokens,
    cacheHitRatio: inputTokens ? cachedTokens / inputTokens : 0,
    outputTokens,
    retries,
    escalated,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runOnce(runIndex) {
  const start = await postJson("/api/session/start", {
    mode: "live",
    text: scenario.prompt,
    language: "en",
    learningMode: "solve-with-me",
    profile: { language: "en", detailPreference: "balanced", pacePreference: "balanced" },
    attachments: [],
  });

  let session = start.payload.session;
  let signature = start.payload.signature;
  const measurements = [{
    operation: "session-start",
    durationMs: start.durationMs,
    degraded: Boolean(start.payload.telemetry?.degraded),
    ...callStats(start.payload.telemetry?.calls || []),
  }];

  for (const latestUserMessage of scenario.turns) {
    const turn = await postJson("/api/tutor/turn", { session, signature, latestUserMessage, attachments: [] });
    session = turn.payload.session;
    signature = turn.payload.signature;
    measurements.push({
      operation: "normal-turn",
      durationMs: turn.durationMs,
      degraded: Boolean(turn.payload.result?.telemetry?.degraded || ["local-fallback", "provider-unavailable"].includes(turn.payload.result?.telemetry?.provider)),
      ...callStats(turn.payload.result?.telemetry?.calls || []),
    });
    if (session.completed) break;
    if (turnDelayMs > 0) await sleep(turnDelayMs);
  }

  return {
    runIndex,
    completed: Boolean(session.completed),
    measurements,
  };
}

async function main() {
  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  if (!health.aiEnabled) throw new Error(`No AI provider is enabled: ${health.error || "health failed"}`);

  const runs = [];
  for (let index = 0; index < reps; index += 1) runs.push(await runOnce(index + 1));
  const measurements = runs.flatMap((run) => run.measurements);
  const starts = measurements.filter((item) => item.operation === "session-start");
  const turns = measurements.filter((item) => item.operation === "normal-turn");
  const totalCalls = measurements.reduce((sum, item) => sum + item.calls, 0);
  const normalTurnCalls = turns.reduce((sum, item) => sum + item.calls, 0);
  const totalRetries = measurements.reduce((sum, item) => sum + item.retries, 0);
  const totalInput = measurements.reduce((sum, item) => sum + item.inputTokens, 0);
  const totalCached = measurements.reduce((sum, item) => sum + item.cachedTokens, 0);
  const totalOutput = measurements.reduce((sum, item) => sum + item.outputTokens, 0);

  const summary = {
    baseUrl,
    generatedAt: new Date().toISOString(),
    reps,
    turnDelayMs,
    completedRuns: runs.filter((run) => run.completed).length,
    sessionStartMs: summarize(starts.map((item) => item.durationMs)),
    normalTurnMs: summarize(turns.map((item) => item.durationMs)),
    totalCalls,
    avgCallsPerNormalTurn: turns.length ? normalTurnCalls / turns.length : 0,
    retryRate: totalCalls ? totalRetries / totalCalls : 0,
    degradedRate: measurements.length ? measurements.filter((item) => item.degraded).length / measurements.length : 0,
    escalationRate: turns.length ? turns.filter((item) => item.escalated).length / turns.length : 0,
    inputTokens: totalInput,
    cachedTokens: totalCached,
    cacheHitRatio: totalInput ? totalCached / totalInput : 0,
    outputTokens: totalOutput,
    runs,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (summary.normalTurnMs.p95 > 10_000) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
