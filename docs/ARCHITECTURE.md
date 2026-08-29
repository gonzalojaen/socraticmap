# SocraticMap architecture — Gemini-only streaming version

## Goal

Keep the original SocraticMap product and visual design while making the AI infrastructure fast, small, and understandable.

## Live turn

```text
React UI
  -> POST /api/tutor/turn
      -> Gemini 3.1 Flash-Lite generateContentStream
          -> chunks forwarded immediately to React
      -> Gemini 3.1 Flash-Lite structured map update
          -> a few concept updates only
      -> signed updated session
  -> UI finalizes chat + Knowledge Map
```

The first call is optimized for perceived latency. The browser receives actual Gemini chunks; the server does not wait for the full answer and then fake a stream.

The second call is optimized for small structured state. It receives the current compact map, the learner's latest response, and the newly generated tutor question, then returns only the concept changes justified by that turn.

## Session start

`POST /api/session/start` sends the user's initial text and optional images to Gemini Flash-Lite. Gemini returns:

- subject;
- topic;
- level;
- objective;
- normalized problem;
- one opening Socratic question;
- 3–5 initial concept nodes.

No learning/mastery is inferred at start.

## Context strategy

The live tutor does not resend the entire session on every call. It receives:

- the original problem;
- current objective;
- a compact summary of up to 10 concept nodes;
- only the last 10 conversation messages;
- current-message images when present.

This keeps latency and token usage predictable.

## No fallback

There is no provider abstraction and no OpenAI/Groq fallback. Transient 503 responses can be retried against the same Gemini model before streaming begins.

If the streamed chat succeeds but map analysis fails, the chat is preserved and the existing map remains unchanged for that turn. That is error recovery, not a model fallback.

## Security

`GEMINI_API_KEY` stays server-side. Browser session state is HMAC-signed before being returned and is validated on the next request.
