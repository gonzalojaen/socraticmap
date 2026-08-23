# Deployment

SocraticMap is prepared for a public-but-unlisted Vercel deployment.

## Required Environment Variables

Set these in Vercel Project Settings -> Environment Variables:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.7-flash
SOCRATICMAP_SESSION_SECRET=...
```

Optional fallback / benchmark:

```env
GROQ_API_KEY=...
GROQ_MODEL=openai/gpt-oss-120b
GROQ_TUTOR_MODEL=openai/gpt-oss-20b
GROQ_GUARD_MODEL=openai/gpt-oss-20b
GROQ_VISION_MODEL=qwen/qwen3.6-27b
```

Do not prefix secrets with `NEXT_PUBLIC_`.

## Unlisted Sharing

The app intentionally does not require judge login or a judge code. Anyone with the URL can use it.

Discovery reduction is included:

- metadata robots: `noindex`, `nofollow`;
- `/robots.txt` disallows all crawlers;
- `X-Robots-Tag: noindex, nofollow` header.

This is not cryptographic privacy.

## Deploy

If Vercel CLI is authenticated:

```bat
vercel --prod
```

Redeploy after a change:

```bat
vercel --prod
```

Inspect logs:

```bat
vercel logs
```

Inspect a specific deployment:

```bat
vercel inspect <deployment-url>
```

## Pre-Deploy Checks

```bat
npm install
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Then run live checks against the deployed URL:

```bat
set SOCRATICMAP_BASE_URL=https://your-vercel-url
npm run bench:latency
npm run eval:live
```
