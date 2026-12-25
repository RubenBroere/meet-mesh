# Development & Codegen

## Architecture Overview

MeetMesh runs as a single `.NET 10` process (`MeetMesh.Api`) that serves the compiled React SPA (`wwwroot/`), handles HTTP APIs and Google push webhooks, and hosts an embedded Hangfire worker (`MeetMesh.SyncWorker`). **PostgreSQL 17** stores application data, ASP.NET Core Data Protection keys, and Hangfire queues (no Redis required).

| Path                      | Responsibility                                                                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/MeetMesh.Core`       | EF Core data model & migrations, `NodaTime` availability engine, token encryption, SSRF URL validation, Google Calendar & `.ics` calendar providers.            |
| `src/MeetMesh.SyncWorker` | Hangfire jobs, per-poll locks & rate limiting, poll connectors (LettuceMeet GraphQL, Datumprikker Playwright pool, Timeful REST), failure webhook notifier.     |
| `src/MeetMesh.Api`        | Minimal APIs, built-in cookie auth & admin user endpoints, CSRF/security middleware, Google OAuth & webhook endpoints, `/hangfire`, `/health`, and SPA hosting. |
| `src/MeetMesh.Web`        | React 19 + TypeScript + Vite + Tailwind CSS v4 SPA powered by Orval-generated TanStack Query v5 hooks.                                                          |
| `tests/*`                 | xUnit unit tests (`Core.Tests`, `SyncWorker.Tests`) and Testcontainers PostgreSQL 17 integration tests (`Api.Tests`).                                           |

## Local Hot Reload

Requires **.NET 10 SDK**, **Node.js 24**, and **Docker Compose**.

```bash
docker compose up -d db                             # Start PostgreSQL 17
dotnet run --project src/MeetMesh.Api               # API + Hangfire on http://localhost:5000
cd src/MeetMesh.Web && npm install && npm run dev   # Vite SPA on http://localhost:5173
```

Vite proxies `/api`, `/openapi`, `/api-docs`, and `/hangfire` to `http://localhost:5000`. In `Development`, `MeetMesh:PublicBaseUrl` is empty by default so Google OAuth automatically uses `http://localhost:5173/api/calendars/callback` (add that URI to your dev Google OAuth client and pass `Google__ClientId` / `Google__ClientSecret`).

> For the full single-container stack and pre-seeded `alice` / `bob` dev accounts, see the [README](../README.md#quick-start).

## Dev API Docs & Orval Codegen

C# Minimal APIs and DTOs are the single source of truth for both API docs and the frontend client.

- **Interactive Scalar UI (`Development` only):** `http://localhost:5000/api-docs` (or via `:5173/api-docs` / `:8080/api-docs`)
- **OpenAPI 3.1 JSON (`Development` only):** `/openapi/v1.json` — both routes are disabled in `Production`.
- **Regenerate TypeScript DTOs & hooks** whenever C# endpoints or DTOs change (runs offline—no Postgres or running API required):

```bash
cd src/MeetMesh.Web
npm run generate:api
```

Generated files live in `src/MeetMesh.Web/src/generated/` (gitignored). On fresh clones, `dev`, `typecheck`, `test`, and `build` automatically run `generate:api` once via `ensure:api`.

## API Conventions

- **Auth & Tenant Isolation:** Authenticated `/api/*` routes use an `HttpOnly`, `SameSite=Lax` session cookie (`meet-mesh.session`) verified against PostgreSQL on each request (enabling immediate revocation). All queries are scoped to the signed-in user; accessing another user's resource returns `404`.
- **CSRF Protection:** State-changing `/api/*` calls (excluding `/api/webhooks/*`) enforce `Sec-Fetch-Site`, `Origin`, and `X-Requested-With: XMLHttpRequest` (sent automatically by `src/MeetMesh.Web/src/api/mutator.ts`).
- **Admin Routes:** `/api/admin/users/*` and `/hangfire` require the `admin` role (`403` for standard users).
- **Errors & Rate Limits:** Domain/validation errors (`400`/`409`) return `{ "error": "..." }`; unhandled errors, `429` rate limits, and unknown `/api/*` paths return RFC 7807 `ProblemDetails`.

## Tests & Checks

```bash
# Backend (.NET 10 + Testcontainers PostgreSQL 17)
dotnet tool restore
dotnet csharpier check .         # or `dotnet csharpier format .` to auto-format
dotnet build MeetMesh.slnx -c Release
dotnet test MeetMesh.slnx -c Release
dotnet list MeetMesh.slnx package --vulnerable --include-transitive

# Frontend & repo-wide formatting (React 19 + Vitest + Prettier)
cd src/MeetMesh.Web
npm run format:check             # or `npm run format` to auto-format repo-wide
npm run lint && npm run typecheck && npm test && npm run build
npm audit --omit=dev
```

Pre-commit hooks (Husky + `lint-staged`, configured automatically on `npm install` in `src/MeetMesh.Web`) auto-format staged C#/XML files with CSharpier and staged frontend/config/doc files with Prettier.
