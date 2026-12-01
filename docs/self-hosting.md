# Self-hosting LQW Art

This guide covers a local setup for development and the pieces you need in production. LQW Art is several processes that share one PostgreSQL database and one media bucket; [architecture.md](./architecture.md) explains how they fit together.

## What you need

| Piece | Required | Notes |
| --- | --- | --- |
| Node.js 22+ and pnpm 10 | yes | `corepack enable` picks the pinned pnpm version |
| PostgreSQL 15+ | yes | Supabase, Neon, RDS or a local container |
| Media storage | yes for generation | Cloudflare R2 or any S3-compatible bucket with a public URL |
| Backend services | yes for generation | `platform-api`, `platform-executor`, `platform-render` (Node, Docker images included) |
| Provider keys | at least one | fal, OpenRouter, BytePlus, Kling, MiniMax, OpenAI, Gemini, xAI, Reve or Modal |
| Task delivery | yes for generation | Google Cloud Tasks in production; a built-in HTTP mode for local use |
| Upstash Redis | optional | live job progress (SSE) and shared rate limits |
| Email (Resend) | optional | email verification and password reset |

## 1. Local development

### Database

```bash
docker run -d --name lqwart-postgres -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=lqwart postgres:16
```

### Web app

```bash
pnpm install
cp .env.example .env
```

In `.env` set at least:

- `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/lqwart`
- `AUTH_SECRET` (`openssl rand -base64 32`)
- `PLATFORM_RPC_SECRET` (any long random string, shared with the services)

Then:

```bash
pnpm db:migrate     # creates the schema and seeds the model catalog and prices
pnpm dev            # http://localhost:3000
```

Create an account in the browser, then:

```bash
pnpm rbac:init --admin-email=you@example.com   # roles, permissions, makes you super admin
pnpm credits:grant --email=you@example.com --credits=1000 --confirm
```

### Backend services

Run each in its own terminal. They read the same `.env` (load it with your shell or a tool such as `dotenv`):

```bash
PORT=8080 pnpm services:dev:api
PORT=8081 pnpm services:dev:executor
```

With `TASKBUS_MODE=local-http` the API hands jobs straight to the executor over HTTP, so no Google Cloud project is needed. The render service (Director exports) needs `ffmpeg`; run it with `PORT=8082 tsx watch services/platform-render/src/index.ts` or use its Docker image.

### Media

Point `R2_*` (executor and API) and `R2_ACCESS_KEY` / `R2_SECRET_KEY` / `R2_BUCKET_NAME` / `R2_DOMAIN` (web uploads) at a bucket, and set `NEXT_PUBLIC_MEDIA_BASE_URL` to its public URL. For quick experiments without a bucket, `MEDIA_STORE_MODE=fs` writes results under `MEDIA_FS_ROOT`; serve that folder with CORS enabled (for example `npx http-server data/media -p 9000 --cors`) and set `NEXT_PUBLIC_MEDIA_BASE_URL=http://localhost:9000`. Uploads from the browser still need a real bucket.

### Providers

Add keys for the providers you want to the environment of the web app and the executor (see `.env.example`). A model whose provider has no key stays visible but its jobs fail and are refunded. Routing between providers, per-tool overrides and template management are under **Admin → Providers** and **Admin → Templates**.

## 2. Configuration

Static configuration comes from environment variables (`.env.example` lists them all). Everything that an operator changes at runtime lives in **Admin → Settings**:

- site name, logo and link preview image
- sign-in methods: email and password, Google (with One Tap), GitHub, Apple, Discord, X
- welcome credits and the default role for new accounts
- email (Resend), storage (R2 or S3), OpenRouter for the Ori assistant, analytics

Any of those settings can be pinned with an environment variable of the same name in upper case, for example `GOOGLE_CLIENT_ID`; environment values win over stored ones.

Model prices are rows in the `model_price` table (seeded by migrations). Change them with SQL or a new migration.

## 3. Production

### Web app on Cloudflare Workers

The web app is built with [OpenNext](https://opennext.js.org/cloudflare) and deployed with Wrangler:

1. Create a Hyperdrive configuration pointing at your database and put its id in `wrangler.jsonc`.
2. Create the R2 bucket named in `wrangler.jsonc` for the Next.js cache.
3. Add your domain under `routes` in `wrangler.jsonc`.
4. Store secrets with `wrangler secret put NAME` (`AUTH_SECRET`, `PLATFORM_RPC_SECRET`, provider keys, …). Keep real secrets out of `.env*` files when building: OpenNext inlines them.
5. Deploy: `NEXT_PUBLIC_APP_URL=https://studio.example.com NEXT_PUBLIC_MEDIA_BASE_URL=https://media.example.com pnpm cf:deploy`.

The Director agent's live updates use a WebSocket relay that runs as a Durable Object (declared in `wrangler.jsonc`).

### Web app on a Node host

`pnpm build` produces a standalone server in `.next/standalone` (`node .next/standalone/server.js`, with `.next/static` and `public` copied next to it). Provide `DATABASE_URL` and the other variables at runtime. The Durable Object relay is not available there; the Director UI falls back to polling for turn status.

### Backend services

Each service has a Dockerfile; build from the repository root:

```bash
docker build -f services/platform-api/Dockerfile -t lqwart-api .
docker build -f services/platform-executor/Dockerfile -t lqwart-executor .
docker build -f services/platform-render/Dockerfile -t lqwart-render .
```

They are stateless and scale to zero (they were developed on Google Cloud Run). In production, leave `TASKBUS_MODE` unset and configure Cloud Tasks (`GCP_PROJECT_ID`, `CLOUD_TASKS_LOCATION`, `CLOUD_TASKS_QUEUE`, `TASK_INVOKER_SA`); keep the executor and render service private and accept only Cloud Tasks OIDC tokens. Set `PLATFORM_API_URL` on the web app to the API's URL and share `PLATFORM_RPC_SECRET` between them.

### Database migrations

Run `pnpm db:migrate` with `DATABASE_URL` set before starting a new version. Migrations are plain SQL in `src/config/db/migrations_postgres/` and are only ever added, never edited, after a release.

## 4. Operations

- **Credits**: grant with **Admin → Users → Add credits** or `pnpm credits:grant`. There is no payment integration; if you add one, write grants through `grantCreditsForUser` (src/shared/models/credit.ts) so the ledger stays consistent.
- **Roles**: `pnpm rbac:init` is idempotent and refreshes role permissions after upgrades; `pnpm rbac:assign --email=… --role=admin` grants a role.
- **Legal pages**: `content/pages/` holds templates for the terms, privacy policy and about page. Replace them with your own before opening the site to the public.
- **Content safety**: providers apply their own filters; `MODERATION_ENABLED=1` adds a prompt check in the API. You remain responsible for moderating what your users create.
