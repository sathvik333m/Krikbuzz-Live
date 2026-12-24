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
- [x] Redis integration test passed against local Docker Redis: two independent WebSocket hubs, 50 clients split evenly, 10 balls each (500 deliveries), ordered sequence with no duplicates or gaps. Measured average 3.05 ms, p95 7 ms, max 8 ms.
- [ ] Run two actual backend OS processes against the same PostgreSQL and Redis, with 50 clients split between them. The passing integration test uses two independent hubs in one test process.
- [ ] Exercise Redis disconnect/reconnect and verify client replay plus simulator leader failover.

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
- The Redis integration run verified two hubs in one process, not two backend OS processes.
- The full suite's single remaining failure is provider dependent: Gemini returned HTTP 429 and the AI test timed out at 5 seconds.
- No deployment, Git push, incognito browser session, or Gemini provider call was performed for this phase.
- Free Render web services do not provide the multi-instance deployment needed for public horizontal-scaling verification; the code is coordination-ready, but public 2-instance proof requires a suitable paid plan.
