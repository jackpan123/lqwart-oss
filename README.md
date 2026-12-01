# LQW Art

**An open-source, self-hostable AI studio for images, video, audio and multi-shot stories.**

[中文说明](./README.zh-CN.md) · [Self-hosting](./docs/self-hosting.md) · [Architecture](./docs/architecture.md) · [Contributing](./CONTRIBUTING.md)

LQW Art puts many generative models behind one workspace. You bring the provider keys; the app handles routing, pricing in credits, job tracking, a shared media library and team workspaces. A Director agent turns a one-line idea into a planned, shot and edited short film.

> This code base comes from a production service and is released as-is. Expect rough edges and Chinese comments in places; issues and pull requests are welcome.

## Features

- **Image**: text-to-image across several models, editing, expand, upscale, background change and replacement, face swap, multi-view and camera-angle control.
- **Video**: text- and image-to-video, animate, extend, restyle, relight, replace character, lip sync, motion sync, upscale.
- **Audio**: music, voice over, voice design and cloning, sound effects, voice changer.
- **Characters and 3D worlds**: define a character or a Gaussian-splat world once and reuse it across tools.
- **Director**: an agent team that writes the script, proposes anchors (characters, look, key moments), shoots multi-angle shots that keep the same face, lays them on a timeline and exports the cut (ffmpeg).
- **Ori**: a chat-first way into every tool, with an auto mode that places orders for you.
- **Credits ledger**: per-model prices, holds while a job runs, automatic release on failure, expiring grants, workspace pools.
- **Workspaces, roles and an admin console**: users, roles and permissions, credit grants, provider routing, templates and site settings.
- **English and Chinese** UI (next-intl), MDX blog, changelog and user guide (fumadocs).

There is no built-in billing: operators grant credits from the admin console or the command line.

## Providers

Adapters live in `src/extensions/ai/`: fal, OpenRouter, OpenAI, Google Gemini, xAI, Reve, BytePlus ModelArk (Seedream, Seedance, Seed Speech), Kling, MiniMax, and self-hosted ComfyUI workflows on Modal (`workflows/`). A provider without a key is skipped; jobs routed to it fail and their credits are released.

## Tech stack

Next.js 16 (App Router) and React 19 · Tailwind CSS 4 and shadcn/ui · PostgreSQL with Drizzle ORM · better-auth with organizations · Hono services for job intake, execution and rendering · Cloudflare R2 or any S3-compatible storage · optional Upstash Redis · deployable to Cloudflare Workers (OpenNext) or any Node host.

## Quick start

Requirements: Node.js 22+, pnpm 10, PostgreSQL 15+.

```bash
git clone https://github.com/jackpan123/lqwart-oss.git
cd lqwart-oss
pnpm install
cp .env.example .env    # set DATABASE_URL and AUTH_SECRET at minimum
pnpm db:migrate
pnpm dev
```

Open http://localhost:3000, create an account, then make yourself an administrator and give yourself some credits:

```bash
pnpm rbac:init --admin-email=you@example.com
pnpm credits:grant --email=you@example.com --credits=1000 --confirm
```

The admin console is at `/admin`. Generating media also needs the backend services, a media bucket and at least one provider key; [docs/self-hosting.md](./docs/self-hosting.md) walks through a local setup and production deployment.

## Useful commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Web app with hot reload |
| `pnpm services:dev:api` / `pnpm services:dev:executor` | Backend services with hot reload |
| `pnpm typecheck` | TypeScript, migration journal and definition checks |
| `pnpm test` | Unit and integration tests (Vitest, PGlite) |
| `pnpm db:migrate` | Apply database migrations |
| `pnpm rbac:init` / `pnpm rbac:assign` | Seed roles and permissions / assign a role |
| `pnpm credits:grant` | Grant credits to a user (dry run unless `--confirm`) |
| `pnpm cf:deploy` | Build and deploy the web app to Cloudflare Workers |

## License

[Apache License 2.0](./LICENSE). Third-party components keep their own licenses; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

Generated media is subject to the terms of the model providers you connect. Operators are responsible for their own terms of service, privacy policy and content moderation; templates live in `content/pages/`.
