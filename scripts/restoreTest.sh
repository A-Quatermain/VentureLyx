#!/usr/bin/env bash
# =============================================================================
# Venturelyx :: weekly restore test (Part 2 of the 2026-12-22 ops brief)
#   ./scripts/restoreTest.sh
#
# Restores the latest nightly backup into a throwaway, network-isolated
# container (never the real postgres container, never reachable from the
# rest of the stack), runs row-count sanity checks against it, and
# reports to cron_health — same table/convention the admin Cron health
# card already reads (routes/admin.ts's GET /admin/cron-health), job_name
# 'backup_restore_test'.
#
# A backup that restores clean is the only kind of "verified" that
# matters — scripts/backup-postgres.sh's own pg_restore --list check only
# proves the archive is well-formed, not that every table in it actually
# comes back.
#
# Cron:  30 5 * * 0  /opt/venturelyx/scripts/restoreTest.sh >> /var/log/vx-restore-test.log 2>&1
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENVFILE="$ROOT/infra/.env"
BACKUP_DIR="/opt/venturelyx/backups"
TMP_DIR="$BACKUP_DIR/restore-test-tmp"
MAIN_CONTAINER="vx-postgres"
JOB_NAME="backup_restore_test"
THROWAWAY="vx-restore-test"
# Must match infra/docker-compose.data.yml's postgres image — a restore
# test against a different major version proves nothing about whether
# the real thing would work.
PG_IMAGE="postgres:17-bookworm"
# Tables that are never legitimately empty in a working deployment —
# simpler and more robust than diffing restored vs. live counts (which
# would need to tolerate a day's worth of real activity), while still
# catching the failure mode that matters: an empty or truncated restore.
SANITY_TABLES=(organizations users memberships audit_log)

[ -f "$ENVFILE" ] || { echo "FATAL: $ENVFILE not found"; exit 1; }
set -a; . "$ENVFILE"; set +a

cron_health() {
  local success="$1" detail="$2" error="${3:-}"
  local success_sql="false"; [ "$success" = "1" ] && success_sql="true"
  # -i: see backup-postgres.sh — without it this row is silently never written.
  docker exec -i -e PGPASSWORD="$APP_DB_PASSWORD" "$MAIN_CONTAINER" psql -U "$APP_DB_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO cron_health (job_name, last_attempt_at, last_success_at, last_error, last_detail, updated_at)
VALUES ('$JOB_NAME', now(), CASE WHEN $success_sql THEN now() ELSE NULL END, $([ -z "$error" ] && echo "NULL" || echo "'$(echo "$error" | sed "s/'/''/g" | head -c 4000)'"), '$(echo "$detail" | sed "s/'/''/g")', now())
ON CONFLICT (job_name) DO UPDATE SET
  last_attempt_at = now(),
  last_success_at = CASE WHEN $success_sql THEN now() ELSE cron_health.last_success_at END,
  last_error = $([ -z "$error" ] && echo "NULL" || echo "'$(echo "$error" | sed "s/'/''/g" | head -c 4000)'"),
  last_detail = '$(echo "$detail" | sed "s/'/''/g")', updated_at = now();
SQL
}

sync_backup() {
  # Same path inside and out, as the invoking user — see backup-postgres.sh.
  # TMP_DIR is the only place a download is ever written.
  docker compose -f "$ROOT/infra/docker-compose.data.yml" -f "$ROOT/infra/docker-compose.workers.yml" \
    --env-file "$ENVFILE" run --rm -T --user "$(id -u):$(id -g)" \
    -v "$TMP_DIR:$TMP_DIR" \
    grow-worker node dist/scripts/syncBackup.js "$@" </dev/null
}

fail() {
  echo "[$(date -u +%FT%TZ)] FATAL: $1"
  cron_health 0 "restore test failed" "$1" || true
  exit 1
}

cleanup() {
  docker rm -f "$THROWAWAY" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT
trap 'fail "unexpected error on line $LINENO"' ERR

mkdir -p "$TMP_DIR"
chmod 700 "$TMP_DIR"

LATEST="$(ls -1t "$BACKUP_DIR"/venturelyx_*.dump.enc 2>/dev/null | head -1 || true)"
if [ -z "$LATEST" ]; then
  echo "[$(date -u +%FT%TZ)] no local backup — pulling latest from the second location"
  LATEST_KEY="$(sync_backup list venturelyx_ 2>/dev/null | grep '\.dump\.enc$' | sort | tail -1 || true)"
  [ -n "$LATEST_KEY" ] || fail "no backup found locally or at the second location"
  LATEST="$TMP_DIR/$LATEST_KEY"
  sync_backup download "$LATEST_KEY" "$LATEST" || fail "could not download $LATEST_KEY from the second location"
fi
[ -r "$LATEST" ] || fail "$(basename "$LATEST") is not readable by $(id -un)"
echo "[$(date -u +%FT%TZ)] testing restore of $(basename "$LATEST")"

DECRYPTED="$TMP_DIR/restore.dump"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -k "$BACKUP_ENCRYPTION_KEY" \
  -in "$LATEST" -out "$DECRYPTED" 2>/dev/null \
  || fail "decryption failed for $(basename "$LATEST") — wrong BACKUP_ENCRYPTION_KEY, or the file is corrupt"

docker rm -f "$THROWAWAY" >/dev/null 2>&1 || true
docker run -d --name "$THROWAWAY" --network none \
  -e POSTGRES_PASSWORD=restoretest -e POSTGRES_DB=restoretest \
  "$PG_IMAGE" >/dev/null \
  || fail "could not start throwaway postgres container"

for i in $(seq 1 30); do
  docker exec "$THROWAWAY" pg_isready -U postgres -d restoretest >/dev/null 2>&1 && break
  [ "$i" = "30" ] && fail "throwaway postgres never became ready"
  sleep 2
done

docker cp "$DECRYPTED" "$THROWAWAY:/tmp/restore.dump" || fail "docker cp into throwaway container failed"
# pg_restore commonly exits nonzero on non-fatal warnings alone (missing
# extensions/roles that don't matter for a read-only sanity check) — the
# row-count checks below are the real pass/fail signal, not this exit code.
docker exec "$THROWAWAY" pg_restore -U postgres -d restoretest --no-owner --no-acl /tmp/restore.dump || true

FAILED_TABLES=()
for t in "${SANITY_TABLES[@]}"; do
  n=$(docker exec "$THROWAWAY" psql -U postgres -d restoretest -t -A -c "SELECT count(*) FROM \"$t\";" 2>/dev/null || echo "ERR")
  if [ "$n" = "ERR" ] || [ "${n:-0}" -le 0 ] 2>/dev/null; then
    FAILED_TABLES+=("$t=${n:-0}")
  fi
done

if [ "${#FAILED_TABLES[@]}" -gt 0 ]; then
  fail "sanity check failed — empty or unreadable after restore: ${FAILED_TABLES[*]}"
fi

echo "[$(date -u +%FT%TZ)] restore test passed — ${SANITY_TABLES[*]} all non-empty"
cron_health 1 "restored $(basename "$LATEST"), sanity-checked: ${SANITY_TABLES[*]}"
exit 0
