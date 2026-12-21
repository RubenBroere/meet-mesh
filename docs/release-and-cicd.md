# Release, Version Control & CI/CD Runbook

MeetMesh uses a **SemVer tag-driven GitHub Actions pipeline** that builds immutable container images, publishes them to **GitHub Container Registry (`ghcr.io`)** with build provenance attestation, creates a **GitHub Release**, and deploys safely over SSH to your Linux server using **Docker Compose**.

---

## Architecture & Workflow Overview

1. **Pull Requests (`CI` — `.github/workflows/ci.yml`)**
   - Builds and tests `.NET 10` (`Release`, warnings as errors) + NuGet vulnerability audit.
   - Generates OpenAPI/Orval frontend types, lints, typechecks, tests, builds, and audits production npm dependencies.
   - Validates `deploy/*.sh` with `bash -n` and `shellcheck`, and validates `docker-compose.prod.yml`.
   - Builds the production Docker image with GitHub Actions layer caching (`push: false`).
2. **SemVer Tag Push (`Release` — `.github/workflows/release.yml`)**
   - Triggered on strict SemVer tags matching `vX.Y.Z` (for example `v1.0.0`, `v1.2.3`).
   - Re-runs the `CI` verification jobs (`backend`, `frontend`, `infra`) before publishing, skipping the redundant throwaway `docker` build because `publish` builds the release image next.
   - Builds and pushes `ghcr.io/rubenbroere/meet-mesh` with tags `X.Y.Z`, `X.Y`, `X`, `latest`, and `sha-<short>`, embedding `APP_VERSION`, `GIT_SHA`, and `BUILD_DATE` into OCI labels, .NET assembly metadata, `/health`, and the React SPA footer.
   - Attaches a GitHub build provenance attestation (`actions/attest-build-provenance`).
   - Creates a GitHub Release with categorized release notes (`.github/release.yml`).
   - Deploys the exact tagged image to your server via the protected **`production`** GitHub Environment.
3. **Manual Deploy / Rollback (`Deploy` — `.github/workflows/deploy.yml`)**
   - Dispatched manually from the GitHub Actions UI to re-deploy or roll back to any published GHCR tag (e.g., `1.0.0` or `sha-d7d67d4`).
4. **Security & Dependency Health (`CodeQL` — `.github/workflows/codeql.yml`, `Dependabot` — `.github/dependabot.yml`)**
   - CodeQL v4 scans `csharp`, `javascript-typescript`, and `actions` on pushes to `main`, pull requests, and a weekly Monday schedule.
   - Dependabot opens weekly grouped update PRs for `nuget`, `npm`, `github-actions`, and `docker` (ignoring `Microsoft.Playwright` and `mcr.microsoft.com/playwright/dotnet` so both stay pinned in lockstep).

---

## 1. One-Time Server Setup

Run these steps once on your Linux production server (Ubuntu/Debian example).

### 1.1 Prerequisites
Ensure Docker Engine, the Docker Compose v2 plugin, `curl`, `gzip`, and `flock` (`util-linux`) are installed:

```bash
docker --version
docker compose version
curl --version
```

### 1.2 Create a Dedicated `deploy` User & App Directory
Avoid deploying as `root`. Create a dedicated user with access to Docker and `/opt/meet-mesh`:

```bash
sudo adduser --disabled-password --gecos "MeetMesh Deploy" deploy
sudo usermod -aG docker deploy
sudo mkdir -p /opt/meet-mesh/backups
sudo chown -R deploy:deploy /opt/meet-mesh
sudo chmod 750 /opt/meet-mesh
sudo chmod 700 /opt/meet-mesh/backups
```

### 1.3 Generate a Dedicated SSH Deploy Keypair
Generate an `ed25519` keypair (on your workstation or temporarily on the server) dedicated exclusively to GitHub Actions deployments:

```bash
ssh-keygen -t ed25519 -C "github-actions-meet-mesh-deploy" -f meet-mesh-deploy-key -N ""
```

Install the **public key** (`meet-mesh-deploy-key.pub`) on the server:

```bash
sudo -u deploy mkdir -p /home/deploy/.ssh
sudo -u deploy chmod 700 /home/deploy/.ssh
cat meet-mesh-deploy-key.pub | sudo -u deploy tee -a /home/deploy/.ssh/authorized_keys
sudo -u deploy chmod 600 /home/deploy/.ssh/authorized_keys
```

Capture the server's SSH host key fingerprint for strict host key verification (`SSH_KNOWN_HOSTS`):

```bash
ssh-keyscan -p 22 <YOUR_SERVER_IP_OR_DOMAIN>
```

Harden `sshd` for the `deploy` user by creating `/etc/ssh/sshd_config.d/99-deploy.conf`:

