# Production Deployment

MeetMesh builds into a single Linux container (`Dockerfile`) that bundles:
- The compiled **React + Vite + Tailwind CSS v4** frontend (`wwwroot/`)
- The **.NET 10** `MeetMesh.Api` HTTP server
- The embedded **Hangfire** worker server (`Hangfire.PostgreSql`)
- Pre-installed **Playwright Chromium** binaries (`mcr.microsoft.com/playwright/dotnet:v1.65.2-noble`) running as non-root user `pwuser`

---

## Building & Pulling the Production Image

### Pulling a Published Release (Recommended)
Tagged releases (`vX.Y.Z`) are built automatically by GitHub Actions and published to GitHub Container Registry:

```bash
docker pull ghcr.io/rubenbroere/meet-mesh:1.0.0
```

See [Release, Version Control & CI/CD Runbook](release-and-cicd.md) for the full GitHub Actions SSH deployment, pre-deploy PostgreSQL backup, and rollback pipeline.

### Building Locally from Source
```bash
docker build \
  --build-arg APP_VERSION=1.0.0 \
  --build-arg GIT_SHA="$(git rev-parse HEAD)" \
  --build-arg BUILD_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  -t meet-mesh:latest .
```

The container listens on port **`8080`** (`ASPNETCORE_URLS=http://+:8080`) and includes a built-in Docker `HEALTHCHECK` polling `GET http://localhost:8080/health`.

### Health & Version Endpoints (`GET /health`, `/health/live`, `/health/ready`)
All health endpoints are anonymous and return a `Cache-Control: no-store` JSON payload containing build metadata (`version`, `commit`, `buildDate`) alongside their filtered check entries:

- **`GET /health/live`** — Fast process liveness probe (`self` check only; does not touch PostgreSQL or Playwright).
- **`GET /health/ready`** — Readiness probe covering runtime dependencies (`postgresql`, `hangfire` storage + active worker server count, and non-launching `playwright` browser pool / Chromium availability).
- **`GET /health`** — Unified summary running all checks (polled by Docker `HEALTHCHECK`, `deploy/deploy.sh`, and any external uptime monitor):

```json
{
  "status": "Healthy",
  "version": "1.0.0",
  "commit": "d7d67d4",
  "buildDate": "2026-12-15T15:00:00Z",
  "timestamp": "2026-12-15T15:30:00Z",
  "totalDurationMs": 5.2,
  "checks": {
    "self": { "status": "Healthy", "durationMs": 0.1 },
    "postgresql": { "status": "Healthy", "durationMs": 2.9 },
    "hangfire": { "status": "Healthy", "durationMs": 2.1, "description": "Storage reachable (1 active worker server(s))" },
    "playwright": { "status": "Healthy", "durationMs": 0.1, "description": "Chromium ready (lazy-loaded, 0/2 active)" }
  }
}
```

- Returns HTTP **`200`** for `Healthy` or `Degraded` (e.g., Hangfire storage reachable with 0 active worker servers after startup grace period, or missing Chromium binary when worker is enabled).
- Returns HTTP **`503`** for `Unhealthy` (PostgreSQL unreachable, Hangfire storage unreachable, or browser pool disposed).

---

## Docker Compose: Local Dev vs Production

- **`docker-compose.yml`** is tailored for local development (`ASPNETCORE_ENVIRONMENT=Development`, auto-seeded dev accounts, ports bound to `127.0.0.1`, builds from source).
- **`docker-compose.prod.yml`** is hardened for production deployments: pulls a versioned GHCR image (`${MEETMESH_IMAGE}:${MEETMESH_TAG}`), requires strong secrets via `.env` (`POSTGRES_PASSWORD`, `MeetMesh__PublicBaseUrl`, plus initial `MeetMesh__BootstrapAdminEmail`/`Password` on first boot and recommended `MeetMesh__DataProtectionMasterKey`), does not expose PostgreSQL externally, enforces `no-new-privileges`, rotates container logs (`10m` × 5 files), and sets memory and `/dev/shm` limits.

