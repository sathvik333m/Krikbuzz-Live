# Krikbuzz Live — Requirements Traceability Matrix

> **Phase 0 Deliverable** — Maps requirements, API contracts, bonus capabilities, submission items, and evaluation criteria to planned modules, phases, and verification methods.
>
> **Transparency Note:** No standalone problem statement PDF/markdown file is present in the repository — only [AGENTS.md](file:///a:/Backend_practice/Krikbuzz-Live/AGENTS.md) exists in the workspace at Phase 0. Items tied directly to `AGENTS.md` are marked **Confirmed**. Mapping labels for `M1–M7`, `G1–G2`, bonus features, submission requirements, and evaluation criteria are structured cleanly and flagged `[Confirm wording against original brief]` where the original external prompt text was not in the repo.

---

## 1. Core Functional Requirements (M1–M7)

| ID | Requirement Area | Planned Module(s) | Phase | Verification Method | Status |
| --- | --- | --- | --- | --- | --- |
| **M1** | **Health, Auth & Security Foundation** — `GET /api/health`, `POST /api/auth/signup`, `POST /api/auth/login`, bcrypt hashing, JWT auth, Zod validation, server-side RBAC. | `backend/src/modules/health`, `backend/src/modules/auth`, `backend/src/middleware` | Phase 1 | Supertest integration tests (valid/invalid signup, duplicate email `409`, login `401`, JWT verification) | Confirmed (map check vs brief) |
| **M2** | **Matches, Deterministic T20 Cricket Engine & Continuous Demo Match** — `GET /api/matches`, literal match ID `demo`, continuous T20 simulation with `<= 3s` ball interval, legal balls, extras, wickets, overs, run rate, innings & match completion. | `backend/src/modules/cricket-engine`, `backend/src/modules/matches`, `backend/src/modules/simulator` | Phase 2 | Vitest unit tests for every cricket rule; integration test confirming `demo` ticks `<= 3s` and persists strictly increasing `seq` | Confirmed (map check vs brief) |
| **M3** | **Real-Time WebSocket Delivery & Race-Safe Reconnect/Replay** — `/ws?matchId=<id>&since=<seq>`, `type: "ball"`, increasing `seq`, replay missed balls in order before live events, `GET /api/matches/:id/balls?since=<seq>`, dedup & gap handling. | `backend/src/modules/realtime`, `backend/src/modules/matches`, `backend/src/db` (Redis Pub/Sub) | Phase 3 | Automated WS integration tests: mid-stream disconnect/reconnect, concurrent publish during replay (no lost/duplicate balls), REST catch-up parity | Confirmed (map check vs brief) |
| **M4** | **Over Predictions & Leaderboard** — `POST /api/matches/:id/predictions` (`"0-5"`, `"6-10"`, `"11+"`), over locking, unique constraint, transactional settlement, `GET /api/matches/:id/leaderboard`. | `backend/src/modules/predictions` | Phase 4 | Vitest + Supertest tests: valid pick, upsert before lock, `409` after lock, atomic settlement on over completion, tie-break ranking | Confirmed (map check vs brief) |
| **M5** | **Fan Chat & Rate Limiting** — `POST /api/matches/:id/chat`, Redis-backed distributed rate limiting, live broadcast via WS, async moderation hooks. | `backend/src/modules/chat`, `backend/src/middleware/rateLimit` | Phase 4 | Supertest tests: auth check, persistence, `429` rate limit enforcement, WS fan-out verification | Confirmed (map check vs brief) |
| **M6** | **AI Services (Gemini API)** — Async ball commentary from ball data only, `POST /api/matches/:id/ask` (`{ question }` → `{ answer }`), chat moderation, innings summary, timeouts & refusal rules. Never blocks live feed. | `backend/src/modules/ai` | Phase 5 | Unit tests with mocked Gemini client (timeouts, malformed response, missing API key, out-of-scope refusal); manual check if `GEMINI_API_KEY` provided | Confirmed (map check vs brief) |
| **M7** | **Admin Simulation & Authorization** — `POST /api/matches/:id/simulate`, strict server-side `ADMIN` role enforcement (`401`/`403`). | `backend/src/modules/matches`, `backend/src/middleware/auth` | Phase 2 | Supertest tests: unauthenticated `401`, normal `USER` `403`, `ADMIN` `201` with valid persisted `seq` | Confirmed (map check vs brief) |

---

## 2. Guarantees / Non-Functional Requirements (G1–G2)

| ID | Guarantee | Planned Mechanism | Phase | Verification Method | Status |
| --- | --- | --- | --- | --- | --- |
| **G1** | **Durability & Strict Ordering** — Persist every delivery in PostgreSQL with unique monotonic per-match `seq` *before* broadcasting; no lost or out-of-order deliveries on reconnect. | Row-locked `UPDATE matches SET next_seq = next_seq + 1 ... RETURNING next_seq` inside txn + `UNIQUE (match_id, seq)` + subscribe-then-replay WS protocol | Phase 2 & 3 | Concurrent write stress test + reconnect race-condition integration test | `[Confirm wording against original brief]` |
| **G2** | **Non-Blocking AI & Factual Integrity** — AI never blocks the live match feed and never computes factual scores, overs, wickets, or leaderboards. | Bounded async fire-and-forget queue after DB commit; deterministic `cricket-engine` owns all math; timeouts on all Gemini requests | Phase 5 | Test confirming delivery broadcast latency is unaffected when Gemini call hangs/fails | `[Confirm wording against original brief]` |

---

## 3. Bonus Features

| ID | Bonus Feature | Planned Module(s) | Phase | Verification Method | Status |
| --- | --- | --- | --- | --- | --- |
| **B1** | **AI Innings Summary** — Automatically summarize each completed innings & match result. | `backend/src/modules/ai/summary.service.ts` | Phase 5 | Unit test on summary grounding & non-blocking failure | Confirmed in prompt §7 |
| **B2** | **AI Chat Moderation** — Async screening (`APPROVED`, `FLAGGED`, `REMOVED`) updating clients via WS. | `backend/src/modules/ai/moderation.service.ts`, `chat` | Phase 5 | Integration test verifying chat persists immediately and updates status asynchronously | Confirmed in prompt §7 |
| **B3** | **Redis Pub/Sub Horizontal Scaling & Distributed Rate Limiting** | `backend/src/db/redis.ts`, `realtime`, `middleware` | Phase 3 & 4 | Multi-instance / Redis Pub/Sub test & rate-limit test | Confirmed in AGENTS.md |
| **B4** | **Leader Election for Demo Simulator** — Prevent duplicate ticks when running > 1 backend instance. | `backend/src/modules/simulator` (Redis lock) | Phase 2/7 | Lock acquisition/expiry unit test | Recommended engineering safeguard |
| **B5** | **Performance Testing (k6)** — Load test REST + concurrent WS clients. | `backend/tests/load/` | Phase 7 | Run k6 script and record p95 latency / error rate | Confirmed in AGENTS.md |
| **B6** | **Dark & Light Theme + Accessible Mobile-First Match Centre** | `frontend/src/styles/tokens.css`, `frontend/src/` | Phase 6 | Playwright E2E + responsive viewport checks | Confirmed in AGENTS.md |

---

## 4. Required API Contract Coverage

| Endpoint / Protocol | Phase | Module | Test Coverage |
| --- | --- | --- | --- |
| `GET /api/health` | Phase 1 | `health` | Supertest |
| `POST /api/auth/signup` | Phase 1 | `auth` | Supertest |
| `POST /api/auth/login` | Phase 1 | `auth` | Supertest |
| `GET /api/matches` | Phase 2 | `matches` | Supertest |
| `GET /api/matches/:id/balls?since=<seq>` | Phase 3 | `matches` | Supertest |
| `POST /api/matches/:id/simulate` | Phase 2 | `matches` | Supertest (`401`/`403`/`201`) |
| `POST /api/matches/:id/predictions` | Phase 4 | `predictions` | Supertest (`409` lock test) |
| `GET /api/matches/:id/leaderboard` | Phase 4 | `predictions` | Supertest |
| `POST /api/matches/:id/chat` | Phase 4 | `chat` | Supertest (`429` rate limit) |
| `POST /api/matches/:id/ask` | Phase 5 | `ai` | Supertest (mocked Gemini) |
| `WS /ws?matchId=<id>&since=<seq>` | Phase 3 | `realtime` | WS integration + Playwright |

---

## 5. Submission Requirements

| Requirement | Planned Deliverable | Phase | Verification |
| --- | --- | --- | --- |
| Clean Git repository with meaningful phase commits | Commits after each verified phase (no push without permission) | All phases | `git log` review |
| Complete `README.md` (setup, env vars, scripts, live URL, testing) | `README.md` | Phase 8 | Fresh-clone walkthrough check |
| Complete `ARCHITECTURE.md` | `ARCHITECTURE.md` (created Phase 0, kept updated) | Phase 0 & 8 | Review against final code |
| Reproducible local setup (`docker-compose.yml`) | Docker Compose for Postgres, Redis, Backend, Frontend | Phase 1 & 7 | `docker compose up --build` |
| Publicly accessible deployment (Render) | Render Postgres + Redis + Web Service + Static Site | Phase 8 | Live URL smoke test |
| Honest test & API key documentation | Phase reports + `.env.example` | All phases | Never claim untested external keys work |

---

## 6. Evaluation Criteria Mapping

| Criterion | How Krikbuzz Live Satisfies It | Verification Evidence |
| --- | --- | --- |
| Correctness of cricket scoring | Pure deterministic T20 engine covering legal balls, wides, no-balls, byes, leg-byes, wickets, overs, run rate, innings transitions, match completion | Vitest suite in `backend/tests/unit/cricket-engine.test.ts` |
| Real-time reliability & reconnect | Subscribe-then-replay WS protocol, monotonic `seq`, Redis Pub/Sub, dedup, client gap detection, slow-client eviction | WS integration tests + Playwright reconnect test |
| Data integrity & concurrency | PostgreSQL ACID txns, row-locked `next_seq`, unique constraints, transactional prediction settlement | Concurrent simulation + DB constraint tests |
| Security & access control | bcrypt, JWT, Zod validation, Redis rate limiting, server-side `ADMIN` guard on `/simulate` | Supertest auth/RBAC/rate-limit tests |
| AI engineering discipline | Independent Gemini services, strict grounding, refusals, timeouts, async non-blocking execution | Mocked unit/integration tests + live smoke test (if key set) |
| Frontend UX & craft | Mobile-first broadcast-grade scoreboard, tabular numerals, dark/light themes, loading/empty/error/offline states, WCAG AA | Playwright E2E + manual responsive inspection |
| Code quality & engineering rigor | Strict TypeScript, thin controllers, modular services, lint, typecheck, production builds | CI-equivalent checks per phase |
| Deployment & documentation | Docker Compose + Render + `README.md` + `ARCHITECTURE.md` | Deployed URL + complete docs |
