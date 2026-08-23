# SocraticMap v6.3 - Hackathon Build

**An adaptive AI tutor that understands text, documents, screenshots, photos, and diagrams, then builds a live evidence-based Knowledge Map while the learner reasons.**

This build is tuned for the Prometheus August AI Challenge. The product UI is English-only and has one experience: real AI tutoring. There is no user-facing guided demo mode.

## Core Idea

Most AI tutoring demos give the student an answer. SocraticMap instead builds a hidden reference model of the task, observes what the learner actually demonstrates, and uses that evidence to decide whether to ask, hint, scaffold, or briefly teach.

The right panel is not decoration. It shows:

- session stage;
- active reasoning route;
- verified discoveries;
- concept-level Knowledge Map evidence;
- latest misconception and intervention trace.

## Provider Architecture

Gemini is the primary provider.

```text
SocraticMap
  -> AI provider selector
      -> GeminiProvider (primary)
      -> GroqProvider (optional fallback / benchmark)
      -> provider-unavailable state preservation
```

Default production provider:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.7-flash
```

Optional fallback / benchmark provider:

```env
GROQ_API_KEY=...
GROQ_MODEL=openai/gpt-oss-120b
GROQ_TUTOR_MODEL=openai/gpt-oss-20b
```

API keys are server-only. Never put provider keys in `NEXT_PUBLIC_*`, never log them, and never commit `.env.local`.

## Learning Lifecycle

1. **Orientation** - Gemini privately analyzes the task and opens contextually.
2. **Working route** - the learner's reasoning selects/adapts a strategy.
3. **Evidence updates** - the map changes only from observed learner reasoning.
4. **Original task complete** - the solving flow stops once completion criteria are met.
5. **Optional deeper review** - clearly separated from the original task.

The learner never has to rediscover a verified result unless later evidence invalidates it.

## Multimodal Pipeline

Documents are parsed locally when practical:

- PDF -> `pdf-parse`
- DOCX -> Office XML via JSZip
- PPTX -> slide XML via JSZip
- XLSX -> worksheet/shared-string XML via JSZip
- text/code/CSV/Markdown/HTML/XML/YAML/notebooks -> UTF-8 extraction

Images, screenshots, photos, diagrams, handwriting, and scanned PDF pages use the configured AI vision provider. Gemini is used first when available; Groq vision remains optional fallback.

Only extracted study context is stored in signed session state. Large source text is capped and retrieved as relevant chunks so normal turns stay compact.

## Intelligence Architecture

At session start, the provider creates a hidden reference model:

- canonical task;
- subject/topic/task type;
- learner goal;
- authoritative source facts;
- uncertainties;
- private reference solution or rubric;
- valid strategies and ordered route steps;
- step-level success criteria;
- key intermediate facts;
- concept graph;
- common misconceptions;
- completion criteria.

Normal tutor turns use one structured model call. The model returns evaluation, evidence, misconception, verified facts, route recommendation, tutor feedback/question, completion status, and confidence. Deterministic code then updates the signed session, route, evidence ledger, and Knowledge Map.

## Adaptive Assistance

SocraticMap primarily guides through questions, but it is allowed to teach when that is better pedagogy:

- Level 0: explore
- Level 1: probe
- Level 2: hint
- Level 3: scaffold
- Level 4: micro-explanation
- Level 5: concept explanation

The tutor should not dump the full solution or force endless questioning when a concise explanation would help.

## Resource Policy

- Normal turn target: one Gemini call.
- Medium Gemini thinking by default.
- Low thinking for trivial, unambiguous selections.
- High thinking for initial context, visual interpretation, ambiguity, source conflict, complex misconception, or low-confidence escalation.
- The Gemini Developer API receives these as `thinkingBudget` values; the low/medium/high labels stay in app telemetry for readability.
- Remote leakage guard runs only after local risk detection.
- Provider retry storms are disabled.
- If Gemini and Groq are unavailable, SocraticMap preserves state and shows a provider-capacity message instead of pretending to tutor.

The app also includes hackathon-safe limits:

- 10 MB images;
- 25 MB documents;
- up to 8 attachments per message/session payload;
- 60 turns per session;
- bounded prompt and extracted-text sizes;
- gentle in-memory per-IP rate limits for starts, turns, and uploads.

## Run Locally

Requirements: Node.js 22+ and npm.

```bat
copy .env.example .env.local
notepad .env.local
npm install
npm test
npm run build
npm run dev
```

Open `http://localhost:3000`.

## Deployment

This repo is prepared for a public-but-unlisted Vercel deployment. It includes:

- `robots.txt` disallowing crawlers;
- `noindex,nofollow` metadata;
- `X-Robots-Tag: noindex, nofollow` headers.

This is not authentication. Anyone with the URL can use the app.

Required Vercel environment variables:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.7-flash
SOCRATICMAP_SESSION_SECRET=...
```

Optional:

```env
GROQ_API_KEY=...
GROQ_MODEL=openai/gpt-oss-120b
GROQ_TUTOR_MODEL=openai/gpt-oss-20b
```

## Main Files

- `lib/ai-provider.ts` - provider selector and Gemini/Groq fallback policy.
- `lib/gemini.ts` - official `@google/genai` integration, structured JSON, vision, thinking policy, telemetry.
- `lib/groq.ts` - optional GroqCloud provider and shared deterministic route/evidence helpers.
- `lib/prompts.ts` - compact tutoring prompt and source-authority rules.
- `lib/mastery-engine.ts` - deterministic evidence and mastery updates.
- `components/SocraticMapApp.tsx` - one real AI tutoring workspace.
- `components/KnowledgeMap.tsx` - live evidence-based map.
- `app/api/files/upload/route.ts` - local extraction and AI vision.
- `app/api/session/start/route.ts` - hidden reference model construction.
- `app/api/tutor/turn/route.ts` - signed one-call tutoring turns.

## Checks

```bat
npm install
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run bench:latency
npm run eval:live
```

Provider A/B comparison:

```bat
set SOCRATICMAP_GEMINI_URL=https://your-gemini-deployment
set SOCRATICMAP_GROQ_URL=https://your-groq-deployment
npm run eval:providers
```

## Video

The final two-minute judge video script is in `docs/HACKATHON_VIDEO_SCRIPT.md`.
