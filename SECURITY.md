# Security policy

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's private reporting instead: on the repository page, open **Security → Report a vulnerability**. Include what is affected, how to reproduce it and the impact you expect.

We aim to acknowledge reports within a few days and to agree on a disclosure date once a fix is available.

## Scope

In scope: code in this repository, including the web app, the backend services and the database migrations.

Out of scope: deployments run by other operators (report to them directly), third-party model providers, and findings that require a compromised administrator account or server.

## Operator checklist

If you run your own instance:

- Generate a strong `AUTH_SECRET` and `PLATFORM_RPC_SECRET` and keep them out of version control and out of `.env*` files used for Cloudflare builds.
- Keep the executor and render services private; only platform-api should face the internet.
- Restrict the admin console to trusted accounts (`pnpm rbac:assign`) and review roles after upgrades (`pnpm rbac:init`).
- Rotate provider keys if a server or environment file may have leaked.
