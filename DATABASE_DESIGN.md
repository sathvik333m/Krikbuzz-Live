# Krikbuzz Live — Database Design Blueprint

> **Phase 0 Deliverable** — Relational schema design for PostgreSQL 16 + Prisma ORM.
>
> Source of truth: [ARCHITECTURE.md](file:///a:/Backend_practice/Krikbuzz-Live/ARCHITECTURE.md) and [API_SPEC.md](file:///a:/Backend_practice/Krikbuzz-Live/API_SPEC.md).

---

## 1. Design Goals

1. **PostgreSQL as the authoritative source of truth** for matches, deliveries, scores, predictions, chat, and AI artifacts.
2. **Support literal `match_id = 'demo'`** via a `TEXT` primary key on `matches`.
3. **Strictly monotonic, gap-free per-match sequence numbers (`seq`)** even under concurrent writes.
4. **Full relational integrity** with foreign keys, composite unique constraints, and check invariants.
5. **Fast reads for the hottest queries:** replay (`seq > since`), latest scorecard, over predictions, leaderboard ranking, and recent chat.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ predictions : submits
    users ||--o{ prediction_scores : accumulates
    users ||--o{ chat_messages : posts

    teams ||--o{ players : has
    teams ||--o{ matches : "team_a / team_b / winner"
    teams ||--o{ innings : "batting / bowling"

    matches ||--o{ innings : contains
    matches ||--o{ deliveries : records
    matches ||--o{ batting_stats : tracks
    matches ||--o{ bowling_stats : tracks
    matches ||--o{ predictions : hosts
    matches ||--o{ prediction_scores : ranks
    matches ||--o{ chat_messages : hosts
    matches ||--o{ ai_commentary : enriches

    innings ||--o{ deliveries : includes
    innings ||--o{ batting_stats : summarizes
    innings ||--o{ bowling_stats : summarizes

    players ||--o{ deliveries : "batter / non_striker / bowler"
    players ||--o{ batting_stats : records
    players ||--o{ bowling_stats : records

    deliveries ||--o| ai_commentary : describes
```

---

## 3. Enumerations

| Enum Name | Values | Notes |
| --- | --- | --- |
| `UserRole` | `USER`, `ADMIN` | Server-enforced RBAC for `/simulate` |
| `PlayerRole` | `BATTER`, `BOWLER`, `ALL_ROUNDER`, `WICKET_KEEPER` | Used for realistic lineup & simulator selection |
| `MatchFormat` | `T20` | Fixed T20 format |
| `MatchStatus` | `SCHEDULED`, `LIVE`, `INNINGS_BREAK`, `COMPLETED` | Drives UI badges & simulation transitions |
| `TossDecision` | `BAT`, `BOWL` | Determines 1st innings batting team |
| `InningsStatus` | `ACTIVE`, `COMPLETED` | Enforces active scoring & prediction rules |
| `ExtraType` | `NONE`, `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE` | Determines legality & bowler runs |
| `DismissalType` | `NONE`, `BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET` | Bowler credit rules |
| `PredictionBucket` | `B0_5`, `B6_10`, `B11_PLUS` | Mapped in API to `"0-5"`, `"6-10"`, `"11+"` |
| `PredictionStatus` | `PENDING`, `LOCKED`, `SETTLED`, `VOID` | Lifecycle of a user's over prediction |
| `ModerationStatus` | `PENDING`, `APPROVED`, `FLAGGED`, `REMOVED` | Async AI moderation outcome |
| `AiCommentaryKind` | `BALL`, `INNINGS_SUMMARY` | Supports both per-ball & innings summary |
| `AiJobStatus` | `PENDING`, `COMPLETED`, `FAILED` | Tracks async AI reliability honestly |

---

## 4. Table Definitions

### 4.1 `users`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK (CUID/UUID) | |
| `email` | `TEXT` | NOT NULL, UNIQUE | Stored lowercased & trimmed |
| `password_hash` | `TEXT` | NOT NULL | bcrypt hash (cost >= 10) |
| `name` | `TEXT` | NOT NULL | Display name |
| `role` | `UserRole` | NOT NULL, DEFAULT `'USER'` | Never assignable from public signup |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL | |

**Indexes:** Unique index on `email`.

### 4.2 `teams`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `code` | `TEXT` | NOT NULL, UNIQUE | e.g. `IND`, `AUS`, `ENG`, `SA` |
| `name` | `TEXT` | NOT NULL | Full team name |
| `short_name` | `TEXT` | NOT NULL | Compact scoreboard label |
| `primary_color` | `TEXT` | NOT NULL | Hex accent for team badge |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |

### 4.3 `players`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `team_id` | `TEXT` | NOT NULL, FK → `teams(id)` | |
| `name` | `TEXT` | NOT NULL | |
| `role` | `PlayerRole` | NOT NULL | |
| `batting_order` | `INT` | NOT NULL, DEFAULT `99` | Explicit selected-XI batting position; `99` means not in the selected lineup. |
| `bowling_order` | `INT` | NULL | Bowling rotation position; NULL means not selected for the bowling rotation. |
| `batting_style` | `TEXT` | NULL | e.g. `RHB`, `LHB` |
| `bowling_style` | `TEXT` | NULL | e.g. `RF`, `LB`, `SLA` |
| `jersey_number` | `INT` | NULL | |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |

**Indexes:** `idx_players_team_id (team_id)`, `idx_players_team_batting_order (team_id, batting_order)`.

### 4.4 `matches`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | **Explicitly supports `'demo'`** |
| `title` | `TEXT` | NOT NULL | e.g. `India vs Australia — T20 Simulation` |
| `format` | `MatchFormat` | NOT NULL, DEFAULT `'T20'` | |
| `venue` | `TEXT` | NOT NULL | |
| `team_a_id` | `TEXT` | NOT NULL, FK → `teams(id)` | |
| `team_b_id` | `TEXT` | NOT NULL, FK → `teams(id)` | |
| `toss_winner_id` | `TEXT` | NULL, FK → `teams(id)` | |
| `toss_decision` | `TossDecision` | NULL | |
| `status` | `MatchStatus` | NOT NULL, DEFAULT `'SCHEDULED'` | |
| `edition` | `INT` | NOT NULL, DEFAULT `1` | Increments when continuous `demo` match starts a fresh T20 |
| `current_innings_number` | `INT` | NOT NULL, DEFAULT `1` | `1` or `2` |
| `target_runs` | `INT` | NULL | Set when innings 1 completes (`innings1.runs + 1`) |
| `winner_team_id` | `TEXT` | NULL, FK → `teams(id)` | NULL for tie or incomplete |
| `result_summary` | `TEXT` | NULL | Deterministic engine text |
| `next_seq` | `INT` | NOT NULL, DEFAULT `0` | **Authoritative monotonic per-match ball counter (never reset)** |
| `is_demo` | `BOOL` | NOT NULL, DEFAULT `false` | True for `id = 'demo'` |
| `sim_enabled` | `BOOL` | NOT NULL, DEFAULT `false` | Whether background simulator drives this match |
| `sim_interval_ms` | `INT` | NOT NULL, DEFAULT `2500` | Must be `<= 3000` for `demo` |
| `started_at` | `TIMESTAMPTZ` | NULL | |
| `completed_at` | `TIMESTAMPTZ` | NULL | |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL | |

**Indexes:** `idx_matches_status (status)`, `idx_matches_sim_enabled (sim_enabled)`.

### 4.5 `innings`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `edition` | `INT` | NOT NULL, DEFAULT `1` | Matches `matches.edition` when created |
| `innings_number` | `INT` | NOT NULL | `1` or `2` |
| `batting_team_id` | `TEXT` | NOT NULL, FK → `teams(id)` | |
| `bowling_team_id` | `TEXT` | NOT NULL, FK → `teams(id)` | |
| `status` | `InningsStatus` | NOT NULL, DEFAULT `'ACTIVE'` | |
| `runs` | `INT` | NOT NULL, DEFAULT `0` | Total team runs |
| `wickets` | `INT` | NOT NULL, DEFAULT `0` | `0..10` |
| `legal_balls` | `INT` | NOT NULL, DEFAULT `0` | `0..120` |
| `wides` | `INT` | NOT NULL, DEFAULT `0` | Team wide runs |
| `no_balls` | `INT` | NOT NULL, DEFAULT `0` | Team no-ball penalty runs |
| `byes` | `INT` | NOT NULL, DEFAULT `0` | |
| `leg_byes` | `INT` | NOT NULL, DEFAULT `0` | |
| `target_runs` | `INT` | NULL | Populated for innings 2 |
| `current_striker_id` | `TEXT` | NULL, FK → `players(id)` | |
| `current_non_striker_id` | `TEXT` | NULL, FK → `players(id)` | |
| `current_bowler_id` | `TEXT` | NULL, FK → `players(id)` | |
| `started_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |
| `completed_at` | `TIMESTAMPTZ` | NULL | |

**Unique Constraint:** `uq_innings_match_edition_num (match_id, edition, innings_number)`.

### 4.6 `deliveries` (Balls)
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `edition` | `INT` | NOT NULL, DEFAULT `1` | |
| `innings_id` | `TEXT` | NOT NULL, FK → `innings(id)` ON DELETE CASCADE | |
| `seq` | `INT` | NOT NULL | Strictly increasing per `match_id` |
| `innings_number` | `INT` | NOT NULL | `1` or `2` |
| `over_number` | `INT` | NOT NULL | `0..19` (0-based over index) |
| `ball_in_over` | `INT` | NOT NULL | `1..6` |
| `is_legal` | `BOOL` | NOT NULL | False for `WIDE` / `NO_BALL` |
| `batter_id` | `TEXT` | NOT NULL, FK → `players(id)` | |
| `non_striker_id` | `TEXT` | NOT NULL, FK → `players(id)` | |
| `bowler_id` | `TEXT` | NOT NULL, FK → `players(id)` | |
| `batter_runs` | `INT` | NOT NULL, DEFAULT `0` | Runs off bat |
| `extra_type` | `ExtraType` | NOT NULL, DEFAULT `'NONE'` | |
| `extra_runs` | `INT` | NOT NULL, DEFAULT `0` | |
| `total_runs` | `INT` | NOT NULL | `batter_runs + extra_runs` |
| `is_wicket` | `BOOL` | NOT NULL, DEFAULT `false` | |
| `dismissal_type` | `DismissalType` | NOT NULL, DEFAULT `'NONE'` | |
| `dismissed_player_id` | `TEXT` | NULL, FK → `players(id)` | |
| `fielder_id` | `TEXT` | NULL, FK → `players(id)` | |
| `innings_runs_after` | `INT` | NOT NULL | Running snapshot |
| `innings_wickets_after` | `INT` | NOT NULL | Running snapshot |
| `innings_legal_balls_after` | `INT` | NOT NULL | Running snapshot |
| `over_display` | `TEXT` | NOT NULL | e.g. `"3.4"` |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |

**Unique Constraint:** `uq_deliveries_match_seq (match_id, seq)`.
**Indexes:**
- `idx_deliveries_match_seq_asc (match_id, seq ASC)` — primary replay query (`WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`).
- `idx_deliveries_innings_over (innings_id, over_number)` — transactional prediction settlement sum.

### 4.7 `batting_stats`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `innings_id` | `TEXT` | NOT NULL, FK → `innings(id)` ON DELETE CASCADE | |
| `player_id` | `TEXT` | NOT NULL, FK → `players(id)` | |
| `batting_order` | `INT` | NOT NULL | `1..11` |
| `runs` | `INT` | NOT NULL, DEFAULT `0` | |
| `balls_faced` | `INT` | NOT NULL, DEFAULT `0` | Excludes wides |
| `fours` | `INT` | NOT NULL, DEFAULT `0` | |
| `sixes` | `INT` | NOT NULL, DEFAULT `0` | |
| `is_out` | `BOOL` | NOT NULL, DEFAULT `false` | |
| `dismissal_type` | `DismissalType` | NULL | |
| `dismissal_text` | `TEXT` | NULL | e.g. `c Smith b Starc` |
| `bowler_id` | `TEXT` | NULL, FK → `players(id)` | Credited bowler if applicable |
| `fielder_id` | `TEXT` | NULL, FK → `players(id)` | |

**Unique Constraint:** `uq_batting_stats_innings_player (innings_id, player_id)`.

### 4.8 `bowling_stats`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `innings_id` | `TEXT` | NOT NULL, FK → `innings(id)` ON DELETE CASCADE | |
| `player_id` | `TEXT` | NOT NULL, FK → `players(id)` | |
| `legal_balls` | `INT` | NOT NULL, DEFAULT `0` | |
| `maidens` | `INT` | NOT NULL, DEFAULT `0` | |
| `runs_conceded` | `INT` | NOT NULL, DEFAULT `0` | Excludes byes & leg-byes |
| `wickets` | `INT` | NOT NULL, DEFAULT `0` | Excludes run-outs |
| `wides` | `INT` | NOT NULL, DEFAULT `0` | Count of wide deliveries |
| `no_balls` | `INT` | NOT NULL, DEFAULT `0` | Count of no-ball deliveries |

**Unique Constraint:** `uq_bowling_stats_innings_player (innings_id, player_id)`.

### 4.9 `predictions`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `edition` | `INT` | NOT NULL, DEFAULT `1` | |
| `innings_number` | `INT` | NOT NULL | `1` or `2` |
| `over_number` | `INT` | NOT NULL | `0..19` |
| `user_id` | `TEXT` | NOT NULL, FK → `users(id)` ON DELETE CASCADE | |
| `bucket` | `PredictionBucket` | NOT NULL | `B0_5`, `B6_10`, `B11_PLUS` |
| `status` | `PredictionStatus` | NOT NULL, DEFAULT `'PENDING'` | |
| `actual_runs` | `INT` | NULL | Set on settlement |
| `points_awarded` | `INT` | NOT NULL, DEFAULT `0` | `10` if matched, else `0` |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |
| `settled_at` | `TIMESTAMPTZ` | NULL | |

**Unique Constraint:** `uq_predictions_user_over (match_id, edition, innings_number, over_number, user_id)`.
**Indexes:** `idx_predictions_settle (match_id, edition, innings_number, over_number, status)`.

### 4.10 `prediction_scores`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `edition` | `INT` | NOT NULL, DEFAULT `1` | |
| `user_id` | `TEXT` | NOT NULL, FK → `users(id)` ON DELETE CASCADE | |
| `total_points` | `INT` | NOT NULL, DEFAULT `0` | |
| `correct_count` | `INT` | NOT NULL, DEFAULT `0` | |
| `total_predictions` | `INT` | NOT NULL, DEFAULT `0` | |
| `current_streak` | `INT` | NOT NULL, DEFAULT `0` | |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL | |

**Unique Constraint:** `uq_prediction_scores_match_user (match_id, edition, user_id)`.
**Indexes:** `idx_prediction_scores_rank (match_id, edition, total_points DESC, correct_count DESC, total_predictions ASC)`.

### 4.11 `chat_messages`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `user_id` | `TEXT` | NOT NULL, FK → `users(id)` ON DELETE CASCADE | |
| `content` | `TEXT` | NOT NULL | Max 500 chars enforced by Zod |
| `moderation_status` | `ModerationStatus` | NOT NULL, DEFAULT `'PENDING'` | Updated asynchronously |
| `moderation_reason` | `TEXT` | NULL | Short reason if flagged/removed |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |
| `moderated_at` | `TIMESTAMPTZ` | NULL | |

**Indexes:** `idx_chat_messages_match_time (match_id, created_at DESC)`.

### 4.12 `ai_commentary`
| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | PK | |
| `match_id` | `TEXT` | NOT NULL, FK → `matches(id)` ON DELETE CASCADE | |
| `delivery_id` | `TEXT` | NULL, UNIQUE, FK → `deliveries(id)` ON DELETE CASCADE | Present for `kind = 'BALL'` |
| `innings_id` | `TEXT` | NULL, FK → `innings(id)` ON DELETE CASCADE | Present for `kind = 'INNINGS_SUMMARY'` |
| `seq` | `INT` | NULL | Denormalized ball `seq` for quick lookup |
| `kind` | `AiCommentaryKind` | NOT NULL | `BALL` or `INNINGS_SUMMARY` |
| `content` | `TEXT` | NOT NULL, DEFAULT `''` | Grounded Gemini output |
| `model` | `TEXT` | NOT NULL | e.g. `gemini-3.5-flash-lite` |
| `status` | `AiJobStatus` | NOT NULL, DEFAULT `'PENDING'` | |
| `error_message` | `TEXT` | NULL | Stored on failure/timeout |
| `latency_ms` | `INT` | NULL | Observability |
| `created_at` | `TIMESTAMPTZ` | NOT NULL, DEFAULT `now()` | |
| `completed_at` | `TIMESTAMPTZ` | NULL | |

**Indexes:** `idx_ai_commentary_match_seq (match_id, seq DESC)`.

---

## 5. Per-Match Sequence Allocation Strategy

Every delivery on a match must have a **unique, strictly increasing, gap-free integer `seq`** scoped to that `match_id`.

### Why Not a Global PostgreSQL `SEQUENCE`?
- A global sequence interleaves matches (match A gets `1, 4, 7`, match B gets `2, 3, 5`), which makes gap detection (`seq === lastSeq + 1`) impossible per match.
- PostgreSQL sequences can also leave gaps on rolled-back transactions.

### Why Not `SELECT MAX(seq) + 1`?
- Two concurrent writers (e.g., simulator tick + admin manual simulate) read the same `MAX(seq)` and collide on insert.

### Selected Strategy: Transactional Row Lock on `matches.next_seq`

Inside `prisma.$transaction(async (tx) => { ... })`:

```sql
UPDATE matches
SET next_seq = next_seq + 1, updated_at = now()
WHERE id = $1
RETURNING next_seq;
```

1. PostgreSQL acquires a row-level lock on the single `matches` row for `match_id`.
2. Concurrent writes to the **same** match serialize cleanly and receive strictly consecutive integers (`42`, `43`, `44`).
3. Concurrent writes to **different** matches do not block each other at all.
4. If the delivery transaction rolls back (e.g., invalid wicket rule), `next_seq` rolls back with it — **zero gaps**.
5. `UNIQUE (match_id, seq)` on `deliveries` acts as an unbreakable database-level safety net.

### Demo Match Continuity (`match_id = 'demo'`)
- When the `demo` match finishes innings 2, a new T20 starts with `edition = edition + 1` and new `innings` rows (`innings_number = 1, 2`).
- **`matches.next_seq` is NEVER reset to 0.** Clients holding `?since=248` continue to receive `249, 250, ...` without stalling or colliding.

---

## 6. Seed Data Strategy (`prisma/seed.ts`)

Idempotent upsert seed (implemented in Phase 2 at [seed.ts](file:///a:/Backend_practice/Krikbuzz-Live/backend/prisma/seed.ts)) creating:
1. Default `ADMIN` account (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`) and demo fan `USER` account (`SEED_FAN_EMAIL` / `SEED_FAN_PASSWORD`) hashed with `bcryptjs` (cost 10) — never committing real passwords.
2. 4 teams (`IND`, `AUS`, `ENG`, `SA`) with 11 realistic players each (44 total).
3. The always-running live match with literal `id = 'demo'`, `is_demo = true`, `sim_enabled = true`, `sim_interval_ms = 2500`, `status = 'LIVE'`, initialized `innings` #1, batting lineup rows, and opening bowler row.
4. Secondary scheduled match (`eng-vs-sa-t20`) for match list UX in later phases.

## 7. Implementation Status (Phase 2)

- Prisma schema implemented at [schema.prisma](file:///a:/Backend_practice/Krikbuzz-Live/backend/prisma/schema.prisma).
- Initial migration created and applied: `backend/prisma/migrations/20261221171548_init/migration.sql`.
- Prisma singleton exported from [prisma.ts](file:///a:/Backend_practice/Krikbuzz-Live/backend/src/db/prisma.ts).
- All database relationships, unique constraints, invalid FK rejections, duplicate predictions, per-match ball sequence uniqueness, ordered `since` queries, and seed idempotency are verified in [database.test.ts](file:///a:/Backend_practice/Krikbuzz-Live/backend/tests/database.test.ts).
