# Architecture

LQW Art is a Next.js application plus three small backend services. They share one PostgreSQL database, which is the single source of truth for users, jobs, money and media, and one object-storage bucket for generated files.

```text
             browser
                │  HTML, API routes (BFF), auth
                ▼
   ┌──────────────────────────┐        ┌───────────────────────┐
   │ Web app (Next.js)        │──RPC──▶│ platform-api           │  job intake, pricing hold,
   │ Workers (OpenNext) or    │        │ (Hono)                 │  signed URLs, webhooks
   │ Node                     │        └──────────┬────────────┘
   └────────────┬─────────────┘                   │ task (Cloud Tasks or local HTTP)
                │                                 ▼
                │                      ┌───────────────────────┐
                │                      │ platform-executor      │  calls providers, stores
                │                      │ (Hono)                 │  results, settles credits
                │                      └──────────┬────────────┘
                │                                 │ export jobs
                │                                 ▼
                │                      ┌───────────────────────┐
                │                      │ platform-render        │  ffmpeg timeline export
                │                      └───────────────────────┘
                ▼
   PostgreSQL (Drizzle)            R2 / S3 bucket (public base URL)     Upstash Redis (optional)
```

## Code layout

| Path | Contents |
| --- | --- |
| `src/app` | Next.js routes: marketing pages, the studio (`(app)`), admin console, account settings, docs, API routes |
| `src/shared/blocks` | Feature UI (image, video, audio, character, world suites; Director; Ori chat; admin blocks) |
| `src/shared/models` | Database access and domain logic used by routes (credits, media assets, Director stories, workspaces…) |
| `src/shared/contracts` | Zod schemas shared by UI, API routes and services |
| `src/platform/kernel` | Job lifecycle: accept, dispatch, provider calls, settle, reconcile |
| `src/platform/registry`, `src/platform/runtime` | Model catalog, provider routing and runtime flags |
| `src/platform/definitions` | Compiler for declarative tool definitions (forms, pricing, routes) |
| `src/platform/planning` | Director agent team (LangGraph supervisor and specialists) |
| `src/platform/production` | Multi-shot production runs: anchors, reviews, recasts |
| `src/platform/render` | ffmpeg plans for timeline exports and lip-sync inputs |
| `src/platform/relay` | WebSocket relay for live agent events (Cloudflare Durable Object) |
| `src/extensions/ai` | One adapter per provider plus its manifest (credentials, lanes, media types) |
| `src/config` | Environment config, database schema and migrations, locale messages, tool form registry |
| `services/` | `platform-api`, `platform-executor`, `platform-render` and code they share |
| `workflows/` | ComfyUI workflows deployed as Modal apps (one app per workflow) |
| `content/` | MDX for the blog, changelog, user guide and legal page templates |
| `scripts/` | Database, RBAC, credits, release fingerprint and workflow tooling |

## A generation, end to end

1. **Form and price.** Tool forms are generated from the definitions in `src/config/tools`. The price shown to the user is computed from `model_price` rows for the chosen model and settings.
2. **Accept.** The web app sends the request to `platform-api`, which validates it and, in one database transaction, creates the job, its first step and attempt, and a credit reservation. Database triggers abort the transaction when the balance cannot cover the hold, so money and jobs never diverge.
3. **Dispatch.** A task is queued for the executor (Cloud Tasks in production, direct HTTP locally). The attempt row is the dispatch ledger; a reconciler re-drives attempts whose task went missing.
4. **Run.** The executor resolves the provider route for the model (`model_provider_route`, ordered by priority, with admin overrides), calls the adapter in `src/extensions/ai`, and writes the result to the bucket under a deterministic key.
5. **Settle.** Success converts the hold into a charge; failure releases it. Settlement is the only code that moves money and every effect is exactly-once (unique per reservation and entry type).
6. **Show.** The browser follows progress over SSE when Redis is configured, or by polling. Results become `media_asset` rows and appear in the library.

## Credits

Credits are buckets (`credit` rows of type grant) with an optional expiry. Spending takes from the buckets that expire soonest. Running jobs hold credits in `credit_reservation`; the user sees balance, held and available amounts. Workspaces have their own pool and members can move buckets in and out, keeping each bucket's expiry. There is no payment integration: grants come from welcome credits, administrators and scripts.

## Director

A Director story is a set of scenes, shots, characters and resources stored in the database. The planning graph (`src/platform/planning`) is a supervisor that routes each user turn to specialist agents (screenwriter, art director, storyboard artist, editor and others) through tool calls; spending steps pause at a confirmation gate. Production runs (`src/platform/production`) generate anchors and shots as ordinary jobs, review them, and assemble a timeline that `platform-render` exports with ffmpeg.

## Authentication and permissions

better-auth handles email and password, social providers and organizations (workspaces). Admin permissions are codes such as `admin.users.write` granted through roles (`src/core/rbac`, seeded by `pnpm rbac:init`); a `.*` suffix grants a subtree and `*` grants everything. Pages check permissions on render and server actions check them again when they run.

## Internationalisation

UI strings live in `src/config/locale/messages/{en,zh}` and must be registered in `src/config/locale/index.ts`. Content pages exist as `name.mdx` and `name.zh.mdx`.