```bash
# Automated / safe deployment (pulls image, runs pg_dump backup, verifies /health, auto-rolls back on failure)
./deploy/deploy.sh --tag 1.0.0

# Or directly via Docker Compose
MEETMESH_TAG=1.0.0 docker compose -f docker-compose.prod.yml up -d
```

---

## Required Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `ConnectionStrings__DefaultConnection` | Yes | — | PostgreSQL 17 connection string (`Host=...;Port=5432;Database=...;Username=...;Password=...`). |
| `MeetMesh__PublicBaseUrl` | Yes | *(empty)* | Public HTTPS origin (e.g., `https://meet-mesh.example.com`). Required (`https://`) in Production for OAuth callbacks, CSRF origin checks, and Google push webhooks. |
| `MeetMesh__SupportEmail` | No | *(empty)* | Optional operator contact email rendered on the public `/privacy` page (recommended when submitting for Google OAuth App Verification). |
| `MeetMesh__DataProtectionMasterKey` | Recommended | *(empty)* | Strong random secret (`>= 32` chars) used with HKDF-SHA256 + AES-256-GCM to encrypt ASP.NET Core Data Protection keys at rest in PostgreSQL. Logs a startup warning in Production if unset. |
| `MeetMesh__TrustedProxies__0` | No | *(loopback)* | Additional trusted reverse proxy IP addresses for `ForwardedHeaders`. |
| `MeetMesh__TrustedNetworks__0` | No | *(RFC 1918)* | Additional trusted reverse proxy CIDRs (`IP/prefix`) for `ForwardedHeaders` (loopback + `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` are trusted by default with `ForwardLimit=1`). |
| `MeetMesh__AllowPrivateCalendarFeeds` | No | `false` | Keep `false` in production so SSRF validation enforces HTTPS (port 443), DNS-pinned connections, and blocks private/loopback/metadata IPs for subscribed `.ics` URLs. |
| `MeetMesh__BootstrapAdminEmail` | First boot | *(empty)* | Initial admin email seeded on startup when the `users` table is empty (ignored once any user exists). |
| `MeetMesh__BootstrapAdminPassword` | First boot | *(empty)* | Initial admin password (12–128 chars) used only when the `users` table is empty. Safe to remove from `.env` after first boot. |
| `MeetMesh__BootstrapAdminName` | No | `Admin` | Display name for the initial bootstrapped admin account. |
| `MeetMesh__InviteTokenExpiryHours` | No | `72` | Lifetime (1–720 hours) for admin-generated one-time invite links. |
| `MeetMesh__PasswordResetTokenExpiryHours` | No | `24` | Lifetime (1–168 hours) for admin-generated one-time password-reset links. |
| `Google__ClientId` | Optional | — | Google Cloud OAuth 2.0 Web Client ID (optional if users only use subscribed `.ics` URL feeds). |
| `Google__ClientSecret` | Optional | — | Google Cloud OAuth 2.0 Web Client Secret. |
| `MeetMesh__MaxConcurrentBrowserJobs` | No | `2` | Caps simultaneous Playwright Chromium tabs to protect container RAM. |
| `MeetMesh__PeriodicSyncIntervalMinutes` | No | `30` | Safety-net background poll re-sync cadence (5–360 minutes). |
| `MeetMesh__AllowPrivateFailureWebhooks` | No | `false` | Keep `false` in production so SSRF protection blocks private/loopback/metadata IP ranges and redirects on user-supplied failure webhooks. |

---

## Hosting Recommendations (Railway, Fly.io, VPS)