```sshd
Match User deploy
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PubkeyAuthentication yes
    AllowTcpForwarding no
    X11Forwarding no
    AllowAgentForwarding no
    PermitTunnel no
```

Validate and reload `sshd`:

```bash
sudo sshd -t && sudo systemctl reload ssh
```

> [!IMPORTANT]
> Save the **private key** (`meet-mesh-deploy-key`) into GitHub Environment secrets (`SSH_PRIVATE_KEY`), then delete the temporary key files from disk.

### 1.4 Create Production `.env` on the Server
Copy `.env.example` to `/opt/meet-mesh/.env` on the server and populate all production secrets (`POSTGRES_PASSWORD`, `MeetMesh__PublicBaseUrl`, `MeetMesh__DataProtectionMasterKey`, initial `MeetMesh__BootstrapAdminEmail`/`MeetMesh__BootstrapAdminPassword` for first boot, and optional `Google__ClientId` / `Google__ClientSecret`):

```bash
sudo -u deploy nano /opt/meet-mesh/.env
sudo chmod 600 /opt/meet-mesh/.env
```

> [!NOTE]
> CI/CD **never** overwrites `/opt/meet-mesh/.env`. It only syncs `docker-compose.prod.yml` and `deploy/*.sh`, and records the active image tag in `/opt/meet-mesh/.release.env`.

### 1.5 Optional: Zero-Open-Port SSH via Cloudflare Tunnel & Access
If your server sits behind NAT/firewall with no open SSH port and already runs `cloudflared` in Docker (including under a separate Linux user from `deploy`, provided both users share the standard rootful Docker Engine), you can tunnel GitHub Actions SSH through **Cloudflare Zero Trust Free**:

1. **Run `cloudflared` with `network_mode: host`** so it can reach both MeetMesh (`127.0.0.1:8080`) and the host SSH daemon (`127.0.0.1:22`) without modifying `docker-compose.prod.yml`:
   ```yaml
   services:
     cloudflared:
       image: cloudflare/cloudflared:latest
       command: tunnel --no-autoupdate run --token ${CF_TUNNEL_TOKEN}
       restart: unless-stopped
       network_mode: host
   ```
   *(If other containers previously used a Docker bridge network with `cloudflared`, bind them to localhost-only ports such as `127.0.0.1:8081:80` and update their tunnel services accordingly.)*
2. **Add Tunnel Public Hostnames** in **Cloudflare Zero Trust → Networks → Tunnels**:
   - Web app: `meet-mesh.yourdomain.com` → `HTTP` → `127.0.0.1:8080`
   - SSH: `ssh-deploy.yourdomain.com` → `SSH` → `127.0.0.1:22`
3. **Create a Cloudflare Access Service Token** (**Zero Trust → Access → Service Auth → Service Tokens**):
   - Save the **Client ID** and **Client Secret** for `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`.
4. **Protect the SSH Hostname with a `Service Auth` Policy** (**Zero Trust → Access → Applications → Add an application → Self-hosted**):
   - Domain: `ssh-deploy.yourdomain.com`
   - Policy Action: **`Service Auth`** *(do not use `Allow`, which requires interactive browser login)*
   - Include: **Service Token** → select the token created above.
5. **Generate `SSH_KNOWN_HOSTS`** directly from your server's host key (instead of `ssh-keyscan`):
   ```bash
   awk '{print "ssh-deploy.yourdomain.com", $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub
   ```

When `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` are configured in the `production` GitHub Environment, `.github/workflows/deploy-reusable.yml` automatically installs `cloudflared` on the runner and proxies SSH via `cloudflared access ssh` while enforcing `StrictHostKeyChecking=yes`.

---

## 2. One-Time GitHub Repository Configuration

### 2.1 Create the `production` GitHub Environment
In GitHub: **Settings → Environments → New environment → `production`**.

Recommended protection rules:
- **Required reviewers:** Add yourself if you want a one-click manual approval prompt before production deploys execute.
- **Deployment branches and tags:** Choose *Selected branches and tags* and add:
  - Tag pattern: `v*.*.*` (for automatic `Release`)
  - Branch: `main` (for manual `Deploy` dispatches)

### 2.2 Add Environment Secrets (Scoped to `production`)

