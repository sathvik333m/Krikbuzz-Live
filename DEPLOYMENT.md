# Free Render deployment guide

This guide deploys Krikbuzz Live using Render's free services. It does not deploy anything by itself. Configure one PostgreSQL database, one Node web service, and one static site. Keep the database and backend in the same Render region.

## 1. Create the PostgreSQL database

Create a free Render PostgreSQL instance. Copy its **internal database URL** for the backend's `DATABASE_URL`. Use the internal URL because the backend runs on Render in the same region.

## 2. Create the backend web service

Create a Node web service from the repository with:

| Setting | Value |
| --- | --- |
| Root Directory | `backend` |
| Build Command | `npm ci --include=dev && npm run db:generate && npm run db:deploy && npm run db:seed && npm run build` |
| Pre-Deploy Command | Leave blank (unavailable on the free web-service plan) |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Instances | One; leave autoscaling disabled |

Set the environment variables below before the first build. The build command applies checked-in Prisma migrations and runs the idempotent seed, which creates demo data and initial accounts. Keep migration and seed commands in the build command for initial setup; do not run migrations on every server start.

### Backend environment variables

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Internal URL copied from the Render PostgreSQL instance |
| `JWT_SECRET` | A unique, randomly generated secret with at least 32 characters; store as a secret |
| `CORS_ORIGIN` | Exact frontend origin, for example `https://krikbuzz-live.onrender.com` (no trailing slash) |
| `SEED_ADMIN_EMAIL` | Admin account email; store as a secret |
| `SEED_ADMIN_PASSWORD` | Strong admin password; store as a secret |
| `SEED_FAN_EMAIL` | Fan account email; store as a secret |
| `SEED_FAN_PASSWORD` | Strong fan password; store as a secret |
| `ENABLE_DEMO_SIMULATOR` | `true` |
| `DEMO_SIM_INTERVAL_MS` | `2500` |
| `GEMINI_API_KEY` | Valid Gemini API key for moderation and AI features; without it, moderated chat returns `503 MODERATION_UNAVAILABLE` |

Render supplies `PORT`; the backend reads it and binds to `0.0.0.0`. `REDIS_URL` is optional for this single-instance setup. Redis Pub/Sub and simulator leadership for multi-instance deployment are Phase 12 work.

The simulator currently runs in process memory. Keep exactly one backend instance and disable autoscaling. During a rolling deployment, old and new processes may overlap briefly, so duplicate simulator ticks remain possible until distributed simulator leadership is implemented in Phase 12.

## 3. Create the frontend static site

Create a static site from the same repository:

| Setting | Value |
| --- | --- |
| Root Directory | `frontend` |
| Build Command | `npm ci --include=dev && npm run build` |
| Publish Directory | `dist` |

Add a rewrite rule so React Router paths load correctly:

| Source | Destination | Action |
| --- | --- | --- |
| `/*` | `/index.html` | Rewrite |

Set these **build-time** frontend variables. Replace `<backend-host>` with the backend's Render hostname, without a trailing slash:

| Variable | Example |
| --- | --- |
| `VITE_API_URL` | `https://krikbuzz-api.onrender.com` |
| `VITE_WS_URL` | `wss://krikbuzz-api.onrender.com/ws` |

These values are included in the public frontend bundle. Do not put secrets in `VITE_*` variables.

## 4. Finish CORS configuration and verify

1. Create the database and copy its internal URL.
2. Create the backend with its environment variables. Its first successful build applies migrations and seeds the database.
3. Copy the backend's HTTPS origin and use it in both frontend URL variables.
4. Create the frontend static site and copy its public HTTPS origin.
5. Set the backend's `CORS_ORIGIN` to that exact frontend origin, then restart or redeploy the backend.
6. Open `https://<backend-host>/api/health` and verify the health response. Open the frontend and confirm the demo match updates.

Free services can spin down when idle, so the first request after inactivity can be delayed. The free setup is suitable for a demo; it does not provide continuous availability. The app's single-process simulator and WebSocket delivery also do not support multiple backend instances reliably yet.

## Render references

- [Web services](https://render.com/docs/web-services)
- [Deploys and build commands](https://render.com/docs/deploys)
- [Static sites](https://render.com/docs/static-sites)
