# Krikbuzz Live — API & WebSocket Specification

> **Phase 0 Deliverable** — Strict API contract specification.
>
> All required endpoints, request fields, response fields, prediction buckets, and WebSocket message shapes from [AGENTS.md](file:///a:/Backend_practice/Krikbuzz-Live/AGENTS.md) are preserved verbatim.

---

## 1. Conventions

- **Base URL:** `/api`
- **Content-Type:** `application/json`
- **Authentication:** `Authorization: Bearer <jwt>` for protected routes.
- **Validation:** Every request body, query string, and path param is validated with **Zod**. Validation failures return `400 Bad Request`.
- **Standard Error Shape:**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Invalid prediction bucket",
      "details": []
    }
  }
  ```
- **Common Status Codes:**
  - `200 OK` / `201 Created` — Success
  - `400 Bad Request` — Zod validation error / illegal cricket rule input
  - `401 Unauthorized` — Missing or invalid JWT
  - `403 Forbidden` — Authenticated user lacks required role (e.g., non-admin calling `/simulate`)
  - `404 Not Found` — Match or resource does not exist
  - `409 Conflict` — Duplicate email or locked prediction over
  - `429 Too Many Requests` — Redis-backed rate limit exceeded
  - `500 Internal Server Error` — Unexpected server error (stack traces never leaked)

---

## 2. REST Endpoints

### 2.1 Health Check

#### `GET /api/health`
- **Auth:** Public
- **Purpose:** Liveness health check.
- **Responses:**
  - `200 OK`:
    ```json
    {
      "status": "ok"
    }
    ```

---

### 2.2 Authentication

#### `POST /api/auth/signup`
- **Auth:** Public (rate-limited)
- **Request Body:**
  ```json
  {
    "email": "fan@example.com",
    "password": "StrongPassword123!",
    "name": "Aarav Sharma"
  }
  ```
- **Responses:**
  - `201 Created`:
    ```json
    {
      "token": "eyJhbGciOiJIUzI1NiIs...",
      "user": {
        "id": "clx...",
        "email": "fan@example.com",
        "name": "Aarav Sharma",
        "role": "USER",
        "createdAt": "2026-12-21T16:45:00.000Z"
      }
    }
    ```
  - `400 Bad Request` — Invalid email / password shorter than 8 or longer than 128 characters / empty or invalid name. Signup passwords do not require a specific mix of letters, digits, or symbols.
  - `409 Conflict` — Email already registered.

#### `POST /api/auth/login`
- **Auth:** Public (rate-limited)
- **Request Body:**
  ```json
  {
    "email": "fan@example.com",
    "password": "StrongPassword123!"
  }
  ```
- **Responses:**
  - `200 OK`:
    ```json
    {
      "token": "eyJhbGciOiJIUzI1NiIs...",
      "user": {
        "id": "clx...",
        "email": "fan@example.com",
        "name": "Aarav Sharma",
        "role": "USER",
        "createdAt": "2026-12-21T16:45:00.000Z"
      }
    }
    ```
  - `401 Unauthorized` — Invalid email or password (generic message to prevent account enumeration).

#### `POST /api/auth/change-password`
- **Auth:** Required (`Authorization: Bearer <jwt>`; rate-limited)
- **Request Body:** `{ "currentPassword": "old-password", "newPassword": "new-password" }`
- The new password must be 8–128 characters and differ from the current password. The backend verifies the current password and stores only a bcrypt hash.
- **Responses:** `200 OK` with `{ "message": "Password changed successfully" }`; `400 Bad Request` for invalid input; `401 Unauthorized` for a missing/invalid token or incorrect current password; `429 Too Many Requests` when rate-limited.

---

### 2.3 Matches & Deliveries

#### `GET /api/matches`
- **Auth:** Public
- **Purpose:** Lists all matches including the always-running `demo` match with compact live score summary.
- **Response `200 OK`:**
  ```json
  {
    "matches": [
      {
        "id": "demo",
        "title": "India vs Australia — Live T20",
        "format": "T20",
        "venue": "Wankhede Stadium, Mumbai",
        "status": "LIVE",
        "edition": 1,
        "isDemo": true,
        "currentInningsNumber": 1,
        "lastSeq": 94,
        "targetRuns": null,
        "resultSummary": null,
        "teamA": { "id": "t_ind", "code": "IND", "name": "India", "shortName": "IND", "primaryColor": "#2563EB" },
        "teamB": { "id": "t_aus", "code": "AUS", "name": "Australia", "shortName": "AUS", "primaryColor": "#EAB308" },
        "currentInnings": {
          "inningsNumber": 1,
          "battingTeamCode": "IND",
          "runs": 142,
          "wickets": 3,
          "legalBalls": 94,
          "overs": "15.4",
          "crr": 9.06,
          "rrr": null
        }
      }
    ]
  }
  ```

#### `GET /api/matches/:id/balls?since=<seq>`
- **Auth:** Public
- **Query Params:**
  - `since` (optional integer, default `0`, must be `>= 0`). Returns all deliveries with `seq > since` ordered strictly ascending.
  - `edition` (optional positive integer). When provided, restricts the result to that match edition; `lastSeq` remains the match-wide cursor. Omit it for the original all-editions behavior.
- **Response `200 OK`:**
  ```json
  {
    "matchId": "demo",
    "since": 92,
    "lastSeq": 94,
    "balls": [
      {
        "type": "ball",
        "matchId": "demo",
        "edition": 1,
        "seq": 93,
        "inningsNumber": 1,
        "overNumber": 15,
        "ballInOver": 3,
        "overDisplay": "15.3",
        "isLegal": true,
        "batter": { "id": "p_1", "name": "V. Kohli" },
        "bowler": { "id": "p_2", "name": "M. Starc" },
        "batterRuns": 4,
        "extraType": "NONE",
        "extraRuns": 0,
        "totalRuns": 4,
        "isWicket": false,
        "dismissalType": "NONE",
        "score": {
          "runs": 141,
          "wickets": 3,
          "legalBalls": 93,
          "overs": "15.3",
          "crr": 9.10,
          "rrr": null
        },
        "commentary": "Crisp cover drive racing across the outfield for four!",
        "createdAt": "2026-12-21T16:44:55.000Z"
      }
    ]
  }
  ```
- **Errors:** `400 Bad Request` (invalid `since`), `404 Not Found` (unknown match ID).

#### Supplemental Read Endpoints (Additive — Non-Breaking)
To power rich Match Centre views without altering required endpoints:
- `GET /api/matches/:id` — Full match snapshot (both innings, batting & bowling scorecards, active batters/bowler, AI innings summaries).
- `GET /api/matches/:id/chat?limit=50` — Recent fan chat messages (public read; excludes `REMOVED` messages).

---

### 2.4 Predictions & Leaderboard

#### `POST /api/matches/:id/predictions`
- **Auth:** Required (`USER` or `ADMIN`)
- **Request Body:**
  ```json
  {
    "innings": 1,
    "over": 16,
    "bucket": "6-10"
  }
  ```
  - `bucket` **MUST** be one of: `"0-5"`, `"6-10"`, `"11+"`.
  - `over` is `0..19` (0-indexed; UI displays `Over 17` for `over: 16`).
- **Response `201 Created`:**
  ```json
  {
    "prediction": {
      "id": "pred_1",
      "matchId": "demo",
      "edition": 1,
      "innings": 1,
      "over": 16,
      "bucket": "6-10",
      "status": "PENDING",
      "actualRuns": null,
      "pointsAwarded": 0,
      "createdAt": "2026-12-21T16:45:00.000Z",
      "settledAt": null
    }
  }
  ```
- **Errors:**
  - `400 Bad Request` — Invalid bucket or out-of-range over.
  - `401 Unauthorized` — Missing/invalid JWT.
  - `404 Not Found` — Match not found.
  - `409 Conflict` — Target over has already started/locked or innings is not active (`PREDICTION_LOCKED`).

#### `GET /api/matches/:id/leaderboard`
- **Auth:** Public
- **Response `200 OK`:**
  ```json
  {
    "matchId": "demo",
    "edition": 1,
    "leaderboard": [
      {
        "rank": 1,
        "userId": "clx...",
        "name": "Aarav Sharma",
        "totalPoints": 40,
        "correctCount": 4,
        "totalPredictions": 6,
        "currentStreak": 2
      }
    ]
  }
  ```
- **Errors:** `404 Not Found` (unknown match ID).

---

### 2.5 Fan Chat

#### `POST /api/matches/:id/chat`
- **Auth:** Required (`USER` or `ADMIN`)
- **Rate Limit:** Five messages per ten seconds per user per match. Redis is used when available; the documented fallback is process-local fixed-window limiting.
- **Request Body:**
  ```json
  {
    "text": "What a shot through the covers!"
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "message": {
      "id": "msg_1",
      "matchId": "demo",
      "userId": "clx...",
      "userName": "Aarav Sharma",
      "text": "What a shot through the covers!",
      "moderationStatus": "APPROVED",
      "createdAt": "2026-12-21T16:45:00.000Z"
    }
  }
  ```
  *Note: Gemini moderation currently runs synchronously before persistence. Rejected messages return `422 CONTENT_REJECTED`; provider timeouts/unavailability fail closed with `503 MODERATION_UNAVAILABLE`. Approved messages are persisted and then broadcast as `chat_message`.*
- **Errors:** `400 Bad Request` (empty or > 500 chars), `401 Unauthorized`, `404 Not Found`, `422 Unprocessable Entity` (moderation rejection), `429 Too Many Requests`, `503 Service Unavailable` (moderation provider unavailable).

---

### 2.6 Ask the Match (AI Q&A)

#### `POST /api/matches/:id/ask`
- **Auth:** Public (or authenticated; rate-limited per IP/user via Redis to protect Gemini quota — decision noted in final report)
- **Request Body:**
  ```json
  {
    "question": "Who has scored the most runs in this innings?"
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "answer": "V. Kohli leads the current innings with 54* off 36 balls, including 6 fours and 2 sixes."
  }
  ```
- **Grounding & Safety:** Answer is generated strictly from PostgreSQL match facts. Out-of-scope questions receive a polite refusal in `{ answer }`.
- **Errors:** `400 Bad Request` (empty or > 300 chars), `404 Not Found`, `429 Too Many Requests`.

---

### 2.7 Admin Simulation

#### `POST /api/matches/:id/simulate`
- **Auth:** **Required — `ADMIN` role only.** Unauthenticated requests return `401`; authenticated `USER` requests return `403 Forbidden`.
- **Purpose:** Manually inject a specific delivery into a live match (for deterministic testing, demos, and edge-case verification such as wides, no-balls, wickets, overs, and match completion).
- **Request Body (optional fields default to valid random delivery if omitted):**
  ```json
  {
    "batterRuns": 4,
    "extraType": "NONE",
    "extraRuns": 0,
    "isWicket": false,
    "dismissalType": "NONE"
  }
  ```
- **Response `201 Created`:** Returns the newly persisted `ball` payload (same shape as `GET /api/matches/:id/balls` item) with its unique monotonic `seq`.
- **Errors:** `400 Bad Request` (illegal cricket rule input), `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict` (match already completed).

---

## 3. WebSocket Specification

### Connection URL
```text
/ws?matchId=<id>&since=<seq>
```
- `matchId`: required (e.g. `demo`). Missing or unknown `matchId` closes with code `4004`.
- `since`: optional non-negative integer (default `0`). Invalid value closes with code `4000`.

### Server → Client Messages

#### 1. Delivery Event (`type: "ball"`) — *Required Shape*
Every delivery message **must** include `type: "ball"` and increasing integer `seq`:
```json
{
  "type": "ball",
  "matchId": "demo",
  "edition": 1,
  "seq": 95,
  "replay": false,
  "inningsNumber": 1,
  "overNumber": 15,
  "ballInOver": 5,
  "overDisplay": "15.5",
  "isLegal": true,
  "batter": { "id": "p_1", "name": "V. Kohli" },
  "bowler": { "id": "p_2", "name": "M. Starc" },
  "batterRuns": 6,
  "extraType": "NONE",
  "extraRuns": 0,
  "totalRuns": 6,
  "isWicket": false,
  "dismissalType": "NONE",
  "score": {
    "runs": 148,
    "wickets": 3,
    "legalBalls": 95,
    "overs": "15.5",
    "crr": 9.35,
    "rrr": null
  },
  "createdAt": "2026-12-21T16:45:02.000Z"
}
```

#### 2. Async AI Commentary (`type: "commentary"`)
```json
{
  "type": "commentary",
  "matchId": "demo",
  "seq": 95,
  "content": "Massive hit! Launched over long-on for a towering six.",
  "status": "COMPLETED"
}
```

#### 3. Chat Events (`type: "chat_message"` / `type: "chat_moderated"`)
```json
{
  "type": "chat_message",
  "matchId": "demo",
  "message": {
    "id": "msg_1",
    "matchId": "demo",
    "userId": "clx...",
    "userName": "Aarav Sharma",
    "text": "What a shot!",
    "createdAt": "2026-12-21T16:45:00.000Z"
  }
}
```
```json
{
  "type": "chat_moderated",
  "matchId": "demo",
  "messageId": "msg_1",
  "moderationStatus": "APPROVED",
  "moderationReason": null
}
```

#### 4. Leaderboard Update (`type: "leaderboard_update"`)
```json
{
  "type": "leaderboard_update",
  "matchId": "demo",
  "edition": 1,
  "settledOver": 15
}
```

#### 5. Innings Summary / Match State (`type: "innings_summary"` / `type: "match_state"`)
```json
{
  "type": "match_state",
  "matchId": "demo",
  "edition": 2,
  "status": "LIVE",
  "currentInningsNumber": 1,
  "targetRuns": null,
  "resultSummary": null
}
```

### Close Codes
| Code | Meaning | Client Action |
| --- | --- | --- |
| `1000` | Normal close | Stop reconnecting |
| `4000` | Invalid query params (`since`) | Do not auto-retry without fixing URL |
| `4004` | Unknown `matchId` | Show match not found state |
| `4008` | Slow consumer / backpressure exceeded | Reconnect with backoff using `?since=<lastSeq>` |
| `1006` / network | Unexpected drop | Reconnect with exponential backoff + jitter using `?since=<lastSeq>` |

### Distributed Delivery Notes (Phase 12; contract unchanged)

- PostgreSQL commits each delivery and its increasing per-match sequence before the event is published.
- Each backend publishes local events to the shared Redis channel `krikbuzz:match-events:v1`; remote events are delivered to that instance's local WebSocket hub and are not republished.
- Redis Pub/Sub is transient. PostgreSQL remains the source of truth; reconnect replay, live-gap recovery, and a 500 ms active-room catch-up read recover missed ball events.
- Ball sequence order is enforced per WebSocket client. A gap is filled from persisted rows before the session returns to live delivery.
- Redis owns a short simulator leader lease. No public REST or WebSocket payload fields were changed for Phase 12.
