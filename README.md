# MeetMesh

**MeetMesh** is a multi-user scheduling and external poll auto-sync platform built with **.NET 10**, **PostgreSQL 17**, **Keycloak**, **Hangfire**, and **React + TypeScript**.

Connect your calendars once, paste your **LettuceMeet**, **Datumprikker**, or **Timeful** links, and MeetMesh keeps your poll availability mirrored automatically whenever your schedule changes.

## Highlights

- **Multi-User Workspaces:** Keycloak OIDC sign-in with isolated per-user workspaces and role-gated `/hangfire` monitoring.
- **Google Calendar & `.ics` Feeds:** Combine selectable Google Calendars (with real-time push webhooks) and subscribed `.ics` / `webcal://` feeds, with per-calendar regex and all-day filters.
- **Poll Groups & Live Inheritance:** Group polls (e.g., *Work*, *Social*) with reusable working hours, buffers, participant identity, and calendar rules that propagate live.
- **Automated Poll Syncing:** Full-mirror availability syncing for **LettuceMeet**, **Datumprikker**, and **Timeful** (including "If needed" buffer mapping and auto-archiving).
- **Timezone-Accurate Availability:** `NodaTime` working-hours engine supporting IANA timezones, DST transitions, multiple daily windows, and overnight ranges.
- **Failure Alerts & One-Click Retry:** Dashboard alert banners with manual retry and optional Discord/Slack/ntfy failure webhooks.

## Quick Start

Run the full stack locally (single-container app + PostgreSQL 17 + pre-seeded Keycloak dev realm):

```bash
docker compose up --build
```

1. Open **http://localhost:8080** and click **Sign in with Keycloak**.
2. Sign in with the pre-seeded dev account **`alice` / `alice`** (admin) or **`bob` / `bob`** (standard user).
3. Connect **Google Calendar** or subscribe to an **`.ics` URL** under **Calendars**, then add a poll under **Synced Polls**.

## Local Development & Tests

```bash
docker compose up -d db keycloak              # Start PostgreSQL & Keycloak
dotnet run --project src/MeetMesh.Api         # API + Hangfire + dev Scalar UI (/api-docs)
cd src/MeetMesh.Web && npm install && npm run dev   # Vite SPA at http://localhost:5173
```

```bash
dotnet test MeetMesh.slnx -c Release          # Backend unit & Testcontainers integration tests
cd src/MeetMesh.Web && npm run lint && npm run typecheck && npm test && npm run build
```

See [Local Development & Codegen](docs/local-development.md) for Dev Container setup, dev-only Scalar API docs, and Orval C# → TypeScript regeneration (`npm run generate:api`).

## Documentation

| Guide | Covers |
| --- | --- |
| [Local Development & Codegen](docs/local-development.md) | Docker Compose details, Dev Container, local SDKs, dev-only Scalar API docs, Orval/React Query codegen, and test commands. |
| [Architecture & Data Model](docs/architecture.md) | Tech stack, solution structure, PostgreSQL schema, `NodaTime` engine, Hangfire queues, and roadmap status. |
| [Authentication & Calendar Setup](docs/authentication-and-google-setup.md) | Keycloak OIDC, Hangfire RBAC, Google Calendar OAuth & webhooks, and subscribed `.ics` URL calendars. |
| [Poll Connectors & Groups](docs/poll-connectors.md) | LettuceMeet, Datumprikker, and Timeful sync behavior, poll groups, auto-archiving, and failure alerts. |
| [API Reference & Conventions](docs/api-reference.md) | Cookie auth, CSRF headers, rate limits, RFC 7807 errors, webhooks, and live dev-only OpenAPI/Scalar docs. |
| [Production Deployment](docs/deployment.md) | Multi-stage Docker image, JSON `/health` contract, reverse-proxy headers, environment variables, failure webhooks, and hosting tips. |
| [Release, Version Control & CI/CD](docs/release-and-cicd.md) | SemVer tag releases, GHCR image publishing, GitHub Environment setup, SSH server bootstrap, automated backups, and rollbacks. |
