#!/usr/bin/env bash
set -Eeuo pipefail

# Production deployment script for MeetMesh (Docker Compose over SSH or local).
# Features:
#   - Exclusive flock guard against concurrent deployments
#   - Pre-flight image pull before stopping any running container
#   - Pre-deploy verified PostgreSQL backup (pg_dump)
#   - Unified JSON /health & version verification
#   - Automatic rollback to previous release on healthcheck failure

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="docker-compose.prod.yml"
LOCK_FILE="${MEETMESH_DEPLOY_LOCK:-/tmp/meet-mesh-deploy.lock}"

TARGET_IMAGE="ghcr.io/rubenbroere/meet-mesh"
TARGET_TAG=""
EXPECTED_VERSION=""
HEALTH_TIMEOUT="${HEALTH_TIMEOUT_SECONDS:-90}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8080/health}"
SKIP_BACKUP=false
GHCR_USER=""
GHCR_TOKEN_STDIN=false
LOGGED_IN_GHCR=false

usage() {
  cat >&2 <<'EOF'
Usage: deploy.sh --tag <tag> [options]
  --tag <tag>                Container image tag to deploy (required, e.g. 1.0.0)
  --image <image>            Container image repository (default: ghcr.io/rubenbroere/meet-mesh)
  --expected-version <ver>   Assert /health JSON "version" equals this value (optional)
  --dir <path>               Deployment directory containing .env and docker-compose.prod.yml
  --health-timeout <sec>     Seconds to wait for healthy status (default: 90)
  --skip-backup              Skip pre-deploy PostgreSQL pg_dump backup
  --ghcr-user <username>     GHCR username for docker login
  --ghcr-token-stdin         Read GHCR token from stdin for docker login
  -h, --help                 Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag)
      TARGET_TAG="$2"
      shift 2
      ;;
    --image)
      TARGET_IMAGE="$2"
      shift 2
      ;;
    --expected-version)
      EXPECTED_VERSION="$2"
      shift 2
      ;;
    --dir)
      DEPLOY_DIR="$2"
      shift 2
      ;;
    --health-timeout)
      HEALTH_TIMEOUT="$2"
      shift 2
      ;;
    --skip-backup)
      SKIP_BACKUP=true
      shift
      ;;
    --ghcr-user)
      GHCR_USER="$2"
      shift 2
      ;;
    --ghcr-token-stdin)
      GHCR_TOKEN_STDIN=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage
      exit 1
      ;;
  esac
done

if [[ -z "${TARGET_TAG}" ]]; then
  echo "ERROR: --tag is required." >&2
  usage
  exit 1
fi

