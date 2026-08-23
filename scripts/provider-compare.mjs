#!/usr/bin/env node

const geminiUrl = process.env.SOCRATICMAP_GEMINI_URL;
const groqUrl = process.env.SOCRATICMAP_GROQ_URL;
const suite = process.env.SOCRATICMAP_EVAL_SUITE || "smoke";

if (!geminiUrl || !groqUrl) {
  console.error("Set SOCRATICMAP_GEMINI_URL and SOCRATICMAP_GROQ_URL to compare two running deployments/dev servers.");
  process.exit(1);
}

async function runEval(label, baseUrl) {
  const { spawn } = await import("node:child_process");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["scripts/live-eval.mjs"], {
      env: {
        ...process.env,
        SOCRATICMAP_BASE_URL: baseUrl,
        SOCRATICMAP_EVAL_SUITE: suite,
        SOCRATICMAP_EVAL_TRANSCRIPT: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => {
      let parsed = null;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        // Keep raw output for debugging.
      }
      resolve({ label, baseUrl, code, summary: parsed, stdout, stderr });
    });
  });
}

const results = await Promise.all([
  runEval("Gemini", geminiUrl),
  runEval("GroqCloud", groqUrl),
]);

const compact = results.map((result) => ({
  provider: result.label,
  baseUrl: result.baseUrl,
  exitCode: result.code,
  scenarios: result.summary?.scenarios ?? 0,
  passed: result.summary?.passed ?? 0,
  failed: result.summary?.failed ?? 0,
  criticalFailures: result.summary?.criticalFailures ?? ["eval_output_unavailable"],
  modelCalls: result.summary?.modelCalls ?? 0,
  durationMs: result.summary?.results?.reduce?.((sum, item) => sum + (item.durationMs || 0), 0) ?? 0,
}));

console.log(JSON.stringify({ generatedAt: new Date().toISOString(), suite, results: compact }, null, 2));
if (compact.some((item) => item.failed || item.exitCode)) process.exitCode = 1;
