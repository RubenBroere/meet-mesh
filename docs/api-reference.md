# API Reference & Conventions

> **Live Endpoint & DTO Catalog (Development Only):** MeetMesh generates its canonical OpenAPI 3.1 contract directly from the C# Minimal APIs and DTOs. When running in `Development`:
> - **Interactive Scalar UI:** `http://localhost:5000/api-docs` (or `http://localhost:5173/api-docs` via Vite / `http://localhost:8080/api-docs` via Docker Compose)
> - **OpenAPI JSON Spec:** `/openapi/v1.json`
> - **TypeScript Client & DTO Codegen:** Run `cd src/MeetMesh.Web && npm run generate:api` to regenerate strongly typed models and TanStack Query hooks via Orval (see [Local Development & Codegen](local-development.md#3-dev-only-api-docs--c--typescript-dto-generation)).
>
> OpenAPI and Scalar endpoints are **strictly disabled in Production**.

This document covers the cross-cutting HTTP conventions, security rules, and operational routes that apply across all endpoints.

---

## Authentication & Multi-Tenant Isolation

- All authenticated `/api/*` endpoints rely on the `HttpOnly`, `SameSite=Lax` session cookie (`meet-mesh.session`) issued after local email/password sign-in (`POST /api/auth/login`) or invite acceptance (`POST /api/auth/invite/accept`).
- Every cookie-authenticated request validates the user's `IsActive` status and `SecurityStamp` against PostgreSQL so password changes, resets, role changes, or disabling a user revoke sessions immediately.
- Every database query is strictly scoped to the authenticated user's `UserId`; accessing another user's resource returns `404 Not Found`.
- Public API routes are limited to `GET /api/auth/me` (returns `{ authenticated: false }` when anonymous), `POST /api/auth/login`, `POST /api/auth/tokens/validate`, `POST /api/auth/invite/accept`, `POST /api/auth/reset-password/complete`, `POST /api/webhooks/google`, and `GET /health` (`/health/live`, `/health/ready`).
- Admin user management routes live under `/api/admin/users/*` and require the `admin` role (`403 Forbidden` for standard users).

---

## CSRF Protection

State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) under `/api/*` (excluding `/api/webhooks/*`) enforce layered CSRF defense in `CsrfProtectionMiddleware`:

1. **`Sec-Fetch-Site` check:** Cross-site browser requests are rejected with `403 Forbidden`.
2. **`Origin` check:** When present, `Origin` must match the current request origin or `MeetMesh:PublicBaseUrl`.
3. **Custom header check:** Cookie-authenticated API mutations must include `X-Requested-With: XMLHttpRequest` (sent automatically by the React frontend's custom fetch mutator in `src/MeetMesh.Web/src/api/mutator.ts`).

---

## Rate Limiting

ASP.NET Core fixed-window rate limiting returns `429 Too Many Requests` (`application/problem+json`) when exceeded:

| Policy | Limit | Applied To |
| --- | --- | --- |
| `auth` | 30 req/min per IP | `POST /api/auth/login`, `/api/auth/tokens/validate`, `/api/auth/invite/accept`, `/api/auth/reset-password/complete`, `/api/auth/account/change-password` |
| `webhook` | 120 req/min per IP | `POST /api/webhooks/google` |
| `expensive` | 30 req/min per user | Manual poll retries, Google calendar refresh / watch renewal, `.ics` subscription create & sync, and test webhook sends |

---

## Error Responses & Data Formats

- **Validation & domain errors (`400`, `409`):** JSON `{ "error": "..." }` (`ApiErrorResponse`), or `{ "success": false, "error": "..." }` for `POST /api/settings/webhook/test`.
- **Unhandled exceptions, `429`, `502`, and unknown `/api/*` paths (`404`):** RFC 7807 `ProblemDetails` (`application/problem+json`) rather than falling back to SPA `index.html`.
- **Timestamps & Enums:** Serialized with `NodaTime` ISO-8601 UTC strings (`Instant` → `date-time`) and string enum names (`JsonStringEnumConverter`).

---

## Google Push Webhook & Operational Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/webhooks/google` | Channel Token + Resource ID | Verifies `X-Goog-Channel-ID`, constant-time `X-Goog-Channel-Token`, `X-Goog-Resource-ID`, and channel expiry; enqueues affected active polls. |
| `GET` | `/health` | Public | Unified JSON health summary (`self`, `postgresql`, `hangfire`, `playwright`) plus build metadata (`200 Healthy/Degraded`, `503 Unhealthy`). |
| `GET` | `/health/live` | Public | Process-only liveness probe (`self` check only, `200 Healthy`). |
| `GET` | `/health/ready` | Public | Dependency readiness probe (`postgresql`, `hangfire`, `playwright`). |
| `GET` | `/hangfire` | `admin` role | Embedded Hangfire queue dashboard (`401` anonymous, `403` non-admin, CSRF antiforgery enabled). |
