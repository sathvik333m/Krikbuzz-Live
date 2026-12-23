# Phase 11 — Security Review

**Date:** 2026-12-22  
**Method:** Source review plus the passing backend integration suite (68 tests). This is an application-level review, not a penetration test.

## Reviewed controls

| Area | Evidence and result |
| --- | --- |
| Authentication | Protected routes use Bearer JWT verification. Invalid/missing tokens return `401`; tests cover signup, login, invalid credentials, and password changes. |
| Authorization | Simulation route requires `ADMIN`; integration tests observe `401` unauthenticated and `403` for a fan. Public signup cannot set its role. |
| Passwords | bcryptjs hashes and verifies passwords; tests check that `passwordHash` is omitted and password change requires the current password. Signup minimum is 8 characters, max 128. |
| JWT configuration | Production startup requires a secret of at least 32 characters; development requires a configured secret; token expiration is verified. **Residual:** authorization uses role claims until token expiry, so a role change does not revoke already-issued tokens. |
| Input validation | Zod validates JSON payloads, query values, and route parameters. Express JSON body limit is 1 MB. Invalid request payloads return `400`. |
| SQL injection | Database access uses Prisma. The raw match row lock uses Prisma tagged-template `$queryRaw`, which parameterizes `matchId`; no string-built SQL was found in reviewed application code. |
| XSS | Chat text removes control characters and frontend renders it as React text, with no `dangerouslySetInnerHTML` in the reviewed chat path. No separate HTML sanitizer is used because content is plain text. |
| CORS and proxy | HTTP CORS and browser WebSocket upgrades use the exact configured origin allowlist; unknown browser origins are rejected. Production rejects wildcard and localhost-only CORS. Express trusts one Render proxy hop so IP-based rate limits use forwarded client IP information. |
| Rate limiting | Auth and Ask use process-local fixed-window limits. Chat uses per-user/per-match keys and Redis `INCR` plus expiry when Redis is reachable, falling back to process-local limits. The test confirms 5/10s and `429` behavior. |
| WebSocket | Validates match id, `since`, match existence, payload size; caps replay buffer and outgoing buffered bytes; pings clients and closes slow consumers. WebSocket is intentionally public and has no JWT auth or connection-attempt rate limit. |
| Secret exposure | Secrets are environment-configured; `.env.example` uses placeholders. Errors return generic `500` messages; request logs record path/status/duration and unhandled error text. |

## Findings and remaining risks

1. **Medium — distributed rate limiting is conditional.** If Redis is missing or fails, each backend process maintains its own in-memory counters. Limits then multiply across instances and reset on process restart. The Compose Redis service was healthy and returned `PONG`; Redis outage/fallback behavior and multi-instance consistency were not fault-injected. For a multi-instance production deployment, Redis must be monitored; consider failing closed for abuse-sensitive endpoints if Redis is unavailable.
2. **Medium — JWT role changes are not immediately revocable.** `requireRole` uses the signed role claim and does not reload the account or check a revocation/version field. Admin role removal can therefore remain ineffective until the JWT expires. Current default lifetime is seven days. A shorter admin token lifetime or token-version check would reduce this window.
3. **Low/medium — HTTP security headers are minimal.** `X-Powered-By` is disabled, but there is no Helmet/CSP policy or explicit HSTS configuration in the Express app. Deployment TLS and static frontend headers need to be configured at the hosting edge.
4. **Low — WebSocket has no admission controls.** The channel is public and carries public match/chat events, but unauthenticated connection floods can consume sockets and memory before slow-client limits apply. Add a proxy-level connection limit or a deliberate per-IP admission policy before exposing to a large public audience.
5. **Low — async provider input privacy.** Chat messages and match-derived prompts are sent to Gemini when configured. Review retention and provider terms before production use; no provider data-retention controls were verified here.

## Outcome

No SQL injection or direct chat HTML injection issue was found in the reviewed paths. Role checks and validation are present. The main deployment risks are distributed limiter fallback and lack of JWT revocation. This report does not certify infrastructure, dependency supply chain, or a live deployment.
