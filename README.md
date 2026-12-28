# Krikbuzz Live

Real-time cricket match centre with AI-powered commentary, over predictions, fan chat, and match intelligence.

> **Current status:** Phase 12 Redis fan-out passed with two actual backend processes and 50 clients (500 ordered deliveries; request-to-all-client-fan-out avg 37.78 ms, p95 61 ms, max 61 ms). Pub/Sub disconnect recovery, backend restart replay, and one-leader simulator ticks also passed locally. Local migrations and seeding completed; backend/frontend builds, typecheck and lint passed. The full suite was 70/71 because Gemini returned HTTP 429 and one AI test timed out. Public deployment/browser evaluation remains unverified; see [FINAL_SUBMISSION_CHECKLIST.md](FINAL_SUBMISSION_CHECKLIST.md).

The production concurrency investigation and follow-up changes are recorded in [CONCURRENCY_INVESTIGATION.md](CONCURRENCY_INVESTIGATION.md). Those fixes still need deployment and production verification.

The synthetic India vs Australia demo uses a recent India T20I XI and Australia’s 21 November 2026 T20I XI. These are representative real players and roles, not a claim that this exact India vs Australia match took place. Batting positions and the bowling rotation are seeded explicitly so bowlers do not open the batting and specialist bowlers get the death-over slots. The XI references are the [BCCI India vs West Indies T20I match card](https://www.bcci.tv/matches/237261/india-vs-west-indies) and [Cricket Australia’s Australia vs England T20I report](https://www.cricket.com.au/news/4612345/australia-england-first-t20i-report-video-highlights-mcg-melbourne).

## Project Structure

```text
Krikbuzz-Live/
├── backend/              # Node.js + Express + TypeScript modular monolith
├── frontend/             # React + Vite + TypeScript + Tailwind CSS
├── docker-compose.yml    # Local PostgreSQL 16 & Redis 7
├── .env.example          # Environment variable template
├── ARCHITECTURE.md       # System architecture blueprint
├── API_SPEC.md           # REST & WebSocket API contract
├── DATABASE_DESIGN.md    # Relational PostgreSQL schema design
├── DEVELOPMENT_PLAN.md   # Phase-wise implementation roadmap
└── REQUIREMENTS_TRACEABILITY.md
```

## Technology Stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS, Zustand, TanStack Query, React Router, Lucide.
- **Backend:** Node.js, Express 5, TypeScript, Zod, JWT, bcryptjs, native WebSockets via `ws`.
- **Persistence:** PostgreSQL and Prisma. Delivery sequence and match state are persisted before broadcast.
- **Coordination:** Redis-compatible Render Key Value / local Redis for Pub/Sub and a leased demo-simulator leader lock. Current rate limits are process-local.
- **AI:** Gemini for commentary, match questions, summaries, and chat moderation. AI does not set scores.
- **Tests:** Vitest, Supertest, WebSocket tests; an opt-in Redis integration test is under `backend/tests/redis-event-bridge.integration.test.ts`.

## Features

- Public match directory and demo match centre with scorecard, delivery timeline, and reconnect replay.
- Signup/login, user profile, password change, admin-only simulation API.
- Over-run predictions with database settlement and public leaderboard.
- Persisted fan chat, Gemini moderation, and match-grounded AI Q&A/commentary.
- Multi-instance WebSocket event fan-out through Redis Pub/Sub, PostgreSQL catch-up for missed/reordered balls, and a Redis simulator lease.

## Screenshots

No current application screenshots are checked into this repository. The reference images supplied during development are design references, not verified screenshots of the deployed build.

## Prerequisites

- **Node.js** `>= 20`
- **npm** `>= 10`
- **Docker** (with Docker Compose) for PostgreSQL and Redis

## Quick Start

### 1. Configure environment variables

Copy `.env.example` to `.env` (and optionally `backend/.env` and `frontend/.env`):

```powershell
Copy-Item .env.example .env
Copy-Item .env.example backend\.env
```

### 2. Start PostgreSQL and Redis

```powershell
docker compose up -d
docker compose ps
```

### 3. Install dependencies

```powershell
npm --prefix backend install
npm --prefix frontend install
```

### 4. Apply Prisma migrations and seed the database

Ensure `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_FAN_EMAIL`, and `SEED_FAN_PASSWORD` are set in `backend/.env`:

```powershell
npm run db:generate
npm run db:migrate
npm run db:seed
```

To rebuild only the synthetic demo match with the current seeded XI and order, run `npm run db:seed:reset-demo`. This resets that demo match’s simulated score, delivery history, chat, and predictions. It keeps user accounts, teams, players, and the scheduled England vs South Africa fixture.

### 5. Run development servers

In two separate terminals:

```powershell
# Terminal 1 — Backend (http://localhost:4000)
npm run dev:backend

# Terminal 2 — Frontend (http://localhost:5173)
npm run dev:frontend
```

Verify the backend health endpoint:

```powershell
curl http://localhost:4000/api/health
# Expected: {"status":"ok"}
```

## Demo Test Accounts (Seeded via Environment Variables)

The database seed (`prisma/seed.ts`) creates two accounts using credentials read strictly from your local `backend/.env` (never commit real or production passwords):

| Role | Email Variable | Password Variable | Permissions |
| --- | --- | --- | --- |
| `ADMIN` | `SEED_ADMIN_EMAIL` | `SEED_ADMIN_PASSWORD` | All fan features + admin-only simulation actions |
| `USER` (Fan) | `SEED_FAN_EMAIL` | `SEED_FAN_PASSWORD` | Standard fan access (predictions, chat, viewing matches) |

Public signup (`POST /api/auth/signup`) always creates a `USER` account and ignores any client-supplied `role` field.

For local sign-in, use the email and password values in `backend/.env` for `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` or `SEED_FAN_EMAIL` / `SEED_FAN_PASSWORD`. For a fresh Render Blueprint, enter unique seed credentials when prompted and use those same values. Credentials are not listed in this repository. Do not use local development passwords for public evaluation.

### Gemini-powered chat moderation

Fan chat is moderated through Gemini and fails closed when moderation is unavailable. Set a valid `GEMINI_API_KEY` in `backend/.env`, then restart the backend for the setting to load. Without it, chat messages are not stored and the API returns `503 MODERATION_UNAVAILABLE`. The committed `.env.example` contains a placeholder only.

## Deployment

Current Render URLs (deployment status has not been re-verified for this phase):

- Frontend: [https://krikbuzz-live-web-ybro.onrender.com](https://krikbuzz-live-web-ybro.onrender.com)
- API: [https://krikbuzz-live-api-8d23.onrender.com](https://krikbuzz-live-api-8d23.onrender.com)
- Health: [https://krikbuzz-live-api-8d23.onrender.com/api/health](https://krikbuzz-live-api-8d23.onrender.com/api/health)

The free Render database expires after 30 days and free web services can sleep. Render's free plan does not provide a multi-instance API tier. See [DEPLOYMENT.md](DEPLOYMENT.md) for the Blueprint, Redis-compatible service, required environment, and plan limits.

## Environment, Migrations, and Seed

Copy `.env.example` to `backend/.env` for local development and set unique seed passwords and a Gemini API key. `.env` is ignored by Git. Production uses Render environment settings; `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `CORS_ORIGIN`, the four seed values, and `GEMINI_API_KEY` must be supplied or Blueprint-wired. Render supplies `PORT`.

```powershell
npm run db:generate
npm run db:migrate
npm run db:seed
```

For an existing production database, use `npm run db:deploy` to apply checked-in migrations. Do not use `db:reset` against production data.

## AI Usage Log

- Gemini may write commentary and innings summaries from persisted delivery/stat data and answer match questions from a database snapshot.
- Gemini moderation checks fan chat. If moderation cannot complete, the API returns an explicit unavailable response; it does not silently claim moderation succeeded.
- AI text does not calculate runs, wickets, over progression, prediction points, or leaderboard ranks.
- Provider use requires `GEMINI_API_KEY`; the Phase 12 suite reached Gemini but received HTTP 429, so a successful live provider response was not verified.

## Feature Completion and Known Limitations

- Core REST and WebSocket contracts remain documented in [API_SPEC.md](API_SPEC.md).
- Same-match WebSocket joins now coalesce validation, use bounded internal replay, and suppress duplicate catch-up buffers; browser ball and chat consumers share one connection.
- Redis Pub/Sub, simulator lease, and PostgreSQL WebSocket catch-up are implemented and passed local two-process tests for 50 clients, Pub/Sub disconnect recovery, restart replay, and single simulator leadership.
- Local migrations and seed completed; the full suite has one Gemini 429/timeout failure.
- Incognito authentication and production WebSocket behavior were not re-verified in this environment.
- The public demo is synthetic, not a real-world live sports data feed.
- Free Render Postgres expires after 30 days; free Redis-compatible Key Value is in-memory; free web instances may sleep. A paid multi-instance API configuration is required to run multiple backends on Render.
- No checked-in current app screenshots or configured Playwright browser suite are available.

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev:backend` | Start backend in watch mode (`tsx watch`) |
| `npm run dev:frontend` | Start Vite dev server |
| `npm run typecheck` | Run TypeScript checks for backend and frontend |
| `npm run lint` | Run ESLint for backend and frontend |
| `npm run test` | Run backend Vitest tests |
| `npm run build` | Build backend and frontend for production |
| `npm run docker:up` | Start PostgreSQL & Redis containers |
| `npm run docker:down` | Stop PostgreSQL & Redis containers |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:migrate` | Run Prisma migrations in dev mode |
| `npm run db:deploy` | Apply pending Prisma migrations (production) |
| `npm run db:seed` | Run idempotent database seed (`prisma/seed.ts`) |
| `npm run db:studio` | Open Prisma Studio |
