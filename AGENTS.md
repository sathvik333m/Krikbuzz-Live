# KRIKBUZZ LIVE — MASTER ENGINEERING INSTRUCTIONS

You are the senior full-stack engineer and UI/UX designer responsible for building Krikbuzz Live.

## Project objective

Build a production-oriented, real-time cricket match centre with AI-powered commentary, predictions, fan chat and match intelligence.

The original problem statement and required API contract are the source of truth. Do not remove, rename or alter required endpoints, request fields, response fields or WebSocket behaviour.

## Technology stack

Frontend:
- React + Vite + TypeScript
- Tailwind CSS
- Zustand
- TanStack Query
- React Router
- Lucide React icons

Backend:
- Node.js + Express + TypeScript
- Native WebSocket implementation using `ws`
- Zod validation
- JWT authentication
- bcrypt password hashing

Data:
- PostgreSQL
- Prisma ORM
- Redis for Pub/Sub, caching and distributed rate limiting

AI:
- Gemini API
- Separate AI services for commentary, question answering and moderation

Testing:
- Vitest
- Supertest
- Playwright for frontend end-to-end testing
- k6 for performance testing

Infrastructure:
- Docker Compose
- Render deployment

## Architectural principles

1. Use a modular monolith architecture.
2. Keep frontend and backend independently organized.
3. Maintain strict TypeScript typing.
4. Keep controllers thin and business logic in services.
5. Separate cricket scoring, ball simulation, AI processing and WebSocket broadcasting.
6. Use PostgreSQL as the source of truth.
7. Persist balls before broadcasting them.
8. Use database transactions and constraints for concurrency-sensitive operations.
9. AI must never block the live match feed.
10. Never use AI-generated values for factual score calculations.
11. Keep secrets in environment variables.
12. Do not introduce unnecessary dependencies or microservices.

## Frontend quality requirements

The frontend is a major part of the project, not an afterthought.

Create a distinctive, premium cricket product with:
- Mobile-first responsive design.
- A recognizable brand identity for Krikbuzz Live.
- Carefully designed typography and color tokens.
- Excellent visual hierarchy.
- Consistent spacing and component sizing.
- Beautiful scoreboard and match centre.
- Smooth but restrained animations.
- Proper loading, empty, error and offline states.
- Accessible interactions.
- Dark and light theme support.
- No generic AI-generated dashboard appearance.
- No excessive gradients, glassmorphism or decorative elements without purpose.

The scoreboard and match experience must receive the highest visual priority.

## Development rules

For every phase:

1. Inspect the existing repository before changing files.
2. Read previous architecture and implementation documents.
3. Implement only the requested phase.
4. Do not overwrite working functionality.
5. Do not create fake implementations to claim completion.
6. Write relevant tests.
7. Run the tests and fix failures.
8. Run TypeScript checks, lint and production builds.
9. Update relevant documentation.
10. Report all files created and modified.
11. Explain important implementation decisions.
12. Identify incomplete features honestly.
13. Do not proceed to the next phase automatically.
14. Commit changes after successful verification with a meaningful commit message.
15. Never push to GitHub without explicit permission.

If an external API key is unavailable, implement the actual provider integration with environment-based configuration and clearly document the required key. Do not pretend that the external feature was tested.

## Required API contract

Preserve these exact endpoints:

GET /api/health

POST /api/auth/signup
POST /api/auth/login

GET /api/matches
GET /api/matches/:id/balls?since=<seq>

POST /api/matches/:id/predictions
GET /api/matches/:id/leaderboard

POST /api/matches/:id/chat
POST /api/matches/:id/ask

POST /api/matches/:id/simulate

WebSocket:
`/ws?matchId=<id>&since=<seq>`

Every delivery message must have:
- type: "ball"
- seq: increasing integer

Signup input:
{ email, password, name }

Login input:
{ email, password }

Authentication response:
{ token, user }

Ask input:
{ question }

Ask response:
{ answer }

Prediction buckets:
"0-5", "6-10", "11+"

Unauthorized admin simulation requests must be rejected server-side.

## Required match behaviour

- An always-running demo match with ID `demo`.
- At least one delivery every three seconds.
- Continuous T20 match simulation.
- Accurate legal-ball counting.
- Correct extras and wicket handling.
- Persist every delivery with a per-match increasing sequence.
- Reconnecting clients receive every missed delivery in order before live events.
- AI commentary is asynchronous and generated from ball data only.

## Final objective

The finished project must satisfy the original evaluation checklist, have a publicly accessible deployment, and include complete README.md and ARCHITECTURE.md documentation.

Never claim a requirement is complete without evidence.