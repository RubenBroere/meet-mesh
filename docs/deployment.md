# Production Deployment & Releases

MeetMesh ships as a single Linux container (`ghcr.io/rubenbroere/meet-mesh`) bundling the React SPA, `.NET 10` API, embedded Hangfire worker, and Playwright Chromium on port `8080`.

## 1. Container, Resources & Persistence

Deploy with `docker-compose.prod.yml` (or `./deploy/deploy.sh --tag <version>`, which backs up PostgreSQL, checks `/health`, and auto-rolls back on failure):

```bash
MEETMESH_TAG=1.0.0 docker compose -f docker-compose.prod.yml up -d
```

- **Chromium Memory:** Keep `shm_size: "512mb"` (configured in `docker-compose.prod.yml`) and allocate at least **1 GB RAM** (set `MeetMesh__MaxConcurrentBrowserJobs=1` on 512 MB hosts).
- **PostgreSQL 17 Only:** EF Core migrations (guarded by an advisory lock), ASP.NET Core Data Protection keys, and Hangfire queues all persist in PostgreSQL — no Redis required.

## 2. Configuration & First-Boot Admin

Copy [`.env.example`](../.env.example) to `/opt/meet-mesh/.env` (`chmod 600`) for the complete, documented list of environment variables. CI/CD never overwrites `.env`.

Key production settings:

- **Required:** `POSTGRES_PASSWORD`, `MeetMesh__PublicBaseUrl` (must be `https://`).
- **Recommended:** `MeetMesh__DataProtectionMasterKey` (`>= 32` chars; encrypts persisted OAuth/poll tokens at rest) and `MeetMesh__SupportEmail` (shown on `/privacy`).
- **First-Boot Admin:** Set `MeetMesh__BootstrapAdminEmail` and `MeetMesh__BootstrapAdminPassword` (12–128 chars) before first startup. Bootstrapping runs **only when the `users` table is empty**; you may remove the password variable afterward.
- **Google OAuth (Optional):** `Google__ClientId` and `Google__ClientSecret` (see [Calendars & Poll Setup](calendars-and-polls.md)).
- **SSRF Protection:** Keep `MeetMesh__AllowPrivateCalendarFeeds=false` and `MeetMesh__AllowPrivateFailureWebhooks=false`.
- **Invites & Resets (No SMTP):** Admins generate single-use invite and password-reset links directly from the **Users** tab.

## 3. Reverse Proxy & Cloudflare Tunnel

Place MeetMesh behind any TLS-terminating reverse proxy (Traefik, Caddy, Nginx, Cloudflare Tunnel, Railway, Fly.io) forwarding `X-Forwarded-Proto: https` and `X-Forwarded-Host`. Loopback and RFC 1918 networks are trusted by default (`ForwardLimit=1`); extend via `MeetMesh__TrustedProxies__0` / `MeetMesh__TrustedNetworks__0` if needed.

### Cloudflare Tunnel (`cloudflared`)

- `docker-compose.prod.yml` binds MeetMesh to `127.0.0.1:8080`. Running `cloudflared` with `network_mode: host` lets you route your tunnel directly to `http://127.0.0.1:8080` without editing `docker-compose.prod.yml`.
- If you enable a Cloudflare Access login policy on the app hostname, add **Bypass** policies for `/api/webhooks/google`, `/health` (if externally monitored), and—for Google OAuth verification—`/`, `/login`, `/privacy`, and `/terms`.
- **Optional Zero-Open-Port SSH Deploys:** Add an SSH tunnel hostname (e.g. `ssh-deploy.<domain>` → `127.0.0.1:22`), protect it with a **`Service Auth`** policy (not `Allow`) bound to a Cloudflare Access Service Token, add `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` to GitHub secrets, and generate `SSH_KNOWN_HOSTS` from the host key:
  ```bash
  awk '{print "ssh-deploy.yourdomain.com", $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub
  ```

## 4. Health Probes & Failure Webhooks

- **`GET /health/live`** — Fast process liveness probe (`self` only).
- **`GET /health/ready`** — Dependency readiness (`postgresql`, `hangfire`, `playwright`).
- **`GET /health`** — Combined JSON summary with `version`, `commit`, and `buildDate` (`200` Healthy/Degraded, `503` Unhealthy; polled by Docker `HEALTHCHECK` and `deploy/deploy.sh`).
- **Failure Webhooks:** Users can configure an HTTPS webhook URL in **Settings → Alerts**. When a poll enters `Failed` or `ActionRequired`, MeetMesh POSTs a universal JSON payload compatible with **Discord**, **Slack**, **ntfy**, and custom endpoints.

## 5. CI/CD, Releases & Rollbacks

### GitHub `production` Environment

Create a `production` GitHub Environment restricted to tag pattern `v*.*.*` (automatic `Release`) and branch `main` (manual `Deploy`), with these secrets:

| Secret                                                                      | Required      | Purpose                                                                                                   |
| --------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS`, `DEPLOY_PATH` | Yes           | Dedicated non-root deploy user & target directory (e.g. `/opt/meet-mesh`), with strict host key checking. |
| `SSH_PORT`                                                                  | No            | Custom SSH port if not `22` (unset for Cloudflare Tunnel SSH).                                            |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`                            | CF Tunnel SSH | Enables `cloudflared access ssh` proxying in `deploy-reusable.yml`.                                       |
| `GHCR_READ_TOKEN`, `GHCR_USERNAME`                                          | Private GHCR  | Only needed if pulling from a private package outside same-repo `GITHUB_TOKEN`.                           |

### Cutting a Release

Pushing an annotated SemVer tag triggers CI verification, publishes `ghcr.io/rubenbroere/meet-mesh:<X.Y.Z>` with build provenance attestation, creates a GitHub Release, takes a pre-deploy DB backup, deploys, and verifies `/health` (auto-rolling back on failure):

```bash
git checkout main && git pull --ff-only origin main
git tag -a v1.0.0 -m "Release v1.0.0" && git push origin v1.0.0
```

### Rollbacks & Database Recovery

- **Via GitHub Actions:** Run **Actions → Deploy** with a previous tag (e.g. `1.0.0`).
- **Directly on the server:**
  ```bash
  cd /opt/meet-mesh && ./deploy/rollback.sh              # or: ./deploy/rollback.sh --tag 1.0.0
  ```
- **Restore a pre-deploy DB backup** (stored in `/opt/meet-mesh/backups/`, latest 10 retained; use `./deploy/backup-db.sh --label manual` for ad-hoc snapshots):
  ```bash
  cd /opt/meet-mesh
  docker compose -f docker-compose.prod.yml stop app
  gunzip -c backups/<backup-file>.sql.gz \
    | docker compose -f docker-compose.prod.yml exec -T db psql -U meet_mesh -d meet_mesh
  docker compose -f docker-compose.prod.yml start app
  ```
