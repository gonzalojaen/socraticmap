# SocraticMap — global Knowledge Map

This build keeps the fast Gemini tutor, Google/Firebase accounts, voice transcription, LaTeX and the calendar-first Study Plan, while turning **Knowledge map** into a real cross-session learner model. **Quizzes remains a reserved feature space.**

## Global Knowledge Map

The small map in the chat sidebar still represents the **current session**. The main `Knowledge map` navigation item is now the learner's **global map across sessions**.

It is a radial mind map with:

- a brain hub in the centre;
- subjects as first-level branches;
- important concepts as graph nodes;
- syllabus chapters from Study Plan, including chapters not studied yet;
- ordinal chapter numbers when a Study Plan syllabus exists;
- concept relationships captured from Socratic sessions;
- filters for Strong / In progress / To study;
- subject focus and concept search;
- a concept detail panel with accumulated mastery, confidence, evidence count, session count and latest meaningful evidence.

The map stores concept-level signals, not every question or answer.

### Knowledge states

- **To study** — the concept exists in Study Plan but has not yet received learner evidence.
- **Seen** — the concept appeared in a learning session but direct evidence is still limited.
- **Emerging / Developing** — evidence exists but understanding is still being built.
- **Strong / Mastered** — repeated evidence supports a stronger estimate.

If a subject exists in Study Plan but has no syllabus yet, the subject branch is still shown as `Syllabus not mapped yet`. No fake topics are invented.

## Persistence architecture

Guest learners use:

`localStorage -> socraticmap-guest-knowledge-map-v1`

Signed-in learners use:

`users/{uid}/knowledgeMap/main`

Each session updates the same global concept nodes instead of storing a second transcript. A concept keeps compact per-session observations so repeated sessions can improve the accumulated estimate without duplicating the concept.

Study Plan also updates the global map whenever subjects/topics change. This means a syllabus topic can exist in the map before it is studied and later receive evidence from chat sessions.

The Gemini API key remains server-side. Knowledge Map persistence does not require a new secret or service account.

### Important Firestore update

Publish the included `firestore.rules` again. This build adds the private per-user path:

`users/{uid}/knowledgeMap/{mapId}`

The rule uses the same owner-only UID check as chats, profile and Study Plan.

## Study Plan

The priority/high-stakes controls have been removed. Planning reacts to syllabus size, topic complexity, exams, assignments, deadlines, weekly availability, blocked dates and missed work.

Study Plan still includes:

- Month / Week calendar views;
- ordinal syllabus chapters (`Chapter 1`, `Chapter 2`, ...);
- independent exam scope selection (for example chapters 1, 2, 5 and 6);
- Light / Standard / Demanding chapter complexity;
- adaptive Weekly pattern;
- AI PDF import;
- assignment effort estimation;
- Done / Missed tracking and catch-up blocks.

## Run locally

```powershell
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

## Environment variables

```env
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.1-flash-lite
SOCRATICMAP_SESSION_SECRET=...

NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=...
NEXT_PUBLIC_FIREBASE_PROJECT_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=...
```

No new environment variables are required for Knowledge Map.

## Validation

The TypeScript project was checked with `tsc --noEmit`. The validation environment did not contain the Firebase package used by the delivered project, so temporary Firebase type declarations were used only during validation and removed before packaging. Run `npm install` locally to install the real Firebase SDK and runtime dependencies.

## Knowledge Map refinement

The global Knowledge Map is always shown as one complete graph. Search is a locator (it highlights and centres matches without filtering), concept states use high-contrast visual categories, and subject aliases such as `Math`, `Maths`, and `Mathematics` are consolidated into the same branch. Parent/child concept relationships are laid out by depth so sibling concepts stay on the same level.

Knowledge Map memory is intentionally durable: deleting a chat transcript no longer deletes the distilled concept-level knowledge already accumulated from that session.
