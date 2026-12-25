# MeetMesh

[![CI](https://github.com/RubenBroere/meet-mesh/actions/workflows/ci.yml/badge.svg)](https://github.com/RubenBroere/meet-mesh/actions/workflows/ci.yml)
[![CodeQL](https://github.com/RubenBroere/meet-mesh/actions/workflows/codeql.yml/badge.svg)](https://github.com/RubenBroere/meet-mesh/actions/workflows/codeql.yml)
[![Latest Release](https://img.shields.io/github/v/release/RubenBroere/meet-mesh)](https://github.com/RubenBroere/meet-mesh/releases)
[![GHCR](https://img.shields.io/badge/ghcr.io-meet--mesh-2496ED?logo=docker&logoColor=white)](https://github.com/RubenBroere/meet-mesh/pkgs/container/meet-mesh)

**MeetMesh** is a multi-user scheduling and external poll auto-sync platform built with **.NET 10**, **PostgreSQL 17**, **Hangfire**, and **React + TypeScript**.

Connect your calendars once, paste your **LettuceMeet**, **Datumprikker**, or **Timeful** links, and MeetMesh keeps your poll availability mirrored automatically whenever your schedule changes.

## Highlights

- **Invite-Only Auth:** Built-in email/password sign-in, admin-generated one-time invite and password-reset links, and admin-only `/hangfire` monitoring — no external identity server required.
- **Google Calendar & `.ics` Feeds:** Combine selectable Google Calendars (with real-time push webhooks) and `.ics` / `webcal://` URL feeds, with per-calendar regex and all-day filters.
- **Poll Groups & Live Inheritance:** Group polls (_Work_, _Social_, etc.) with reusable working hours, buffers, participant identity, and calendar rules that propagate automatically.
- **Automated Poll Syncing:** Full-mirror availability syncing for **LettuceMeet**, **Datumprikker**, and **Timeful** (including "If needed" buffer mapping and auto-archiving).
- **Timezone-Accurate Availability:** IANA timezones, DST transitions, multiple daily working windows, and overnight ranges.
- **Failure Alerts & One-Click Retry:** Dashboard alert banners with manual retry and optional Discord/Slack/ntfy failure webhooks.

## Quick Start

Run the full stack locally (single-container app + PostgreSQL 17):

```bash
docker compose up --build
```

1. Open **http://localhost:8080** and sign in with the pre-seeded dev account **`alice@meet-mesh.local` / `alice-dev-password`** (admin) or **`bob@meet-mesh.local` / `bob-dev-password`** (member).
2. Connect **Google Calendar** or subscribe to an **`.ics` URL** under **Settings → Calendars**, then add a poll under **Polls**.
3. As an admin, open **Users** to invite others via one-time links or manage accounts.

## Local Development & Tests

```bash
docker compose up -d db                             # PostgreSQL 17
dotnet run --project src/MeetMesh.Api               # API + Hangfire + dev Scalar UI (/api-docs)
cd src/MeetMesh.Web && npm install && npm run dev   # Vite SPA at http://localhost:5173
```

```bash
dotnet test MeetMesh.slnx -c Release
cd src/MeetMesh.Web && npm run lint && npm run typecheck && npm test && npm run build
```

## Documentation

| Guide                                                 | Covers                                                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [Development & Codegen](docs/development.md)          | Repo layout, local hot-reload, dev-only `/api-docs` & Orval codegen, API conventions, and tests.                        |
| [Calendars & Poll Setup](docs/calendars-and-polls.md) | Google Calendar OAuth & app verification, `.ics` feeds, supported poll providers, and sync behavior.                    |
| [Deployment & Releases](docs/deployment.md)           | Production Docker Compose, `.env` essentials, Cloudflare Tunnel, `/health`, CI/CD releases, rollbacks, and DB restores. |
| [Design System](DESIGN.md)                            | Visual principles, hard UI constraints, overlay tiers, and pointers to CSS/TS token sources of truth.                   |
