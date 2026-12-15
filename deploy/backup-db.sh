#!/usr/bin/env bash
set -Eeuo pipefail

# Creates a compressed, verified PostgreSQL backup from the running MeetMesh `db` container
# and prunes older backups beyond the configured retention count.
#
# Logs go to stderr; the created backup file path is printed to stdout.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="docker-compose.prod.yml"
LABEL="manual"
RETENTION="${BACKUP_RETENTION_COUNT:-10}"

usage() {
  cat >&2 <<'EOF'
Usage: backup-db.sh [options]
  --dir <path>         Deployment directory containing .env and docker-compose.prod.yml
  --label <label>      Short label included in backup filename (default: manual)
  --retention <count>  Number of backups to retain (default: 10)
  -h, --help           Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      DEPLOY_DIR="$2"
      shift 2
      ;;
    --label)
      LABEL="$2"
      shift 2
      ;;
    --retention)
      RETENTION="$2"
      shift 2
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

if [[ ! "${RETENTION}" =~ ^[0-9]+$ ]] || [[ "${RETENTION}" -lt 1 ]]; then
  echo "ERROR: --retention must be a positive integer (got '${RETENTION}')." >&2
  exit 1
fi

# Sanitize label for safe filenames
SAFE_LABEL="$(printf '%s' "${LABEL}" | tr -cs 'A-Za-z0-9._-' '-' | sed 's/^-//;s/-$//')"
if [[ -z "${SAFE_LABEL}" ]]; then
  SAFE_LABEL="manual"
fi

# Read a simple KEY=VALUE entry from .env without executing shell expansion on secrets
read_env_value() {
  local env_file="$1"
  local key="$2"
  local default_value="$3"
  local line value

  line="$(grep -E "^[[:space:]]*${key}=" "${env_file}" | tail -n 1 || true)"
  if [[ -z "${line}" ]]; then
    printf '%s' "${default_value}"
    return
  fi

  value="${line#*=}"
  value="${value%$'\r'}"
  # Strip matching surrounding single or double quotes
  if [[ "${value}" =~ ^\".*\"$ ]] || [[ "${value}" =~ ^\'.*\'$ ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "${value}"
}

cd "${DEPLOY_DIR}"

if [[ ! -f ".env" ]]; then
  echo "ERROR: Missing .env in ${DEPLOY_DIR}" >&2
  exit 1
fi

if [[ ! -f "${COMPOSE_FILE}" ]]; then
  echo "ERROR: Missing ${COMPOSE_FILE} in ${DEPLOY_DIR}" >&2
  exit 1
fi

PG_USER="$(read_env_value ".env" "POSTGRES_USER" "meet_mesh")"
PG_DB="$(read_env_value ".env" "POSTGRES_DB" "meet_mesh")"

BACKUP_DIR="${DEPLOY_DIR}/backups"
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/${SAFE_LABEL}-${TIMESTAMP}.sql.gz"
TMP_FILE="${BACKUP_FILE}.tmp"

cleanup_tmp() {
  rm -f "${TMP_FILE}"
}
trap cleanup_tmp EXIT

echo "[backup] Checking PostgreSQL container health..." >&2
DB_CID="$(docker compose -f "${COMPOSE_FILE}" ps -q db)"
if [[ -z "${DB_CID}" ]]; then
  echo "ERROR: PostgreSQL container (db) is not running." >&2
  exit 1
fi

DB_STATUS="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${DB_CID}")"
if [[ "${DB_STATUS}" != "healthy" && "${DB_STATUS}" != "running" ]]; then
  echo "ERROR: PostgreSQL container is not healthy (status: ${DB_STATUS})." >&2
  exit 1
fi

echo "[backup] Dumping database '${PG_DB}' to ${BACKUP_FILE}..." >&2
umask 077
docker compose -f "${COMPOSE_FILE}" exec -T db \
  pg_dump -U "${PG_USER}" -d "${PG_DB}" --clean --if-exists --no-owner --no-acl \
  | gzip -9 > "${TMP_FILE}"

if [[ ! -s "${TMP_FILE}" ]]; then
  echo "ERROR: Backup archive is empty." >&2
  exit 1
fi

if ! gzip -t "${TMP_FILE}"; then
  echo "ERROR: Backup archive failed gzip integrity check." >&2
  exit 1
fi

mv -f "${TMP_FILE}" "${BACKUP_FILE}"
chmod 600 "${BACKUP_FILE}"

BACKUP_SIZE="$(du -h "${BACKUP_FILE}" | cut -f1)"
echo "[backup] Backup complete (${BACKUP_SIZE}): ${BACKUP_FILE}" >&2

# Prune older backups beyond retention limit
mapfile -t ALL_BACKUPS < <(find "${BACKUP_DIR}" -maxdepth 1 -type f -name '*.sql.gz' -printf '%T@ %p\n' | sort -rn | awk '{$1=""; sub(/^ /,""); print}')
if [[ "${#ALL_BACKUPS[@]}" -gt "${RETENTION}" ]]; then
  for ((i = RETENTION; i < ${#ALL_BACKUPS[@]}; i++)); do
    echo "[backup] Pruning old backup: ${ALL_BACKUPS[i]}" >&2
    rm -f "${ALL_BACKUPS[i]}"
  done
fi

printf '%s\n' "${BACKUP_FILE}"