| Secret | Required | Description |
| --- | --- | --- |
| `SSH_HOST` | Yes | Server IP address, DNS hostname, or Cloudflare Tunnel SSH hostname (e.g. `ssh-deploy.yourdomain.com`). |
| `SSH_USER` | Yes | SSH username (e.g. `deploy`). |
| `SSH_PRIVATE_KEY` | Yes | Contents of the `ed25519` private key. |
| `SSH_KNOWN_HOSTS` | Yes | Output of `ssh-keyscan -p <port> <SSH_HOST>` (or `awk '{print "<SSH_HOST>", $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub` when using Cloudflare Tunnel SSH). Enforces `StrictHostKeyChecking=yes`. |
| `DEPLOY_PATH` | Yes | Absolute deployment directory on the server (e.g. `/opt/meet-mesh`). |
| `SSH_PORT` | No | Custom SSH port if not `22` (leave unset when using Cloudflare Tunnel SSH). |
| `CF_ACCESS_CLIENT_ID` | Only for CF Tunnel SSH | Cloudflare Access Service Token Client ID. When paired with `CF_ACCESS_CLIENT_SECRET`, deploys connect via `cloudflared access ssh`. |
| `CF_ACCESS_CLIENT_SECRET` | Only for CF Tunnel SSH | Cloudflare Access Service Token Client Secret. |
| `GHCR_READ_TOKEN` | Only if private | Fine-grained/classic PAT with `read:packages` if the GHCR package is private and you deploy from an external context. For same-repo runs, `GITHUB_TOKEN` is used automatically. |
| `GHCR_USERNAME` | No | GitHub username paired with `GHCR_READ_TOKEN` (defaults to `github.actor`). |

### 2.3 Configure Branch & Tag Protection Rulesets
In GitHub: **Settings → Rules → Rulesets**:

1. **Protect `main` branch:**
   - Target branch: `main`
   - Require a pull request before merging
   - Require branches to be up to date before merging (recommended since `CI` runs on pull requests rather than post-merge pushes to `main`)
   - Require status checks to pass before merging:
     - `Backend`
     - `Frontend`
     - `Infra`
     - `Docker`
   - Block force pushes & branch deletion
2. **Protect release tags (`v*`):**
   - Target tag pattern: `v*`
   - Restrict updates and deletions (ensures released tags remain immutable for auditability and rollbacks).

---

## 3. Day-to-Day Release Workflow

Follow Semantic Versioning (`MAJOR.MINOR.PATCH`):
- **PATCH (`v1.0.1`):** Bug fixes, security patches, dependency updates.
- **MINOR (`v1.1.0`):** Backward-compatible features.
- **MAJOR (`v2.0.0`):** Breaking changes or major milestones.

### Cutting a Release
```bash
git checkout main
git pull --ff-only origin main

# Create an annotated SemVer tag and push it
git tag -a v1.0.0 -m "Release v1.0.0"
git push origin v1.0.0
```

What happens automatically:
1. GitHub Actions runs the `backend`, `frontend`, and `infra` CI verification jobs (`verify`), skipping the duplicate throwaway Docker build.
2. Builds `ghcr.io/rubenbroere/meet-mesh:1.0.0` (+ `1.0`, `1`, `latest`, `sha-<short>`), pushes it to GHCR, attaches provenance attestation, and creates the GitHub Release (`publish`).
3. Connects over SSH to your server (`deploy`), pulls the new image, takes a compressed `pg_dump` backup in `/opt/meet-mesh/backups/`, restarts `app`, and verifies `GET http://127.0.0.1:8080/health` returns HTTP `200` with `"version": "1.0.0"`.
4. If health verification fails, `deploy/deploy.sh` prints the last 80 lines of container logs, automatically rolls back to the previous image, and fails the workflow run.

---

## 4. Rollbacks & Database Recovery

### Option A: Roll Back via GitHub Actions (Recommended)
1. Go to **Actions → Deploy → Run workflow**.
2. Enter the previous release tag (e.g. `1.0.0` or `v1.0.0`) and an audit reason.
3. Click **Run workflow** (and approve the `production` gate if enabled).

### Option B: Roll Back Directly on the Server
```bash
cd /opt/meet-mesh
./deploy/rollback.sh
# Or target a specific version:
./deploy/rollback.sh --tag 1.0.0
```

### Restoring a Pre-Deploy Database Backup
Every deployment automatically creates a verified backup in `/opt/meet-mesh/backups/pre-deploy-<from>-to-<to>-<timestamp>.sql.gz` (retaining the latest 10 by default).

If you need to restore a database snapshot after rolling back an incompatible schema change:

```bash
cd /opt/meet-mesh
ls -lh backups/

# Stop the app so no migrations or Hangfire jobs touch PostgreSQL during restore
docker compose -f docker-compose.prod.yml stop app

# Restore the chosen backup (replace filename & user/db if customized in .env)
gunzip -c backups/pre-deploy-1.0.0-to-1.1.0-20261215T150000Z.sql.gz \
  | docker compose -f docker-compose.prod.yml exec -T db psql -U meet_mesh -d meet_mesh

# Start the rolled-back app container
docker compose -f docker-compose.prod.yml start app
```

### Manual Ad-Hoc Backup
```bash
cd /opt/meet-mesh
./deploy/backup-db.sh --label manual
```
