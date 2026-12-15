# Local Development, Testing & API Codegen

This guide covers running MeetMesh locally, accessing the dev-only interactive API documentation, regenerating the TypeScript React Query client from C#, and running the full test suites.

---

## 1. Docker Compose Stack (Full Single-Container App)

```bash
docker compose up --build
```

> **Where is the frontend?** `Dockerfile` exports the OpenAPI spec from `MeetMesh.Api`, generates the Orval TypeScript client, builds the Vite React SPA (`src/MeetMesh.Web`), and bundles `dist/` into `MeetMesh.Api/wwwroot`. The `app` container serves **both the frontend UI and `/api`** at **http://localhost:8080** — no separate frontend container is needed. Re-run with `--build` whenever you change frontend or backend code.

### Pre-Seeded Local Dev Services & Accounts
- **MeetMesh UI & API:** `http://localhost:8080`
- **Dev API Docs (Scalar UI):** `http://localhost:8080/api-docs` (`ASPNETCORE_ENVIRONMENT=Development`)
- **Keycloak Admin Console:** `http://localhost:8081` (`admin` / `admin`)
- **Pre-seeded host accounts:**
  - **`alice` / `alice`** — Admin (`meet-mesh-admin` role, has access to `/hangfire`)
  - **`bob` / `bob`** — Standard host user (isolated workspace, `/hangfire` returns `403 Forbidden`)
- **Calendars in local dev:** Either connect Google Calendar via OAuth 2.0 (after setting `Google__ClientId` and `Google__ClientSecret`) or subscribe directly to any `.ics` / `webcal://` URL feed.

---

## 2. Local Development (Hot Reload)

### Option A: VS Code Dev Container
Open the repository in VS Code and choose **Reopen in Container**. `.devcontainer/docker-compose.yml` provisions the `.NET 10` SDK, Node.js 24, Playwright Chromium dependencies, PostgreSQL 17, and Keycloak automatically.

### Option B: Local SDKs + Docker PostgreSQL & Keycloak
Start PostgreSQL and Keycloak:
```bash
docker compose up -d db keycloak
```

Run the backend API + embedded Hangfire worker (terminal 1, listens on `http://localhost:5000`):
```bash
dotnet run --project src/MeetMesh.Api
```

Run the Vite frontend dev server with `/api`, `/openapi`, `/api-docs`, `/hangfire`, and OIDC proxies (terminal 2):
```bash
cd src/MeetMesh.Web
npm install
npm run dev
```

Open **http://localhost:5173**.

> **Google Calendar OAuth with Vite:** Because `MeetMesh:PublicBaseUrl` is empty by default in `Development`, connecting Google Calendar from `http://localhost:5173` uses `http://localhost:5173/api/calendars/callback` as the OAuth redirect URI and returns cleanly to Vite. Add `http://localhost:5173/api/calendars/callback` as an Authorized Redirect URI in Google Cloud Console and pass `Google__ClientId` and `Google__ClientSecret` when running `MeetMesh.Api`.

---

## 3. Dev-Only API Docs & C# → TypeScript DTO Generation

MeetMesh treats the **C# ASP.NET Core Minimal APIs and DTOs as the single source of truth** for both interactive API docs and the React TypeScript client.

### Dev-Only Interactive Docs (Scalar + OpenAPI 3.1)
When `ASPNETCORE_ENVIRONMENT=Development`:
- **Interactive Scalar UI:** `http://localhost:5000/api-docs` (also proxied at `http://localhost:5173/api-docs` and served at `http://localhost:8080/api-docs` in `docker-compose.yml`)
- **Raw OpenAPI JSON:** `http://localhost:5000/openapi/v1.json`

In **Production** (`ASPNETCORE_ENVIRONMENT=Production`), OpenAPI services and Scalar endpoints are **not registered or mapped** — both routes are disabled.

### Regenerating TypeScript DTOs & React Query Hooks (Orval)
Generated TypeScript models and `@tanstack/react-query` v5 hooks live in `src/MeetMesh.Web/src/generated/` (which is **gitignored** so C# and TypeScript never drift in git).

Whenever you modify C# endpoints or DTOs, regenerate the frontend client offline (**no running PostgreSQL, Keycloak, or API server required**):

```bash
cd src/MeetMesh.Web
npm run generate:api
```

What this runs under the hood:
1. `npm run generate:openapi` — runs `dotnet build ../MeetMesh.Api/MeetMesh.Api.csproj -p:OpenApiGenerateDocuments=true` using `Microsoft.Extensions.ApiDescription.Server` to export `src/MeetMesh.Api/obj/openapi/v1.json` offline (using ephemeral Data Protection and skipping DB migrations/Hangfire).
2. `npm run generate:types` — runs `orval --config orval.config.ts` to emit strongly typed DTOs (`src/generated/models/`) and TanStack Query hooks (`src/generated/endpoints/`) wired to the custom fetch mutator (`src/api/mutator.ts`).

- **Fresh clones:** `npm run dev`, `npm run typecheck`, `npm test`, and `npm run build` run a lightweight `ensure:api` check that automatically executes `npm run generate:api` once if `src/generated/` does not exist yet.
- **Docker & CI:** Multi-stage `Dockerfile` and `.github/workflows/ci.yml` always export `v1.json` and run Orval cleanly during build and verification.

---

## 4. Running Tests & Checks

### Backend (.NET 10)
Unit tests (`MeetMesh.Core.Tests`, `MeetMesh.SyncWorker.Tests`) and PostgreSQL 17 integration tests (`MeetMesh.Api.Tests`, using Testcontainers):

```bash
dotnet build MeetMesh.slnx -c Release
dotnet test MeetMesh.slnx -c Release
dotnet list MeetMesh.slnx package --vulnerable --include-transitive
```

### Frontend (React 19 + TypeScript + Vitest)
Lint, strict TypeScript typecheck, unit/component tests, production Vite bundle, and production dependency audit:

```bash
cd src/MeetMesh.Web
npm run lint
npm run typecheck
npm test
npm run build
npm audit --omit=dev
```
