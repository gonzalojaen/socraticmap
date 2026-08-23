# SocraticMap Architecture

## Principle

SocraticMap separates three things ordinary AI tutors often collapse into one prompt:

1. **Canonical task state** - what the original problem/material actually says.
2. **Reasoning route** - which valid strategy is being followed and which ordered step is active.
3. **Knowledge evidence** - what the learner has actually demonstrated about each concept.

The provider proposes structured judgments. Deterministic application logic advances the route and changes the Knowledge Map only from accepted evidence.

## Provider Layer

`lib/ai-provider.ts` selects the runtime provider:

```text
Gemini primary
  -> GroqCloud optional fallback
  -> provider-unavailable state preservation
```

Gemini uses the official `@google/genai` SDK. GroqCloud remains in the codebase for resilience and A/B benchmarking.

Normal turns are one structured provider call. Additional calls happen only for:

- high-confidence repair/escalation when the first judgment is low confidence and budget remains;
- a leakage guard after local heuristics flag risk;
- fallback to the optional provider when the primary provider fails.

## Session Start

`POST /api/session/start`

The learner supplies free-form text and optional attached material. Documents are parsed locally where practical. Images, screenshots, photos, diagrams, handwriting, and scanned PDF pages are interpreted with the configured AI vision provider.

Gemini then creates a hidden reference model:

- subject, topic, likely level, and objective;
- normalized canonical task;
- stable source facts and uncertainties;
- private reference solution or evaluation rubric;
- 4-8 traceable concepts;
- 1-3 valid reasoning strategies;
- 2-7 ordered steps per strategy;
- step-level success criteria;
- common misconceptions;
- completion criteria;
- contextual opening question.

No initial mastery is inferred from the source.

## Turn Path

`POST /api/tutor/turn`

1. Validate payload and verify HMAC signature.
2. Append the learner message server-side.
3. Retrieve relevant source excerpts.
4. Send a compact prompt: canonical task, active route, success criteria, verified facts, recent conversation, source excerpt, and latest learner response.
5. Gemini returns one structured judgment: correctness, evidence, misconception, verified facts, source conflict, route recommendation, completion status, tutor message, and confidence.
6. The server rejects source conflicts for route/mastery progress.
7. The server advances the route only after accepted step evidence.
8. The evidence engine updates concepts.
9. Repetition and answer-leakage checks run.
10. The updated route, Knowledge Map, messages, and session are signed and returned atomically.

## Why The Route Matters

Conversation history alone is not reliable pedagogical memory. A model can read that the learner previously found `x = 2` and still accidentally ask them to choose a method again. The explicit route prevents that:

```text
Choose elimination           ✓
Recognize cancellation       ✓
Derive x = 2                 ✓
Substitute into original     -> active
Solve y and verify           ○
```

Verified learner facts are stored separately and reused in later turns.

## Source Authority

Original uploaded material is authoritative. If a learner typo conflicts with the source, the provider marks `sourceConflict=true`; deterministic code then blocks route progress and avoids mastery updates.

## Knowledge Map Synchronization

Each route step declares which concepts it can provide evidence for. A concept moves only when the learner provides evidence. If a provider verifies a route step but omits concept assessments, the server conservatively maps evidence only to concepts linked to that step.

The UI shows qualitative labels prominently:

- No evidence
- Emerging
- Developing
- Solid
- Strong

Percentages are secondary session-based estimates.

## Reliability Policy

Normal turn target: one Gemini call.

- Schema/400 errors: no same-request retry.
- 429 with retry-after over 2 seconds: fail fast or fallback provider.
- Network/5xx/timeout: one short retry maximum.
- If all capable providers fail: preserve state and show a provider-capacity message.

SocraticMap does not use a fake scripted tutor as a production fallback.