### Reverse Proxy & TLS Termination
MeetMesh enables ASP.NET Core `ForwardedHeaders` (`X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`) with `ForwardLimit = 1`, trusting loopback and RFC 1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) by default (extendable via `MeetMesh__TrustedProxies` / `MeetMesh__TrustedNetworks`). Place MeetMesh behind any TLS-terminating reverse proxy (**Traefik**, **Caddy**, **Nginx**, **Cloudflare Tunnel**, **Railway**, or **Fly.io**):
- Ensure your proxy forwards `X-Forwarded-Proto: https` and `X-Forwarded-Host`.
- Set `MeetMesh__PublicBaseUrl=https://<your-domain>` so Google OAuth callbacks, CSRF origin validation, and Google Calendar push webhooks construct the exact public HTTPS URL.
- MeetMesh sends `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy` automatically.

#### Cloudflare Tunnel (`cloudflared`) Notes
- `docker-compose.prod.yml` binds MeetMesh to `127.0.0.1:8080:8080`. Running your `cloudflared` container with `network_mode: host` lets you point your Cloudflare Tunnel Public Hostname directly to **`http://127.0.0.1:8080`** with no changes to `docker-compose.prod.yml` — even when `cloudflared` runs under a separate Linux user from `deploy` (as long as both users share the standard rootful Docker Engine).
- Because loopback and RFC 1918 ranges are trusted by default, no extra `MeetMesh__TrustedProxies` configuration is required for `cloudflared`.
- If you protect the MeetMesh hostname with a **Cloudflare Access** login policy and use Google Calendar push notifications, add a **Bypass** policy for `/api/webhooks/google` so Google's webhook deliveries are not blocked. If you also point an external uptime monitor at `/health` or `/health/live`, add a **Bypass** (or Service Auth) policy for those paths as well.
- See [Release, Version Control & CI/CD Runbook](release-and-cicd.md#15-optional-zero-open-port-ssh-via-cloudflare-tunnel--access) for tunneling GitHub Actions SSH deployments over Cloudflare Access Service Tokens.

### Shared Memory & RAM for Playwright Chromium
Headless Chromium uses `/dev/shm` heavily and can crash if left at Docker's default 64 MB limit:
- On Docker / VPS: set `shm_size: "512mb"` (already configured in `docker-compose.yml`).
- Recommended minimum memory: **1 GB RAM** (with `MeetMesh__MaxConcurrentBrowserJobs=2`; lower to `1` if running on 512 MB instances).

### Database Persistence & Key Ring
- **Migrations:** Applied automatically on startup behind a PostgreSQL advisory lock (`pg_advisory_lock`).
- **Data Protection Keys:** Stored in the `data_protection_keys` table in PostgreSQL, so scaling or restarting containers will never invalidate encrypted Google OAuth refresh tokens.
- **Hangfire Storage:** Uses the `hangfire` schema in the same PostgreSQL database — no Redis instance is required.

---

## Failure Notification Webhooks

Users can optionally configure a **Failure Alert Webhook URL** in **Working Hours & Alerts**. Whenever a poll transitions to `Failed` or `ActionRequired`, MeetMesh POSTs a universal JSON payload compatible with **Discord**, **Slack**, **ntfy**, and custom endpoints:

```json
{
  "title": "MeetMesh Sync Alert (Datumprikker)",
  "content": "[MeetMesh] Datumprikker poll sync Failed: Dinner Plan (SelectorMismatch) — ...",
  "text": "[MeetMesh] Datumprikker poll sync Failed: Dinner Plan (SelectorMismatch) — ...",
  "message": "[MeetMesh] Datumprikker poll sync Failed: Dinner Plan (SelectorMismatch) — ...",
  "pollId": "...",
  "provider": "Datumprikker",
  "pollUrl": "https://datumprikker.nl/p/...",
  "status": "Failed",
  "errorCode": "SelectorMismatch",
  "errorMessage": "...",
  "occurredAt": "2026-12-09T15:00:00Z"
}
```

In production (`AllowPrivateFailureWebhooks=false`), webhook URLs must use HTTPS and are DNS-resolved and validated to block loopback (`127.0.0.0/8`, `::1`), RFC 1918 private ranges, CGNAT, and cloud metadata (`169.254.169.254`) addresses.
