# Contributing

Thanks for helping improve LQW Art. Bug reports, fixes, new provider adapters, translations and documentation are all welcome.

## Getting set up

Follow the local setup in [docs/self-hosting.md](./docs/self-hosting.md). You need Node.js 22+, pnpm 10 and PostgreSQL; most tests run against an in-memory Postgres (PGlite) and need no database at all.

## Before you open a pull request

```bash
pnpm typecheck     # TypeScript + migration journal + definition checks
pnpm test:phase1   # the test set CI requires to pass
pnpm test          # full Vitest suite
pnpm lint
pnpm format        # Prettier
```

The full suite still has known failures inherited from before the open-source
release (UI tests written against older layouts, and a few model-seed tests).
CI runs it for information only; `pnpm typecheck` and `pnpm test:phase1` must
pass. A pull request that fixes or removes stale tests is very welcome, and new
failures in files you touch should not be added.

- Keep pull requests focused; one change per PR is easiest to review.
- Add or update tests for behaviour changes. Money-related code (`src/platform/kernel`, `src/shared/models/credit.ts`) needs tests for the failure paths too.
- Database changes are new SQL files in `src/config/db/migrations_postgres/`, registered in `meta/_journal.json`. Never edit a migration that has been released.
- User-facing strings go in `src/config/locale/messages/en` **and** `zh`; register new files in `src/config/locale/index.ts`.
- Never commit secrets, real customer data or media you do not have the rights to share.

## Adding a model provider

1. Create `src/extensions/ai/<provider>/` with a `manifest.ts` (credentials, lanes, media types) and the adapter.
2. Register it in `src/extensions/ai/registry.ts`.
3. Add catalog, route and price rows in a new migration.
4. Add tests under `tests/kernel/`.

## Reporting bugs and proposing features

Open a GitHub issue with steps to reproduce, what you expected and what happened. For security problems, follow [SECURITY.md](./SECURITY.md) instead.

## License

By contributing you agree that your contribution is licensed under the [Apache License 2.0](./LICENSE), the same license as the project.
