# MeetMesh

[![CI](https://github.com/RubenBroere/meet-mesh/actions/workflows/ci.yml/badge.svg)](https://github.com/RubenBroere/meet-mesh/actions/workflows/ci.yml)
[![CodeQL](https://github.com/RubenBroere/meet-mesh/actions/workflows/codeql.yml/badge.svg)](https://github.com/RubenBroere/meet-mesh/actions/workflows/codeql.yml)
[![Latest Release](https://img.shields.io/github/v/release/RubenBroere/meet-mesh)](https://github.com/RubenBroere/meet-mesh/releases)
[![GHCR](https://img.shields.io/badge/ghcr.io-meet--mesh-2496ED?logo=docker&logoColor=white)](https://github.com/RubenBroere/meet-mesh/pkgs/container/meet-mesh)

**MeetMesh** is a multi-user scheduling and external poll auto-sync platform built with **.NET 10**, **PostgreSQL 17**, **Hangfire**, and **React + TypeScript**.

Connect your calendars once, paste your **LettuceMeet**, **Datumprikker**, or **Timeful** links, and MeetMesh keeps your poll availability mirrored automatically whenever your schedule changes.

## Highlights

- **Built-In Invite-Only Authentication:** PostgreSQL-backed email/password sign-in (PBKDF2-HMAC-SHA256, lockout + rate limiting, immediate `SecurityStamp` session revocation), admin-generated one-time invite and password-reset links, and role-gated `/hangfire` monitoring — zero external identity server required.
- **Google Calendar & `.ics` Feeds:** Combine selectable Google Calendars (with real-time push webhooks) and subscribed `.ics` / `webcal://` feeds, with per-calendar regex and all-day filters.
- **Poll Groups & Live Inheritance:** Group polls (e.g., *Work*, *Social*) with reusable working hours, buffers, participant identity, and calendar rules that propagate live.
- **Automated Poll Syncing:** Full-mirror availability syncing for **LettuceMeet**, **Datumprikker**, and **Timeful** (including "If needed" buffer mapping and auto-archiving).
- **Timezone-Accurate Availability:** `NodaTime` working-hours engine supporting IANA timezones, DST transitions, multiple daily windows, and overnight ranges.
- **Failure Alerts & One-Click Retry:** Dashboard alert banners with manual retry and optional Discord/Slack/ntfy failure webhooks.

## Quick Start

Run the full stack locally (single-container app + PostgreSQL 17):

```bash
docker compose up --build
```

1. Open **http://localhost:8080** and sign in with the pre-seeded dev account **`alice@meet-mesh.local` / `alice-dev-password`** (admin) or **`bob@meet-mesh.local` / `bob-dev-password`** (standard user).
2. Connect **Google Calendar** or subscribe to an **`.ics` URL** under **Calendars**, then add a poll under **Polls**.
3. As an admin, open the **Users** tab to invite friends via one-time invite links or manage accounts.

## Local Development & Tests

```bash
docker compose up -d db                        # Start PostgreSQL 17
dotnet run --project src/MeetMesh.Api          # API + Hangfire + dev Scalar UI (/api-docs)
cd src/MeetMesh.Web && npm install && npm run dev   # Vite SPA at http://localhost:5173
```

```bash
dotnet test MeetMesh.slnx -c Release          # Backend unit & Testcontainers integration tests
cd src/MeetMesh.Web && npm run lint && npm run typecheck && npm test && npm run build
```

See [Local Development & Codegen](docs/local-development.md) for Docker Compose details, local hot-reload setup, dev-only Scalar API docs, and Orval C# → TypeScript regeneration (`npm run generate:api`).

## Documentation

| Guide | Covers |
| --- | --- |
| [Local Development & Codegen](docs/local-development.md) | Docker Compose details, local SDK hot-reload setup, dev-only Scalar API docs, Orval/React Query codegen, and test commands. |
| [Architecture & Data Model](docs/architecture.md) | Tech stack, solution structure, PostgreSQL schema, `NodaTime` engine, Hangfire queues, and roadmap status. |
| [Authentication & Calendar Setup](docs/authentication-and-google-setup.md) | Built-in invite-only auth, initial admin bootstrapping, one-time invite/reset links, Hangfire RBAC, Google Calendar OAuth & webhooks, and subscribed `.ics` URL calendars. |
| [Poll Connectors & Groups](docs/poll-connectors.md) | LettuceMeet, Datumprikker, and Timeful sync behavior, poll groups, auto-archiving, and failure alerts. |
| [API Reference & Conventions](docs/api-reference.md) | Cookie auth, CSRF headers, rate limits, RFC 7807 errors, webhooks, and live dev-only OpenAPI/Scalar docs. |
| [Production Deployment](docs/deployment.md) | Multi-stage Docker image, JSON `/health` contract, reverse-proxy headers, environment variables, failure webhooks, and hosting tips. |
| [Release, Version Control & CI/CD](docs/release-and-cicd.md) | SemVer tag releases, GHCR image publishing, GitHub Environment setup, SSH server bootstrap, automated backups, and rollbacks. |
