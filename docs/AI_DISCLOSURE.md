# AI Disclosure

SocraticMap uses AI providers server-side only. The hackathon build is Gemini-primary through the official `@google/genai` SDK.

## Providers

Primary:

- Google Gemini API
- Default model: `gemini-3.7-flash`
- Configured with `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, and `GEMINI_MODEL`

Optional fallback / benchmark:

- GroqCloud OpenAI-compatible API
- Default expert model: `openai/gpt-oss-120b`
- Default fast tutor model: `openai/gpt-oss-20b`
- Optional vision model: `qwen/qwen3.6-27b`

No API key is sent to browser JavaScript. No API key is logged.

## What AI Does

AI is used for:

- multimodal study-material interpretation;
- hidden reference-model construction at session start;
- structured learner-turn evaluation;
- misconception detection;
- proposed route progression;
- proposed Knowledge Map evidence;
- adaptive tutor feedback/question generation;
- conditional answer-leakage guarding when local heuristics flag risk.

## What Application Code Does

The official learning state is not whatever the model says in prose. SocraticMap code:

- validates session signatures;
- validates payload shape and size;
- preserves canonical source facts;
- blocks learner typos from overwriting original material;
- updates route steps deterministically;
- updates concept mastery only from accepted evidence;
- stores verified learner discoveries;
- detects original-task completion;
- keeps optional deeper review separate.

## Limits

The Knowledge Map is a session-based learning estimate, not a psychometric score. It is intended to show visible evidence of reasoning during the session, with qualitative labels such as No evidence, Emerging, Developing, Solid, and Strong.

If Gemini and Groq are both unavailable, SocraticMap preserves state and displays a temporary provider-capacity message. It does not use a fake scripted tutor as a production fallback.
