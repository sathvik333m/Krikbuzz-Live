# Final Submission Checklist

Status as of 2026-12-24. A checked item has evidence from this workspace; unchecked items remain unverified or blocked.

## Build and contract

- [x] `render.yaml` parses as YAML and preserves the documented REST/WebSocket paths.
- [x] Backend TypeScript check and ESLint passed during Phase 12 implementation.
- [ ] Full backend test suite passes. With local PostgreSQL and Redis running, 70 tests passed and 1 AI test failed because Gemini returned HTTP 429 and the test timed out at 5 seconds. Backend and frontend production builds, backend typecheck and lint passed.
- [x] Existing local PostgreSQL migrations applied (`No pending migrations`) and the seed completed. A disposable fresh-database migration remains unverified.

## Redis and distributed delivery

- [x] Redis Pub/Sub bridge implemented with separate publisher/subscriber clients, source tags to avoid echo, reconnect subscription handling, and graceful close.
- [x] Redis simulator leader lease implemented; production startup requires `REDIS_URL` and Redis failure prevents a process from ticking.
- [x] WebSocket live-gap recovery reads PostgreSQL; active rooms run a 500 ms catch-up query.
- [x] Redis integration test passed against local Docker Redis: 50 clients across two actual backend processes, ten persisted balls each (500 initial deliveries), ordered without gaps or duplicates. Request-to-all-client-fan-out latency: avg 37.78 ms, p95 61 ms, max 61 ms.
- [x] Terminated both Redis Pub/Sub subscriber connections mid-match; PostgreSQL catch-up recovered the next ball to all clients in 66 ms, with no missing or duplicate sequence.
- [x] Restarted one backend and reconnected 25 clients from `since=0`; all ten persisted balls replayed in order and the next live ball arrived once.
- [x] Started two simulator worker processes concurrently against one match; exactly one tick was persisted. Lease key is scoped by match ID and initial Redis connection is awaited before acquiring leadership.

## Hosting and browser evaluation

- [x] Render Blueprint defines PostgreSQL, Render Key Value, API and static frontend in Oregon; API receives internal datastore URLs.
- [x] Health path, HTTPS/WSS endpoints, SPA rewrite, CORS origin and simulator interval are configured in `render.yaml`.
- [ ] Apply/sync this Blueprint against the current Render services and confirm the actual generated hosts and environment variables.
- [ ] Confirm `/api/health` and `/api/matches` on the deployed API.
- [ ] Verify the public frontend in an incognito browser.
- [ ] Verify signup/login, prediction, leaderboard persistence, moderated chat, AI Q&A, WebSocket delivery and reconnect replay on the deployed build.
- [ ] Verify two-instance behavior through the public hosting proxy.
- [ ] Confirm the Git repository is public and the relevant Render services deploy from the intended `main` branch.

## Secrets and data

- [x] `.env` and `backend/.env` are ignored by `.gitignore`; `.env.example` contains placeholders only.
- [ ] Complete a full Git-history secret scan with a dedicated scanner and remove/rotate any exposed credentials.
- [ ] Rotate the Gemini credential shown in the IDE context during Phase 12 before public evaluation.
- [ ] Replace local/dev seed passwords with unique Render values and verify the demo accounts without recording their passwords here.
- [ ] Confirm public repository and deployment contain no private infrastructure details.

## Documentation

- [x] README includes overview, stack, features, local/Docker setup, environment, migrations, tests, accounts guidance, known limitations and AI usage.
- [x] Architecture and API spec describe the Phase 12 fan-out/recovery and simulator lease without changing the external API contract.
- [ ] Add current application screenshots after capturing the deployed app; existing reference images are design references, not application screenshots.
- [x] This checklist records remaining work without claiming unverified behavior.

## Current blockers and limitations

- Docker PostgreSQL and Redis are running and healthy.
- Public Render deployment, hosting proxy behavior, and incognito browser evaluation remain unverified.
- The full suite's single remaining failure is provider dependent: Gemini returned HTTP 429 and the AI test timed out at 5 seconds.
- No deployment, Git push, or incognito browser session was performed. A Gemini test request was attempted and returned HTTP 429.
- Free Render web services do not provide the multi-instance deployment needed for public horizontal-scaling verification; the code is coordination-ready, but public 2-instance proof requires a suitable paid plan.
