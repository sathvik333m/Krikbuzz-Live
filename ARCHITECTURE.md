# Krikbuzz Live — System Architecture Blueprint

> Architecture reference. This document began as the Phase 0 blueprint and now includes implementation notes through Phase 12. Check the phase status and evidence below before treating an aspirational diagram as implemented behavior.
>
> Source of truth: [AGENTS.md](file:///a:/Backend_practice/Krikbuzz-Live/AGENTS.md) and the Krikbuzz Live API contract.

---

## 1. Architectural Style & Core Principles

Krikbuzz Live is designed as a **modular monolith** with cleanly separated `frontend/` and `backend/` applications inside a single repository.

### Why Modular Monolith?

- **Low operational complexity:** Single backend deployable on Render and straightforward Docker Compose local development (PostgreSQL + Redis + Backend + Frontend).
- **Strong transactional guarantees:** Cricket scoring, sequence allocation, and prediction settlement execute in single-database ACID PostgreSQL transactions without distributed sagas.
- **Clear internal boundaries:** Each domain module exposes a small service interface and keeps Express controllers thin. A module (e.g. `ai` or `simulator`) can later be extracted into a separate worker without redesigning the core domain model.

### Non-Negotiable Principles

1. **PostgreSQL is the source of truth.** Redis is used for Pub/Sub fan-out and simulator leader locking. Redis-backed caching and distributed rate limiting are not implemented.
2. **Persist before broadcast.** A delivery is committed to PostgreSQL (with its unique monotonic `seq`) *before* being published to Redis Pub/Sub or pushed over WebSockets.
3. **Deterministic scoring.** The cricket match engine is a pure TypeScript module with zero I/O, zero randomness, and zero AI involvement. AI-generated text is never used for runs, wickets, overs, run rates, or leaderboards.
4. **AI never blocks the live feed.** Commentary generation, innings summaries, and chat moderation execute asynchronously after the authoritative write commits.
5. **Strict contract fidelity.** Every endpoint, payload field, prediction bucket, and WebSocket message type defined in [API_SPEC.md](file:///a:/Backend_practice/Krikbuzz-Live/API_SPEC.md) is preserved verbatim.
6. **Security by default.** Secrets live strictly in environment variables. Auth uses bcrypt + signed JWTs. Admin-only endpoints (`POST /api/matches/:id/simulate`) enforce server-side RBAC.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Client["Client Layer (React + Vite + TypeScript)"]
        UI["Match Centre UI\n(Tailwind CSS, Lucide Icons)"]
        TQ["TanStack Query\n(REST state & cache)"]
        ZS["Zustand Stores\n(Auth, Theme, Live WS State)"]
        WSClient["Race-Safe WS Client\n(Replay + Buffer + Dedup)"]
        UI --> TQ
        UI --> ZS
        WSClient --> ZS
    end

    subgraph Backend["Backend — Modular Monolith (Node.js + Express + TypeScript)"]
        MW["Middleware Layer\n(RequestID, CORS, Zod, JWT, RBAC, RateLimit)"]
        API["REST Controllers\n(health, auth, matches, predictions, chat, ai)"]
        WSHub["WebSocket Hub (ws)\n/ws?matchId=<id>&since=<seq>"]
        Engine["Cricket Match Engine\n(Pure Deterministic T20 Rules)"]
        Sim["Ball Simulator\n(<= 3s tick, Leader Lock)"]
        PredSvc["Prediction & Leaderboard Service\n(Locking + Txn Settlement)"]
        ChatSvc["Chat Service\n(Persist + Async Moderation)"]
        AISvc["AI Services\n(Commentary, Ask, Moderation, Summary)"]
        PubSub["Redis Event Bridge\n(Publisher + Subscriber)"]

        MW --> API
        API --> Engine
        API --> PredSvc
        API --> ChatSvc
        API --> AISvc
        Sim --> Engine
        Sim --> PredSvc
        Sim --> PubSub
        Sim -.->|async fire-and-forget| AISvc
        ChatSvc -.->|async fire-and-forget| AISvc
        AISvc --> PubSub
        PubSub --> WSHub
    end

    subgraph Data["Data & Messaging Layer"]
        PG[("PostgreSQL\n(Source of Truth via Prisma)")]
        Redis[("Redis\n(Pub/Sub, Simulator Lease)")]
    end

    Gemini["Gemini API\n(External LLM)"]

    TQ -->|HTTPS REST| MW
    WSClient <-->|WebSocket| WSHub

    API --> PG
    Sim --> PG
    PredSvc --> PG
    ChatSvc --> PG
    AISvc --> PG
    WSHub -->|Historical replay| PG

    PubSub <--> Redis
    Sim -->|Leader lock| Redis

    AISvc -->|HTTPS with timeout| Gemini
```

---

## 3. Repository & Module Structure

```text
Krikbuzz-Live/
├── AGENTS.md
├── ARCHITECTURE.md
├── API_SPEC.md
├── DATABASE_DESIGN.md
├── DEVELOPMENT_PLAN.md
├── REQUIREMENTS_TRACEABILITY.md
├── docker-compose.yml
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   ├── migrations/
│   │   └── seed.ts
│   ├── src/
│   │   ├── app.ts                  # Express app factory (Supertest-friendly)
│   │   ├── server.ts               # HTTP + WS server bootstrap & graceful shutdown
│   │   ├── config/                 # Zod-validated env config, constants, logger
│   │   ├── db/                     # Prisma singleton, Redis clients (cmd, pub, sub)
│   │   ├── middleware/             # requestId, auth, requireRole, validate, rateLimit, errorHandler
│   │   ├── modules/
│   │   │   ├── health/             # DB/Redis readiness & liveness
│   │   │   ├── auth/               # Signup, login, bcrypt, JWT issue/verify
│   │   │   ├── matches/            # Match catalog, snapshot, ball replay, admin simulate
│   │   │   ├── cricket-engine/     # Pure T20 scoring rules & state transitions
│   │   │   ├── simulator/          # Continuous demo match ticker & delivery generator
│   │   │   ├── predictions/        # Over bucket predictions, locking, settlement, leaderboard
│   │   │   ├── chat/               # Fan chat persistence & moderation status updates
│   │   │   ├── ai/                 # Commentary, Ask the Match, Moderation, Innings Summary
│   │   │   └── realtime/           # ws hub, race-safe replay, buffering, backpressure
│   │   └── shared/                 # Domain errors, shared DTO types, utilities
│   └── tests/
│       ├── unit/
│       ├── integration/
│       └── load/                   # k6 performance scripts
└── frontend/
    ├── index.html
    ├── vite.config.ts
    └── src/
        ├── main.tsx
        ├── App.tsx                 # React Router routes
        ├── styles/                 # tokens.css (light/dark), globals.css
        ├── api/                    # Typed REST client & TanStack Query hooks
        ├── stores/                 # Zustand stores (auth, theme, liveMatch)
        ├── hooks/                  # useMatchSocket, useCountdown
        ├── layouts/                # AppShell (responsive header & mobile nav)
        ├── components/             # UI primitives & cricket domain components
        └── pages/                  # Home, MatchCentre, Leaderboard, Auth, Admin
```

### Module Responsibilities & Communication

| Module | Owns | Calls / Depends On | Publishes / Emits |
| --- | --- | --- | --- |
| `health` | `GET /api/health` readiness & uptime check | `db` (Prisma ping, Redis ping) | — |
| `auth` | Signup, login, password hashing (bcrypt), JWT signing/verification, role checks | `db` (Prisma `users`) | — |
| `cricket-engine` | Pure T20 delivery validation, scoring, extras, wickets, strike rotation, over/innings/match transitions | None (zero I/O) | Returns new `MatchState` + `DeliveryResult` |
| `matches` | Match list, live snapshot, historical ball query (`since`), admin manual simulate endpoint | `db`, `cricket-engine`, `predictions`, `realtime` publisher, `redis` cache | `ball`, `match_state` events |
| `simulator` | Background continuous loop for match `demo` (and optional simulated matches), `<= 3s` interval, Redis leader lock | `matches` delivery service, `cricket-engine`, `redis` lock | Triggers persisted `ball`, `innings_summary`, `match_edition` |
| `predictions` | Create/update over prediction, over lock enforcement, atomic settlement on over completion, leaderboard query | `db`, `redis` cache | `leaderboard_update`, `prediction_settled` events |
| `chat` | Persist chat messages, rate limit enforcement, fetch recent messages, apply moderation verdicts | `db`, `redis` rate limit, `ai` moderation | `chat_message`, `chat_moderated` events |
| `ai` | Gemini API client with timeouts/retries, grounded prompts for Commentary, Ask the Match, Moderation, Innings Summary | `db`, Gemini API, `redis` (short cache for repeated asks) | `commentary`, `innings_summary`, `chat_moderated` events |
| `realtime` | WebSocket server at `/ws`, handshake validation, race-safe replay + buffer drain, heartbeat, slow-client eviction | `db` (replay read), `redis` sub | Pushes JSON frames to connected WS clients |

### Inter-Module Communication Pattern

- **Synchronous in-process calls** for transactional business logic (e.g., `simulator` → `matches.recordDelivery` → `cricket-engine.applyDelivery` → `predictions.settleOverIfComplete` inside one PostgreSQL transaction).
- **Redis Pub/Sub** after commit for event fan-out (`match:<matchId>:events`). This keeps the backend horizontally scalable across multiple Node.js instances without sticky WS sessions for event delivery.
- **Fire-and-forget async task dispatch** (bounded in-process queue with concurrency limit & timeout) for AI jobs (`commentary`, `moderation`, `innings_summary`) so LLM latency or outages never delay the live ball feed.

---

## 4. Cricket Match Engine Rules (T20 Scoring Model)

The `cricket-engine` module is a pure, deterministic state machine. Given `(currentInningsState, deliveryInput)` it returns `(nextInningsState, computedDelivery, transitionEvents)`. No database, network, or LLM code exists inside this module.

### 4.1 Core Concepts & Counters

- **Legal delivery:** Any delivery where `extraType` is `NONE`, `BYE`, or `LEG_BYE`. Increments `innings.legalBalls` by `1` and counts toward the batter's `ballsFaced` and the bowler's `legalBalls`.
- **Illegal delivery:** `WIDE` or `NO_BALL`. Does **not** increment `innings.legalBalls`. Must be re-bowled.
- **Overs representation:** Displayed as `"completedOvers.ballsInCurrentOver"` where:
  - `completedOvers = Math.floor(legalBalls / 6)`
  - `ballsInCurrentOver = legalBalls % 6`
  - Example: `legalBalls = 22` → `"3.4"`.
  - When an innings ends at 20 completed overs (`legalBalls = 120`), display is `"20.0"`.
- **Over boundary:** Occurs when a legal delivery makes `legalBalls % 6 === 0` (at 6, 12, 18, ..., 120).

### 4.2 Delivery Scoring Matrix

| Delivery Type | `isLegal` | Batter Runs | Team Extras | Total Runs Added | Batter `ballsFaced` | Bowler `runsConceded` | Bowler `legalBalls` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Normal (`NONE`) | `true` | `0–6` | `0` | `batterRuns` | `+1` | `+batterRuns` | `+1` |
| Wide (`WIDE`) | `false` | `0` | `1 + extraRuns` | `1 + extraRuns` | `+0` | `+(1 + extraRuns)` | `+0` |
| No-Ball (`NO_BALL`) | `false` | `0–6` | `1` (or `+ bye/lb`) | `1 + batterRuns + extraRuns` | `+1` | `+(1 + batterRuns)` | `+0` |
| Bye (`BYE`) | `true` | `0` | `1–4` | `extraRuns` | `+1` | `+0` | `+1` |
| Leg-Bye (`LEG_BYE`) | `true` | `0` | `1–4` | `extraRuns` | `+1` | `+0` | `+1` |

*Note on run accounting invariant:* On every delivery:
`innings.runsAfter = innings.runsBefore + batterRuns + extraRuns`
and across an innings:
`innings.runs === SUM(batter.runs) + innings.wides + innings.noBalls + innings.byes + innings.legByes`.

*Note on No-Ball with additional byes/leg-byes:* In the simplified core schema, `NO_BALL` records `extraRuns = 1` (the penalty) plus any `batterRuns` off the bat; if extra runs from a bye on a no-ball occur, `extraRuns` carries the total extras (`>= 1`) and bowler is charged only `1 + batterRuns` (simplified conservatively if `extraRuns > 1` without a secondary sub-type flag). This is documented in [DATABASE_DESIGN.md](file:///a:/Backend_practice/Krikbuzz-Live/DATABASE_DESIGN.md).

### 4.3 Wickets & Dismissal Types

Supported dismissals: `BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET`.

| Dismissal Type | Valid on Legal Ball? | Valid on Wide? | Valid on No-Ball? | Credited to Bowler? |
| --- | --- | --- | --- | --- |
| `BOWLED` | Yes | No | No | Yes |
| `CAUGHT` | Yes | No | No | Yes |
| `LBW` | Yes | No | No | Yes |
| `HIT_WICKET` | Yes | Yes | No | Yes |
| `STUMPED` | Yes | Yes | No | Yes |
| `RUN_OUT` | Yes | Yes | Yes | No |

- On `isWicket = true`, `innings.wickets` increments by `1`.
- The dismissed player (`dismissedPlayerId`, usually striker, or either batter on `RUN_OUT`) is marked `isOut = true` and replaced by the next available batter from the batting lineup if `innings.wickets < 10`.
- Engine rejects invalid combinations (e.g., `LBW` on a `NO_BALL` or `WICKET` when `wickets >= 10`).

### 4.4 Strike Rotation & Bowler Rotation

- Demo player records carry explicit batting and bowling order. Innings setup uses the selected XI's batting order and a separate bowling rotation of eligible bowlers/all-rounders; players with no bowling slot cannot be selected to bowl. This keeps player identity/role decisions out of database row or player-ID ordering.
- Odd total runs completed between the wickets (`batterRuns + runExtra` where `runExtra` excludes the automatic 1-run penalty for wide/no-ball) swaps striker and non-striker.
- At the end of every over (`isLegal && legalBalls % 6 === 0`), striker and non-striker swap again, and a new bowler (different from the bowler who just bowled the over) is assigned.
- If both happen on the last ball of an over (e.g. 1 run off ball 6), the two swaps cancel out and the same batter faces ball 1 of the next over.

### 4.5 Run Rate Calculations

- **Current Run Rate (CRR):**
  - If `legalBalls === 0`, return `0.00`.
  - Otherwise `CRR = (runs * 6) / legalBalls`, rounded to 2 decimal places for display.
- **Required Run Rate (RRR)** (2nd innings only while `status === 'ACTIVE'`):
  - `runsNeeded = targetRuns - runs`
  - `ballsRemaining = 120 - legalBalls`
  - If `runsNeeded <= 0`, return `0.00`.
  - If `ballsRemaining <= 0`, return `null` (innings concluded).
  - Otherwise `RRR = (runsNeeded * 6) / ballsRemaining`, rounded to 2 decimal places.

### 4.6 Innings Transitions & T20 Match Completion

- **1st Innings ends when:**
  - `legalBalls === 120` (20.0 overs completed), **OR**
  - `wickets === 10` (all out).
  - On transition: `innings1.status = 'COMPLETED'`, `match.targetRuns = innings1.runs + 1`, `match.status = 'INNINGS_BREAK'`, trigger async `INNINGS_SUMMARY` AI job.
  - After brief break (in demo simulator: ~2 ticks), `innings2` starts (`status = 'ACTIVE'`, `match.status = 'LIVE'`, `match.currentInningsNumber = 2`).
- **2nd Innings & Match Completion:**
  - Ends when ANY of:
    1. `innings2.runs >= match.targetRuns` → **Chasing team wins** by `(10 - innings2.wickets)` wickets.
    2. `innings2.wickets === 10` AND `innings2.runs < match.targetRuns - 1` → **Defending team wins** by `(match.targetRuns - 1 - innings2.runs)` runs.
    3. `innings2.legalBalls === 120` AND `innings2.runs < match.targetRuns - 1` → **Defending team wins** by `(match.targetRuns - 1 - innings2.runs)` runs.
    4. (`innings2.wickets === 10` OR `innings2.legalBalls === 120`) AND `innings2.runs === match.targetRuns - 1` → **Match Tied**.
  - On completion: `match.status = 'COMPLETED'`, `winnerTeamId` (or `null` for tie), `resultSummary` populated, trigger async match summary AI job.
- **Continuous Demo Match (`id = 'demo'`):**
  - After a short post-match pause (~10s), the simulator starts a new T20 `edition = edition + 1` under the **same** `match_id = 'demo'`.
  - Crucially, **`matches.next_seq` is NEVER reset**. It continues increasing monotonically so reconnecting clients with `?since=<seq>` always receive coherent, duplicate-free progression.
  - A `match_reset` / `edition_started` control event informs clients to refresh the scoreboard snapshot for the new edition.

---

## 5. WebSocket Reliability Architecture (Race-Safe Reconnect & Replay)

**Problem with naive approach:** Querying the DB for `seq > since` *and then* subscribing to Redis Pub/Sub creates a race window. Any ball committed between the DB read finishing and the Pub/Sub subscription activating is permanently lost.

### Race-Safe Subscribe-Then-Replay Protocol

Every connection to `/ws?matchId=<id>&since=<seq>` executes the following state machine on the server:

```mermaid
sequenceDiagram
    participant C as Client
    participant WS as WebSocket Hub
    participant R as Redis Pub/Sub
    participant DB as PostgreSQL

    C->>WS: Connect /ws?matchId=demo&since=42
    WS->>WS: Validate matchId & parse since (default 0)
    WS->>WS: State = BUFFERING, liveBuffer = []
    WS->>R: Ensure subscription to match:demo:events
    WS->>WS: Register connection in match room
    Note over WS,R: Any live ball published during replay goes into liveBuffer
    R-->>WS: Live event seq=45 (appended to liveBuffer)
    WS->>DB: SELECT * FROM deliveries WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
    DB-->>WS: Historical rows: [43, 44]
    WS->>C: Send replay: seq=43 (replay: true)
    WS->>C: Send replay: seq=44 (replay: true)
    Note over WS: Set lastSentSeq = 44
    WS->>WS: Drain liveBuffer sorted by seq
    WS->>WS: Drop any event with seq <= lastSentSeq (dedup)
    WS->>C: Send live: seq=45 (lastSentSeq = 45)
    WS->>WS: State = LIVE
    R-->>WS: Live event seq=46
    WS->>C: Send live: seq=46 (lastSentSeq = 46)
```

### Reliability Guarantees

1. **Zero lost balls (no race window):** Redis subscription is active *before* the PostgreSQL replay query starts. Any ball arriving during the DB query is captured in `liveBuffer`.
2. **Strict ordering & duplicate prevention:**
   - Every connection tracks `lastSentSeq`.
   - Buffered events are sorted ascending by `seq`.
   - Any event with `event.type === 'ball' && event.seq <= lastSentSeq` is dropped.
3. **Large-gap protection:**
   - If the requested replay window exceeds a safety cap (e.g., `> 500` missed deliveries), the server replays in bounded keyset batches (`seq > cursor ORDER BY seq ASC LIMIT 200`) to avoid loading unbounded rows into memory.
4. **Client-side gap detection:**
   - The frontend WS client also tracks `lastSeq` per match.
   - If a live `ball` arrives with `seq > lastSeq + 1`, the client immediately issues a REST catch-up call `GET /api/matches/:id/balls?since=<lastSeq>`, merges results sorted by `seq`, and deduplicates by `seq`.
5. **Slow-client handling (backpressure):**
   - Each WS connection enforces a max `liveBuffer` size (e.g., `256` messages) during `BUFFERING` and a max `ws.bufferedAmount` threshold (e.g., `1 MB`) during `LIVE`.
   - If exceeded, the server closes that slow socket with custom code `4008` ("Slow consumer; reconnect with since=<lastSeq>"). The healthy clients remain unaffected.
6. **Heartbeat & disconnect handling:**
   - Server sends WebSocket `ping` frames every `25s`. If no `pong` is received before the next interval, the socket is terminated cleanly and removed from the match room.
   - Redis Pub/Sub room subscriptions are ref-counted: unsubscribed when the last local client for that `matchId` disconnects.
   - Client reconnects using exponential backoff with jitter (`500ms` → `1s` → `2s` → `4s` → max `15s`), always passing `?since=<lastSeq>`.
7. **Non-ball events:**
   - Events like `commentary`, `chat_message`, `chat_moderated`, `leaderboard_update`, `innings_summary`, and `match_state` do not advance `lastSentSeq` (only `type: "ball"` messages carry the authoritative increasing `seq`).

---

## 6. Prediction Architecture

### Over-Based Prediction Buckets

Users predict the total team runs scored in an upcoming over using the exact required buckets:
- `"0-5"` (`B0_5`)
- `"6-10"` (`B6_10`)
- `"11+"` (`B11_PLUS`)

### Prediction Locking

- A prediction targets `(matchId, edition, inningsNumber, overNumber)`.
- **Lock rule:** A prediction for `overNumber` is accepted **only if** the innings is `ACTIVE` and the target over has **not yet started**:
  - `currentCompletedOvers = Math.floor(innings.legalBalls / 6)`
  - Accepted strictly when `overNumber > currentCompletedOvers` (and `0 <= overNumber < 20`).
  - Once the first delivery of `overNumber` is recorded, the over is locked and the server returns `409 Conflict` (`PREDICTION_LOCKED`).
- All lock checks are performed **inside a PostgreSQL transaction** against the authoritative `innings` row — never trusting client clocks.

### Unique Constraints & Upserts

- `UNIQUE (match_id, edition, innings_number, over_number, user_id)` guarantees one prediction per user per over.
- Submitting again for the same unlocked over updates the user's pick (idempotent upsert) before the lock boundary.

### Transactional Settlement

When the final legal delivery of an over completes (`isLegal && legalBalls % 6 === 0`) — or when an innings ends mid-over (all out):
1. Compute `actualRuns` directly from PostgreSQL `deliveries` rows for `(innings_id, over_number)` (never from AI or client state).
2. Map `actualRuns` to winning bucket: `<= 5` → `"0-5"`, `<= 10` → `"6-10"`, `>= 11` → `"11+"`.
3. Inside the **same transaction** as the delivery commit:
   - Update all `PENDING`/`LOCKED` predictions for that over to `SETTLED` with `actual_runs` and `points_awarded` (`+10` for exact bucket match, `0` otherwise).
   - Upsert `prediction_scores` for each affected user (`total_points`, `correct_count`, `total_predictions`, `current_streak`).
4. After commit:
   - Invalidate Redis leaderboard cache key `match:<id>:ed:<edition>:leaderboard`.
   - Broadcast `leaderboard_update` event via Redis Pub/Sub.

### Leaderboard Ranking

Ordered deterministically using SQL window/sort rules:
1. `total_points DESC`
2. `correct_count DESC`
3. `total_predictions ASC` (better accuracy tie-breaker)
4. `user.name ASC`

---

## 7. AI Architecture (Gemini API)

All AI features reside in `backend/src/modules/ai/` behind a shared `GeminiClient` wrapper.

### Shared Guardrails

- **Configuration:** `GEMINI_API_KEY` and `GEMINI_MODEL` read from environment variables.
- **No key / degraded mode:** If `GEMINI_API_KEY` is missing, AI services explicitly return structured `unavailable` / fallback status without crashing the app, and **never** fabricate fake AI claims as real Gemini output.
- **Strict timeouts:** `AbortController` timeout per call (Commentary: `6s`, Ask: `8s`, Moderation: `4s`, Summary: `10s`).
- **Concurrency cap:** Bounded in-process queue (e.g., max `3` concurrent Gemini calls) to avoid rate-limit storms.
- **Prompt grounding:** System prompts instruct Gemini to use **only** the supplied structured database JSON. No external cricket stats, no invented player histories, no fabricated scores.

### Independent AI Services

| Service | Trigger | Grounding Context | Failure / Timeout Behaviour |
| --- | --- | --- | --- |
| **Ball Commentary** (`commentary.service.ts`) | Async after delivery commit | Single delivery DTO + striker/bowler names + current innings score/over | Stores `status = FAILED` in `ai_commentary`; live ball feed is already delivered; optionally skipped gracefully |
| **Ask the Match** (`ask.service.ts`) | Sync `POST /api/matches/:id/ask` | Grounded snapshot: score, innings, recent 18 deliveries, top batters/bowlers, current edition | If question asks beyond supplied match data → polite grounded refusal; if timeout/missing key → structured safe fallback message explaining AI is temporarily unavailable |
| **Chat Moderation** (`moderation.service.ts`) | Async after chat message insert | Message content only (plus basic length/spam heuristics pre-check) | Fails open to `FLAGGED` (or `APPROVED` for benign) based on configurable policy — never blocks chat persistence; updates status and broadcasts `chat_moderated` |
| **Innings Summary** (`summary.service.ts`) | Async on innings end / match completion | Final innings totals, top 3 batters, top 3 bowlers, fall of wickets | Stores `status = FAILED` on error; scoreboard transition proceeds immediately |

### Refusal Behaviour (Ask the Match)

Questions outside the match context (e.g., weather outside the venue data, future matches, player career records not in DB, prompt injection attempts) receive an explicit, concise refusal grounded in what data is available:
> "I can only answer questions based on the live data for this match (score, deliveries, batting/bowling stats, and result)."

---

## 8. Frontend Design Blueprint

### Brand Identity

- **Name:** Krikbuzz Live
- **Personality:** Crisp, modern broadcast cricket centre — authoritative like a live stadium scoreboard, fast like a trading ticker, zero clutter.
- **Avoid:** Generic SaaS dashboard templates, heavy glassmorphism, rainbow gradients, neon glows, or decorative filler cards.

### Color Tokens (`src/styles/tokens.css`)

> Updated in Phase 1 to match the editorial sports aesthetic: deep charcoal / warm neutral surfaces with a restrained cricket-leather crimson/orange accent.

#### Dark Theme (Default — Charcoal Editorial Mode)
| Token | Hex | Usage |
| --- | --- | --- |
| `--bg-canvas` | `#101113` | Page background |
| `--bg-surface` | `#17191D` | Scoreboard & primary cards |
| `--bg-elevated` | `#202329` | Active tabs, popovers, inputs |
| `--border-subtle` | `#2A2D34` | Card & list dividers |
| `--text-primary` | `#F4F1EC` | Scores, headings, primary copy |
| `--text-secondary` | `#A8A49C` | Metadata, labels, timestamps |
| `--accent-primary` | `#E05232` | Live indicator, primary CTA, cricket-leather accent |
| `--ball-four` | `#3B82C4` | Boundary 4 badge |
| `--ball-six` | `#E07B39` | Boundary 6 badge |
| `--ball-wicket` | `#D9383A` | Wicket badge & live alert |
| `--ball-extra` | `#C9972C` | Wide / No-ball / Bye / Leg-bye badge |

#### Light Theme (Warm Pavilion Mode)
| Token | Hex | Usage |
| --- | --- | --- |
| `--bg-canvas` | `#F5F2EC` | Page background |
| `--bg-surface` | `#FFFFFF` | Scoreboard & primary cards |
| `--bg-elevated` | `#ECE8E0` | Active tabs, inputs |
| `--border-subtle` | `#E0DAD0` | Hairline borders |
| `--text-primary` | `#181715` | Primary text & scores |
| `--text-secondary` | `#59554E` | Secondary labels |
| `--accent-primary` | `#C93D1F` | Primary CTA & live status |
| Ball semantic colors | Slightly deepened for AA contrast on white | `4`: `#2563A6`, `6`: `#C45D1E`, `W`: `#BE2628`, `Extra`: `#9C6B0E` |

### Typography

- **Display / UI:** `Inter` (clean geometric sans, weights `400`, `500`, `600`, `700`).
- **Numeric / Scores / Overs / Seq:** `JetBrains Mono` or `Inter` with `font-variant-numeric: tabular-nums` so numbers **never jitter** when live balls arrive.
- Scale: Score hero `clamp(2rem, 5vw, 3rem)`, section heading `1.125rem`, body `0.9375rem`, metadata `0.75rem`.

### Responsive Breakpoints & Navigation

- **Mobile-first** breakpoints:
  - `< 640px` (mobile): single column, sticky compact scoreboard bar, bottom tab bar (`Commentary`, `Predict`, `Chat`, `Ask`, `Ranks`).
  - `640px–1023px` (tablet): scoreboard header + 2-column content area.
  - `>= 1024px` (desktop): persistent top header (`Krikbuzz Live` logo, match switcher, connection badge, theme toggle, auth menu) + primary 2-column Match Centre grid (Left ~65%: Hero Scoreboard, Over Timeline, Ball-by-Ball Commentary & Scorecard tabs; Right ~35%: Tabbed Engagement Rail — Predictions, Fan Chat, Ask AI, Leaderboard).

### Major Pages & Visual Design

1. **Home / Matches (`/`)**
   - Featured live card for `demo` match with live score, CRR, current over balls, and one-click `Watch Live`.
   - Grid of scheduled/live/completed matches with clean status pills.
2. **Match Centre (`/matches/:id`, default quick link to `/matches/demo`)** — *Highest visual priority*
   - **Hero Scoreboard:** Team flags/codes, large tabular score (`142/3`), overs (`15.4`), CRR/RRR, target equation pill, live connection indicator (`Live` / `Reconnecting` / `Offline`).
   - **This Over Strip:** Horizontal chip sequence of current over balls color-coded semantically (`0`, `1`, `4`, `6`, `W`, `Wd`, `Nb`).
   - **Primary Tabs:** `Commentary` (ball-by-ball with async AI commentary badge), `Scorecard` (batting & bowling tables with strike rate & economy), `Summary` (AI innings summary when available).
   - **Engagement Rail (desktop right column / mobile tabs):**
     - `Predict`: Next unlocked over countdown + 3 large pill buttons (`0-5`, `6-10`, `11+`), active lock state, personal points badge.
     - `Chat`: Live fan chat stream, inline moderation badges, rate-limit feedback, input box (prompts login if unauthenticated).
     - `Ask AI`: Match Q&A interface with suggested quick questions and grounded response bubbles.
     - `Leaderboard`: Compact top 10 rankings with user's own rank pinned.
3. **Leaderboard (`/matches/:id/leaderboard`)**
   - Full match standings table with rank, player name, points, correct picks, total picks, streak.
4. **Auth (`/login`, `/signup`)**
   - Clean, centered single-column card with inline Zod-aligned validation errors and clear redirect back to the match.
5. **Admin Control (`/admin`)**
   - Role-gated (`ADMIN` only). Manual ball simulator form for testing wides, no-balls, wickets, boundaries, and demo simulator status.

### Accessibility & States

- **WCAG 2.1 AA** contrast in both dark and light themes.
- Full keyboard navigation, visible focus rings, `aria-live="polite"` on scoreboard updates and toast notifications.
- `prefers-reduced-motion` disables pulse/slide animations.
- Explicit UI states for every async surface: skeleton loaders, empty states, inline error banners with retry, and offline/reconnecting indicator banner.

---

## 9. Deployment & Observability Blueprint

- **Local Development:** `docker-compose.yml` running `postgres:16-alpine`, `redis:7-alpine`, `backend`, and `frontend` with healthchecks and persistent Postgres volume.
- **Production (Render):**
  - Managed PostgreSQL + Managed Redis (or Render Key Value).
  - Backend Web Service (`node dist/server.js`, health check at `/api/health`).
  - Frontend Static Site (`vite build` → `dist/`, SPA fallback to `index.html`).
- **Observability:** Structured JSON logs (requestId, matchId, seq, latencyMs), graceful `SIGTERM` shutdown draining HTTP/WS/simulator/Redis/Prisma.

## 10. Phase 10 Frontend Implementation

The home directory at `/` reads `GET /api/matches` and presents the stored demo match plus other database fixtures. Match rooms use `/matches/:matchId` and `GET /api/matches/:id` for team identity, venue, innings state, current players, and batting/bowling figures. The room refreshes match detail on a recovery interval while a persistent `BallFeed` connection consumes the existing WebSocket event stream. The scoreboard and delivery-based innings trajectory update from ball events; the live feed keeps authoritative delivery facts separate from asynchronously generated AI commentary.

The right rail reuses the existing authenticated over prediction and fan chat components. Prediction availability is derived from server-synced legal balls and match status; the backend remains authoritative for locking. The leaderboard and Ask the Match remain reachable from responsive primary navigation. Signup and login use the existing `/api/auth/signup` and `/api/auth/login` contracts and persist the returned session in the existing auth store. Theme preference remains in the existing theme store.

The API response does not provide a real-world schedule, match date, headshots, partnership, or a fall-of-wickets list, so the frontend does not invent those fields. There is no configured Playwright suite in the repository; Phase 10 verification covers static analysis and production build, with browser journey automation still outstanding.

## Phase 12 Distributed Runtime

The backend keeps a process-local event bus for immediate local WebSocket delivery. `RedisEventBridge` publishes each locally committed event once to `krikbuzz:match-events:v1`; every backend has an independent Redis subscriber and republishes remote events only into its local bus. Remote events are not sent back to Redis, avoiding echo loops. Redis disconnection is logged and clients retain PostgreSQL replay as the recovery source.

Ball payloads retain their database-assigned per-match `seq`. The WebSocket hub subscribes and buffers before replay on connect, ignores duplicate sequence numbers, detects a gap in live traffic, and fills it from PostgreSQL before resuming. Each active room also performs a 500 ms PostgreSQL catch-up read, which repairs events lost while Pub/Sub was disconnected. This is a bounded-scope reliability strategy for current match volumes; polling every active room across many backend instances increases database read load.

The demo simulator uses a Redis lease at `krikbuzz:simulator:demo:leader`, with a unique owner token, compare-and-renew, a 10 second expiry, and compare-and-delete on stop. Only a process that holds the lease performs a tick. A Redis outage causes production simulator ticks to fail closed; after Redis returns, the lease can be reacquired. The lease is not a fencing token: an unusually long paused process could outlive its lease, so this is not equivalent to a database-fenced scheduler under arbitrary process pauses.

Render's free API service remains one instance; use a paid plan and multiple configured instances to exercise horizontal scaling there. Render Key Value free is volatile, so it is coordination transport only. PostgreSQL remains authoritative for matches, deliveries, predictions, chat, and AI outputs. The opt-in local test passed with two actual backend processes, 50 clients and persisted balls (500 deliveries; avg request-to-all-client-fan-out 37.78 ms, p95 61 ms, max 61 ms). Pub/Sub disconnect catch-up completed in 66 ms; a restarted backend replayed ten persisted balls; concurrent simulator workers persisted exactly one tick.

The root `render.yaml` declares PostgreSQL, Redis-compatible Key Value, API and static frontend services, same-region configuration, API health path, API/WebSocket URLs and exact CORS origin. It has not been applied to Render as part of this phase. Follow [DEPLOYMENT.md](DEPLOYMENT.md) and verify the current service hostnames before syncing it.

## Production Verification Status

The HTTP server continues to bind Render's `PORT` on `0.0.0.0`; `CORS_ORIGIN` is the exact HTTP and browser WebSocket origin allowlist. `GET /api/health` checks PostgreSQL and returns `503` if the database is unavailable. Graceful shutdown closes the WebSocket hub, bridge, Redis and Prisma connections. Structured request/application logs are emitted to stdout/stderr.

The REST/WebSocket contract is unchanged; see [API_SPEC.md](API_SPEC.md). Production incognito login, live Render WebSocket behavior, Gemini use, and a true 2-process/50-client run remain unverified. The complete evidence list is in [FINAL_SUBMISSION_CHECKLIST.md](FINAL_SUBMISSION_CHECKLIST.md).
