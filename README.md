# Krikbuzz Live

Real-time cricket match centre with AI-powered commentary, over predictions, fan chat, and match intelligence.

> **Current status:** Phase 10 frontend product experience implemented. `/` lists matches stored in the database and features the live demo; `/matches/:matchId` presents the score, actual-delivery trajectory, current players, innings scorecards, live commentary, predictions, and fan chat. Signed-in users can open `/profile` from their name in the header to view account details, change their password, and return to match and prediction pages. Responsive navigation, theme switching, and signup/login use the existing application state and API. Typecheck, lint, and production builds pass; browser end-to-end coverage remains unverified because Playwright is not configured and the browser-control host is unavailable.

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

### Gemini-powered chat moderation

Fan chat is moderated through Gemini and fails closed when moderation is unavailable. Set a valid `GEMINI_API_KEY` in `backend/.env`, then restart the backend for the setting to load. Without it, chat messages are not stored and the API returns `503 MODERATION_UNAVAILABLE`. The committed `.env.example` contains a placeholder only.

## Render deployment configuration

This guide uses Render's free services. It does not deploy automatically. Create a Render PostgreSQL database, one Node web service, and one static site. Select the same region for Postgres and the backend.

### Backend web service

| Setting | Value |
| --- | --- |
| Root Directory | `backend` |
| Build Command | `npm ci --include=dev && npm run db:generate && npm run db:deploy && npm run db:seed && npm run build` |
| Pre-Deploy Command | Leave blank (not available on the free plan) |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Instances | One instance; disable autoscaling until Phase 12 simulator leader coordination is implemented. |

On the first build, `db:deploy` applies the checked-in migrations to the new database, then `db:seed` creates the demo match and the two configured accounts. Both commands are safe to run again on later builds: migrations only apply pending files, and the seed uses upserts. Keep the database variables and all four seed-account variables configured on the backend service before the first build. Do not put migrations in the start command.

Use the Render Postgres **internal** connection string as `DATABASE_URL`. Keep the backend and database in the same region.

### Frontend static site

| Setting | Value |
| --- | --- |
| Root Directory | `frontend` |
| Build Command | `npm ci --include=dev && npm run build` |
| Publish Directory | `dist` |
| Rewrite | `/*` to `/index.html` for React Router routes |

Set `VITE_API_URL` to the backend origin (for example, `https://krikbuzz-api.onrender.com`) and `VITE_WS_URL` to its secure WebSocket URL (for example, `wss://krikbuzz-api.onrender.com/ws`). Vite embeds these values during the static build, so set them before building. They are public URLs, not secrets.

### Backend environment variables

Required for production startup and initial seed:

- `NODE_ENV=production`
- `DATABASE_URL` — Render Postgres internal connection string
- `JWT_SECRET` — generate a unique random value with at least 32 characters
- `CORS_ORIGIN` — exact frontend origin, without a trailing slash; multiple origins can be comma-separated
- `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_FAN_EMAIL`, `SEED_FAN_PASSWORD` — strong initial credentials; set as Render secrets
- `ENABLE_DEMO_SIMULATOR=true`
- `DEMO_SIM_INTERVAL_MS=2500`

Render supplies `PORT`. The server binds to `0.0.0.0` on that port. A valid `GEMINI_API_KEY` is required for moderation and Gemini-powered chat; without it, chat intentionally returns `503 MODERATION_UNAVAILABLE`. `REDIS_URL` is optional for the current single-instance deployment; cross-instance simulator leadership and WebSocket event fan-out are Phase 12 work.

The backend trusts the first proxy hop for client IP and HTTPS-forwarding metadata. Production startup rejects a missing database URL, wildcard CORS, and localhost-only CORS configuration.

The simulator uses a process-local timer. Render may briefly overlap old and new processes during a rolling deploy even when the steady-state instance count is one, so duplicate ticks during a deploy remain possible until Phase 12 adds distributed simulator leadership. Do not enable autoscaling.

### Free-plan deployment order

1. Create Render Postgres. Copy its internal connection string into the backend's `DATABASE_URL`.
2. Create the backend Node web service with the settings above. Add the production environment variables before the first build. The build command runs migration and seed against the new database.
3. After the backend is live, copy its HTTPS origin, such as `https://krikbuzz-api.onrender.com`.
4. Create the frontend static site with the settings above. Before its build, set `VITE_API_URL` to that backend origin and `VITE_WS_URL` to the same origin with `https://` changed to `wss://` and `/ws` appended.
5. Once the frontend URL exists, set the backend `CORS_ORIGIN` to that exact HTTPS frontend origin, without a trailing slash, then restart/redeploy the backend so HTTP and WebSocket origin checks use it.
6. Verify `https://<backend-host>/api/health` returns `{"status":"ok"}`, then open the frontend and confirm the demo match updates.

Render free web services can spin down while idle, so the first request may be delayed while the service wakes. They are suitable for a demo, not a continuously available live-score service. Keep one backend instance; duplicate simulator ticks can still happen briefly during a rolling deploy. See [Render web services](https://render.com/docs/web-services), [deploy commands](https://render.com/docs/deploys), and [static sites](https://render.com/docs/static-sites).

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
