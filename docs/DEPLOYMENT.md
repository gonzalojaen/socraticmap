# Deployment

## Environment variables

```env
GEMINI_API_KEY=your_server_side_key
GEMINI_MODEL=gemini-3.1-flash-lite
SOCRATICMAP_SESSION_SECRET=a-long-random-secret
```

Do not prefix the Gemini key with `NEXT_PUBLIC_`.

## Local

```bash
cp .env.example .env.local
npm install
npm run typecheck
npm run dev
```

Open `http://localhost:3000`.

## Vercel

Import the repository, configure the three environment variables above, and deploy as a standard Next.js app.
