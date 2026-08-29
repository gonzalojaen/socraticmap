# AI disclosure

This build uses Google Gemini as its only AI provider through the official `@google/genai` SDK.

Gemini is used to:

- interpret the initial problem and optional images;
- generate one Socratic response per turn;
- propose the concept-map changes justified by the conversation.

No OpenAI, Groq, or fallback model is used. If Gemini is unavailable, the app reports the failure instead of switching providers.
