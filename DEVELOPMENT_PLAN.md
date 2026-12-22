# Krikbuzz Live — Phase-Wise Development Roadmap

> **Phase 0 Deliverable** — Implementation plan with dependencies, scope, and acceptance criteria.
>
> Rule: Execute **only one phase at a time**, verify completely (tests, typecheck, lint, build), commit meaningfully, and wait before starting the next phase.

---

## Phase Overview

```mermaid
flowchart LR
    P0["Phase 0\nBlueprint"] --> P1["Phase 1\nFoundation &\nAuth"]
    P1 --> P2["Phase 2\nCricket Engine,\nMatches & Sim"]
    P2 --> P3["Phase 3\nWebSocket Hub &\nReplay"]
    P3 --> P4["Phase 4\nPredictions,\nLeaderboard & Chat"]
    P4 --> P5["Phase 5\nAI Services\n(Gemini)"]
    P3 --> P6["Phase 6\nFrontend Match\nCentre UI"]
    P4 --> P6
    P5 --> P6
    P6 --> P7["Phase 7\nE2E, Load Testing\n& Hardening"]
    P7 --> P8["Phase 8\nDeployment &\nFinal Docs"]
```

---

## Phase 1 — Backend Foundation, Database, Auth & Docker Compose
- **Depends on:** Phase 0
- **Scope:**
  - Scaffold `backend/` (`package.json`, strict `tsconfig.json`, ESLint, Vitest) and `docker-compose.yml` (PostgreSQL 16, Redis 7).
  - Create `.env.example` and Zod-validated config loader.
  - Implement Prisma schema from [DATABASE_DESIGN.md](file:///a:/Backend_practice/Krikbuzz-Live/DATABASE_DESIGN.md), initial migration, and idempotent seed script (teams, players, admin user, `demo` match).
  - Implement shared middleware (`requestId`, CORS, Zod validator, error handler, JWT auth, `requireRole`).
  - Implement `GET /api/health`, `POST /api/auth/signup`, `POST /api/auth/login`.
- **Acceptance Criteria:**
  - Migrations & seed run cleanly and idempotently.
  - `GET /api/health` reports DB & Redis status accurately.
  - Signup/login match exact contract (`{ token, user }`); bcrypt hashing verified; duplicate email returns `409`; bad credentials return `401`.
  - Unit/Supertest tests, typecheck, lint, and build all pass.

---

## Phase 2 — Deterministic Cricket Engine, Matches API & Continuous Demo Simulator
- **Depends on:** Phase 1
- **Scope:**
  - Build pure `cricket-engine` module (zero I/O) handling legal balls, wides, no-balls, byes, leg-byes, wickets/dismissals, strike rotation, overs, CRR/RRR, innings transitions, and T20 match completion.
  - Implement transactional `recordDelivery` service with row-locked `matches.next_seq` increment.
  - Implement `GET /api/matches`, `GET /api/matches/:id`, and `ADMIN`-only `POST /api/matches/:id/simulate`.
  - Implement background continuous `simulator` for `demo` match (`sim_interval_ms <= 3000`, Redis leader lock, continuous `edition` cycling without resetting `seq`).
- **Acceptance Criteria:**
  - Comprehensive Vitest unit tests cover every scoring rule, extra, dismissal type, innings break, tie, win by runs, win by wickets, and invalid input rejections.
  - Concurrent delivery writes produce strictly unique, gap-free increasing `seq` values.
  - `POST /api/matches/:id/simulate` returns `401` (no auth), `403` (non-admin), and `201` (admin).
  - Running backend automatically generates a delivery on `demo` at least every 3 seconds.

---

## Phase 3 — WebSocket Hub, Redis Pub/Sub & Race-Safe Replay
- **Depends on:** Phase 2
- **Scope:**
  - Implement `GET /api/matches/:id/balls?since=<seq>`.
  - Implement Redis Pub/Sub bridge (`match:<id>:events`).
  - Implement native `ws` server at `/ws?matchId=<id>&since=<seq>` with subscribe-then-replay buffering, deduplication, ordered keyset replay batches, heartbeat (`ping`/`pong`), and slow-client eviction (`4008`).
  - Wire graceful shutdown for HTTP, WS, Redis, simulator, and Prisma.
- **Acceptance Criteria:**
  - Every WS delivery message has `type: "ball"` and increasing integer `seq`.
  - Integration test proves reconnecting client receives every missed ball in strict ascending order with **zero duplicates and zero lost balls** even when new balls publish mid-replay.
  - Invalid `since` closes with `4000`; unknown `matchId` closes with `4004`.

---

## Phase 4 — Over Predictions, Leaderboard & Fan Chat
- **Depends on:** Phase 3
- **Scope:**
  - Implement `POST /api/matches/:id/predictions` (buckets `"0-5"`, `"6-10"`, `"11+"`, transactional over locking, unique constraint upsert).
  - Hook transactional prediction settlement into `recordDelivery` when an over completes (or innings ends mid-over).
  - Implement `GET /api/matches/:id/leaderboard` with deterministic tie-breakers & Redis cache invalidation.
  - Implement `POST /api/matches/:id/chat`, `GET /api/matches/:id/chat`, Redis distributed rate limiting, and WS broadcast.
- **Acceptance Criteria:**
  - Predictions for unlocked overs succeed; locked/started overs return `409 Conflict`.
  - Duplicate submission before lock updates cleanly; after settlement updates `prediction_scores` atomically.
  - Leaderboard ranks accurately and refreshes on over completion.
  - Chat persists messages, broadcasts over WS, and returns `429` when rate limit is exceeded.

---

## Phase 5 — AI Services (Gemini API)
- **Depends on:** Phase 4
- **Scope:**
  - Implement shared `GeminiClient` with env config (`GEMINI_API_KEY`, `GEMINI_MODEL`), strict `AbortController` timeouts, and bounded concurrency queue.
  - Implement independent services:
    1. `commentary.service.ts` (async post-commit ball commentary from ball data only).
    2. `ask.service.ts` (`POST /api/matches/:id/ask`, grounded snapshot, refusal policy, rate limit).
    3. `moderation.service.ts` (async chat moderation emitting `chat_moderated`).
    4. `summary.service.ts` (async innings/match summary).
- **Acceptance Criteria:**
  - Mocked tests verify timeouts, missing API key handling, out-of-scope refusals, and malformed Gemini responses.
  - Live delivery feed latency is unaffected when Gemini is slow or offline.
  - External Gemini live testing is clearly reported based on whether `GEMINI_API_KEY` is configured.

---

## Phase 6 — Frontend Match Centre (React + Vite + Tailwind)
- **Depends on:** Phase 3 (core live feed), Phase 4 & 5 (predictions, chat, AI)
- **Scope:**
  - Scaffold `frontend/` (Vite, React, TypeScript, Tailwind CSS, Zustand, TanStack Query, React Router, Lucide React).
  - Implement design tokens (`tokens.css`) for Dark & Light themes and tabular typography.
  - Build race-safe `useMatchSocket` hook (backoff reconnect with `?since=<lastSeq>`, client-side gap detection via REST catch-up, dedup).
  - Build pages: Home (`/`), Match Centre (`/matches/:id`), Leaderboard (`/matches/:id/leaderboard`), Auth (`/login`, `/signup`), Admin (`/admin`).
  - Implement skeleton loading, empty, error, and offline/reconnecting states plus WCAG AA accessibility.
- **Acceptance Criteria:**
  - Scoreboard & match experience stay responsive across mobile (`375px`), tablet (`768px`), and desktop (`1280px+`).
  - Live balls, AI commentary, predictions, chat, Ask AI, and leaderboard update cleanly in real time.
  - Typecheck, lint, and production Vite build pass cleanly.

---

## Phase 7 — Testing, Performance & Hardening
- **Depends on:** Phase 6
- **Scope:**
  - Add Playwright E2E suite (match browsing, live ball reception, signup/login, prediction submit, chat submit, Ask AI, reconnect recovery, theme toggle).
  - Add k6 load script (`backend/tests/load/`) covering concurrent WS subscribers and REST endpoints.
  - Audit security headers (`helmet`), CORS allowlist, rate limits, error sanitization, and Docker Compose production build.
- **Acceptance Criteria:**
  - Playwright E2E tests pass against local stack.
  - k6 run completes cleanly with documented latency/throughput metrics.
  - `docker compose up --build` boots full stack cleanly from scratch.

---

## Phase 8 — Deployment & Final Documentation
- **Depends on:** Phase 7
- **Scope:**
  - Prepare Render deployment config (`render.yaml` or clear dashboard spec) for PostgreSQL, Redis, Backend Web Service, and Frontend Static Site.
  - Write comprehensive `README.md` (overview, quickstart, env vars, scripts, testing, deployment URL, honest known limitations).
  - Reconcile `ARCHITECTURE.md`, `API_SPEC.md`, `DATABASE_DESIGN.md`, and `REQUIREMENTS_TRACEABILITY.md` with final implementation.
- **Acceptance Criteria:**
  - Publicly accessible deployment responds to `/api/health`, streams `demo` over WSS, and serves the Match Centre UI.

---

## Phase 10 — Frontend Product Experience

- **Scope implemented:** Added a database-backed match directory at `/` and dedicated live match room at `/matches/:matchId`; built the team-led scoreboard, current innings score, chase situation, actual-delivery over strip, delivery-based innings trajectory, current player figures, both innings' batting/bowling scorecards, and ball commentary with AI copy kept separate from facts. Added responsive match navigation, prediction/chat rail, Ask and leaderboard paths, persisted themes, and accessible auth dialog with focus management.
- **Verification:** Frontend TypeScript check, ESLint, and Vite production build pass. Backend service tests pass. Browser viewport and user-journey review remains unverified because the browser-control host is unavailable and Playwright is not configured in the repository.
- **Known gaps:** The directory shows database matches only; real-world fixtures require a cricket data provider. Stored match detail does not provide headshots, partnership, fall-of-wickets, or toss information, so the UI leaves those out. Score updates arrive from WebSocket events with a slower match-detail refresh for recovery.
  - All docs accurately reflect verified state.