if [[ ! "${TARGET_TAG}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]]; then
  echo "ERROR: Invalid --tag format '${TARGET_TAG}'." >&2
  exit 1
fi

if [[ ! "${TARGET_IMAGE}" =~ ^[a-z0-9][a-z0-9._/-]{0,254}$ ]]; then
  echo "ERROR: Invalid --image format '${TARGET_IMAGE}'." >&2
  exit 1
fi

if [[ ! "${HEALTH_TIMEOUT}" =~ ^[0-9]+$ ]] || [[ "${HEALTH_TIMEOUT}" -lt 5 ]]; then
  echo "ERROR: --health-timeout must be an integer >= 5 (got '${HEALTH_TIMEOUT}')." >&2
  exit 1
fi

# Read stdin token before acquiring flock / running subcommands
GHCR_TOKEN_VALUE=""
if [[ "${GHCR_TOKEN_STDIN}" == "true" ]]; then
  IFS= read -r GHCR_TOKEN_VALUE || true
elif [[ -n "${GHCR_TOKEN:-}" ]]; then
  GHCR_TOKEN_VALUE="${GHCR_TOKEN}"
fi

# shellcheck disable=SC2329 # Invoked via trap EXIT
cleanup() {
  if [[ "${LOGGED_IN_GHCR}" == "true" ]]; then
    docker logout ghcr.io >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# Serialize concurrent deployments on this host
exec 9>"${LOCK_FILE}"
if ! flock -w 120 9; then
  echo "ERROR: Timed out waiting for another MeetMesh deployment to finish (${LOCK_FILE})." >&2
  exit 1
fi

cd "${DEPLOY_DIR}"

if [[ ! -f ".env" ]]; then
  echo "ERROR: Missing ${DEPLOY_DIR}/.env. Create it from .env.example before deploying." >&2
  exit 1
fi

if [[ ! -f "${COMPOSE_FILE}" ]]; then
  echo "ERROR: Missing ${DEPLOY_DIR}/${COMPOSE_FILE}." >&2
  exit 1
fi

read_state_var() {
  local file="$1"
  local key="$2"
  if [[ ! -f "${file}" ]]; then
    return
  fi
  local line
  line="$(grep -E "^${key}=" "${file}" | tail -n 1 || true)"
  printf '%s' "${line#*=}"
}

write_release_env() {
  local image="$1"
  local tag="$2"
  local tmp=".release.env.tmp"
  cat > "${tmp}" <<EOF
MEETMESH_IMAGE=${image}
MEETMESH_TAG=${tag}
EOF
  mv -f "${tmp}" ".release.env"
}

json_field() {
  local json="$1"
  local field="$2"
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "${json}" | jq -r ".${field} // empty" 2>/dev/null || true
  elif command -v python3 >/dev/null 2>&1; then
    printf '%s' "${json}" | python3 -c "import json,sys; d=json.load(sys.stdin); v=d.get(sys.argv[1], ''); print('' if v is None else v)" "${field}" 2>/dev/null || true
  else
    printf '%s' "${json}" | sed -n "s/.*\"${field}\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n 1
  fi
}

wait_for_db_healthy() {
  local deadline=$((SECONDS + 60))
  while [[ "${SECONDS}" -lt "${deadline}" ]]; do
    local cid status
    cid="$(docker compose -f "${COMPOSE_FILE}" ps -q db)"
    if [[ -n "${cid}" ]]; then
      status="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${cid}" 2>/dev/null || true)"
      if [[ "${status}" == "healthy" ]]; then
        return 0
      fi
    fi
    sleep 2
  done
  echo "ERROR: PostgreSQL (db) did not become healthy within 60s." >&2
  return 1
}

LAST_HEALTH_JSON=""
wait_for_app_healthy() {
  local expected_ver="$1"
  local timeout_sec="$2"
  local deadline=$((SECONDS + timeout_sec))
  LAST_HEALTH_JSON=""

  while [[ "${SECONDS}" -lt "${deadline}" ]]; do
    local cid running health_state
    cid="$(docker compose -f "${COMPOSE_FILE}" ps -q app)"
    if [[ -n "${cid}" ]]; then
      running="$(docker inspect --format='{{.State.Running}}' "${cid}" 2>/dev/null || echo "false")"
      health_state="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${cid}" 2>/dev/null || echo "unknown")"

      if [[ "${running}" == "true" && ( "${health_state}" == "healthy" || "${health_state}" == "none" ) ]]; then
        local body
        if body="$(curl -fsS --max-time 5 "${HEALTH_URL}" 2>/dev/null)"; then
          local status version
          status="$(json_field "${body}" "status")"
          version="$(json_field "${body}" "version")"

          if [[ "${status}" == "Healthy" || "${status}" == "Degraded" ]]; then
            if [[ -n "${expected_ver}" && "${version}" != "${expected_ver}" ]]; then
              echo "[deploy] Waiting: /health returned version '${version}', expected '${expected_ver}'..."
            else
              LAST_HEALTH_JSON="${body}"
              if [[ "${status}" == "Degraded" ]]; then
                echo "[deploy] WARNING: /health reported 'Degraded' (e.g. external Keycloak discovery unreachable). Continuing because core services are healthy."
              fi
              return 0
            fi
          fi
        fi
      fi
    fi
    sleep 3
  done

  return 1
}

# Capture previous release for automatic rollback
PREV_IMAGE="$(read_state_var ".current-release" "IMAGE")"
PREV_TAG="$(read_state_var ".current-release" "TAG")"
if [[ -z "${PREV_IMAGE}" || -z "${PREV_TAG}" ]]; then
  LIVE_CID="$(docker compose -f "${COMPOSE_FILE}" ps -q app || true)"
  if [[ -n "${LIVE_CID}" ]]; then
    LIVE_REF="$(docker inspect --format='{{.Config.Image}}' "${LIVE_CID}" 2>/dev/null || true)"
    if [[ "${LIVE_REF}" == *:* ]]; then
      PREV_IMAGE="${LIVE_REF%:*}"
      PREV_TAG="${LIVE_REF##*:}"
    fi
  fi
fi

echo "[deploy] Target release : ${TARGET_IMAGE}:${TARGET_TAG}"
if [[ -n "${PREV_IMAGE}" && -n "${PREV_TAG}" ]]; then
  echo "[deploy] Active release : ${PREV_IMAGE}:${PREV_TAG}"
else
  echo "[deploy] Active release : none (initial deployment)"
fi

# Authenticate to GHCR if credentials were provided
if [[ -n "${GHCR_USER}" && -n "${GHCR_TOKEN_VALUE}" ]]; then
  echo "[deploy] Authenticating to ghcr.io as ${GHCR_USER}..."
  printf '%s' "${GHCR_TOKEN_VALUE}" | docker login ghcr.io --username "${GHCR_USER}" --password-stdin >/dev/null
  LOGGED_IN_GHCR=true
fi

# Pull target image BEFORE touching any running container
echo "[deploy] Pulling ${TARGET_IMAGE}:${TARGET_TAG}..."
MEETMESH_IMAGE="${TARGET_IMAGE}" MEETMESH_TAG="${TARGET_TAG}" \
  docker compose -f "${COMPOSE_FILE}" pull app

# Ensure PostgreSQL is running and healthy before backup & migration
echo "[deploy] Ensuring PostgreSQL (db) is running and healthy..."
MEETMESH_IMAGE="${TARGET_IMAGE}" MEETMESH_TAG="${TARGET_TAG}" \
  docker compose -f "${COMPOSE_FILE}" up -d db
wait_for_db_healthy

# Pre-deploy database backup
BACKUP_FILE=""
if [[ "${SKIP_BACKUP}" == "false" ]]; then
  BACKUP_LABEL="pre-deploy-${PREV_TAG:-init}-to-${TARGET_TAG}"
  BACKUP_FILE="$("${SCRIPT_DIR}/backup-db.sh" --dir "${DEPLOY_DIR}" --label "${BACKUP_LABEL}")"
else
  echo "[deploy] Skipping pre-deploy database backup (--skip-backup)."
fi

# Activate target release
echo "[deploy] Starting ${TARGET_IMAGE}:${TARGET_TAG}..."
write_release_env "${TARGET_IMAGE}" "${TARGET_TAG}"
MEETMESH_IMAGE="${TARGET_IMAGE}" MEETMESH_TAG="${TARGET_TAG}" \
  docker compose -f "${COMPOSE_FILE}" up -d --no-build --remove-orphans app

echo "[deploy] Waiting up to ${HEALTH_TIMEOUT}s for ${HEALTH_URL}..."
if wait_for_app_healthy "${EXPECTED_VERSION}" "${HEALTH_TIMEOUT}"; then
  echo "[deploy] Health verification passed!"
  echo "[deploy] Health payload: ${LAST_HEALTH_JSON}"

  # Rotate release state files atomically
  if [[ -n "${PREV_IMAGE}" && -n "${PREV_TAG}" && "${PREV_IMAGE}:${PREV_TAG}" != "${TARGET_IMAGE}:${TARGET_TAG}" ]]; then
    cat > ".previous-release.tmp" <<EOF
IMAGE=${PREV_IMAGE}
TAG=${PREV_TAG}
REPLACED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
    mv -f ".previous-release.tmp" ".previous-release"
  fi

  cat > ".current-release.tmp" <<EOF
IMAGE=${TARGET_IMAGE}
TAG=${TARGET_TAG}
DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
BACKUP_FILE=${BACKUP_FILE}
EOF
  mv -f ".current-release.tmp" ".current-release"

  # Prune dangling layers only (preserves tagged previous images for fast rollback)
  docker image prune -f >/dev/null 2>&1 || true

  echo "[deploy] Deployment of ${TARGET_IMAGE}:${TARGET_TAG} succeeded."
  exit 0
fi

# --- Failure path: log diagnostics and automatically roll back ---
echo "ERROR: ${TARGET_IMAGE}:${TARGET_TAG} failed health verification within ${HEALTH_TIMEOUT}s!" >&2
echo "[deploy] Last 80 lines of app logs:" >&2
docker compose -f "${COMPOSE_FILE}" logs --tail=80 app >&2 || true

if [[ -n "${PREV_IMAGE}" && -n "${PREV_TAG}" && "${PREV_IMAGE}:${PREV_TAG}" != "${TARGET_IMAGE}:${TARGET_TAG}" ]]; then
  echo "[deploy] Initiating automatic rollback to ${PREV_IMAGE}:${PREV_TAG}..." >&2
  write_release_env "${PREV_IMAGE}" "${PREV_TAG}"
  MEETMESH_IMAGE="${PREV_IMAGE}" MEETMESH_TAG="${PREV_TAG}" \
    docker compose -f "${COMPOSE_FILE}" up -d --no-build app

  if wait_for_app_healthy "" "${HEALTH_TIMEOUT}"; then
    echo "[deploy] Automatic rollback to ${PREV_IMAGE}:${PREV_TAG} SUCCEEDED." >&2
    echo "[deploy] Rollback health payload: ${LAST_HEALTH_JSON}" >&2
  else
    echo "CRITICAL: Automatic rollback to ${PREV_IMAGE}:${PREV_TAG} ALSO FAILED health verification!" >&2
  fi
else
  echo "[deploy] No distinct previous release available for automatic rollback." >&2
fi

if [[ -n "${BACKUP_FILE}" ]]; then
  cat >&2 <<EOF
[deploy] Pre-deploy PostgreSQL backup preserved at: ${BACKUP_FILE}
[deploy] If the failed release applied an incompatible schema migration, restore manually:
  docker compose -f ${COMPOSE_FILE} stop app
  gunzip -c "${BACKUP_FILE}" | docker compose -f ${COMPOSE_FILE} exec -T db psql -U "\${POSTGRES_USER:-meet_mesh}" -d "\${POSTGRES_DB:-meet_mesh}"
  docker compose -f ${COMPOSE_FILE} start app
EOF
fi

exit 1
