# Krikbuzz Live

Real-time cricket match centre with AI-powered commentary, over predictions, fan chat, and match intelligence.

> **Current status:** Phase 10 frontend product experience implemented. `/` lists matches stored in the database and features the live demo; `/matches/:matchId` presents the score, actual-delivery trajectory, current players, innings scorecards, live commentary, predictions, and fan chat. Responsive navigation, theme switching, and signup/login use the existing application state and API. Typecheck, lint, and production builds pass; browser end-to-end coverage remains unverified because Playwright is not configured and the browser-control host is unavailable.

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
