#!/usr/bin/env bash
set -Eeuo pipefail

# Manual server-side rollback helper for MeetMesh.
# Rolls back to `.previous-release` by default, or to an explicit `--tag <tag>`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
TARGET_IMAGE=""
TARGET_TAG=""
SKIP_BACKUP=false

usage() {
  cat >&2 <<'EOF'
Usage: rollback.sh [options]
  --tag <tag>       Roll back to a specific tag instead of .previous-release
  --image <image>   Override image repository (default: from .previous-release or ghcr.io/rubenbroere/meet-mesh)
  --dir <path>      Deployment directory (default: parent of deploy/)
  --skip-backup     Skip taking a safety backup before rolling back
  -h, --help        Show this help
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
    --dir)
      DEPLOY_DIR="$2"
      shift 2
      ;;
    --skip-backup)
      SKIP_BACKUP=true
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

if [[ -z "${TARGET_TAG}" ]]; then
  if [[ ! -f "${DEPLOY_DIR}/.previous-release" ]]; then
    echo "ERROR: No ${DEPLOY_DIR}/.previous-release file found. Pass --tag <tag> explicitly." >&2
    exit 1
  fi
  TARGET_TAG="$(read_state_var "${DEPLOY_DIR}/.previous-release" "TAG")"
  if [[ -z "${TARGET_IMAGE}" ]]; then
    TARGET_IMAGE="$(read_state_var "${DEPLOY_DIR}/.previous-release" "IMAGE")"
  fi
fi

if [[ -z "${TARGET_TAG}" ]]; then
  echo "ERROR: Could not determine rollback tag." >&2
  exit 1
fi

if [[ -z "${TARGET_IMAGE}" ]]; then
  TARGET_IMAGE="ghcr.io/rubenbroere/meet-mesh"
fi

echo "[rollback] Rolling back MeetMesh to ${TARGET_IMAGE}:${TARGET_TAG}..."

DEPLOY_ARGS=(
  --dir "${DEPLOY_DIR}"
  --image "${TARGET_IMAGE}"
  --tag "${TARGET_TAG}"
)

if [[ "${SKIP_BACKUP}" == "true" ]]; then
  DEPLOY_ARGS+=(--skip-backup)
fi

"${SCRIPT_DIR}/deploy.sh" "${DEPLOY_ARGS[@]}"

if [[ -d "${DEPLOY_DIR}/backups" ]]; then
  echo ""
  echo "[rollback] Most recent PostgreSQL backups in ${DEPLOY_DIR}/backups:"
  find "${DEPLOY_DIR}/backups" -maxdepth 1 -type f -name '*.sql.gz' -printf '%T@ %p\n' \
    | sort -rn | head -n 5 | awk '{$1=""; sub(/^ /,""); print "  - " $0}'
fi
