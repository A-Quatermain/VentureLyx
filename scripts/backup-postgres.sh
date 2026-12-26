#!/usr/bin/env bash
# =============================================================================
# Venturelyx :: PostgreSQL backup (Part 2 of the 2026-12-22 ops brief)
#   ./scripts/backup-postgres.sh
#
# Writes an encrypted, verified custom-format dump to /opt/venturelyx/backups,
# syncs it to the "second location" (scripts/syncBackup.ts's own header has
# the story — this host has no second disk yet, so that's local MinIO for
# now), and prunes both to 7 daily / 4 weekly / 3 monthly.
#
# Cron:  15 3 * * *  /opt/venturelyx/scripts/backup-postgres.sh >> /var/log/vx-backup.log 2>&1
#
# Requires BACKUP_ENCRYPTION_KEY in infra/.env (openssl rand -hex 32) —
# added for this change; an existing deployment must set it before this
# script's next scheduled run, or that run fails loudly (reported to
# cron_health, same as any other failure here) rather than silently
# writing an unencrypted dump.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENVFILE="$ROOT/infra/.env"
BACKUP_DIR="/opt/venturelyx/backups"
CONTAINER="vx-postgres"
JOB_NAME="postgres_backup"

[ -f "$ENVFILE" ] || { echo "FATAL: $ENVFILE not found"; exit 1; }
set -a; . "$ENVFILE"; set +a
RETAIN_DAILY=7
RETAIN_WEEKLY_DAYS=35   # 7 daily + ~4 more weekly snapshots
RETAIN_MONTHLY_DAYS=100 # + ~3 more monthly snapshots beyond that

cron_health() {
  # success(1|0) detail error — same shape/columns as api/src/scripts/
  # checkDiskUsage.ts's recordCronHealth, just from bash: this is the
  # first bash script to report into cron_health directly (the app role
  # has default grants, no RLS, per 046_cron_health.sql's own header),
  # rather than only TS/Python ones.
  local success="$1" detail="$2" error="${3:-}"
  local success_sql="false"; [ "$success" = "1" ] && success_sql="true"
  # -i is required: without it docker exec never forwards the heredoc, psql
  # reads an empty script and exits 0, and the row is silently never written.
  docker exec -i -e PGPASSWORD="$APP_DB_PASSWORD" "$CONTAINER" psql -U "$APP_DB_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -q <<SQL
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
  # node dist/scripts/syncBackup.js, run in the grow-worker image — same
  # container/pattern api/src/scripts/checkDiskUsage.ts's own crontab
  # line already uses, so this needs no new image.
  # BACKUP_DIR is mounted at the same path inside the container because the
  # callers pass host paths, and it runs as the invoking user because the
  # image's own user can't read these 0600/0640 files.
  docker compose -f "$ROOT/infra/docker-compose.data.yml" -f "$ROOT/infra/docker-compose.workers.yml" \
    --env-file "$ENVFILE" run --rm -T --user "$(id -u):$(id -g)" \
    -v "$BACKUP_DIR:$BACKUP_DIR:ro" \
    grow-worker node dist/scripts/syncBackup.js "$@" </dev/null
}

fail() {
  echo "[$(date -u +%FT%TZ)] FATAL: $1"
  cron_health 0 "backup failed" "$1" || true
  exit 1
}

# Anything set -e would otherwise kill silently (pg_dump itself, sha256sum)
# must reach cron_health too, not just the failures handled explicitly.
trap 'fail "unexpected error on line $LINENO"' ERR

if [ -z "${BACKUP_ENCRYPTION_KEY:-}" ] || [ "$BACKUP_ENCRYPTION_KEY" = "GENERATE_ME" ]; then
  fail "BACKUP_ENCRYPTION_KEY is not set in infra/.env — generate one with: openssl rand -hex 32"
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
PLAIN="$BACKUP_DIR/venturelyx_${STAMP}.dump"
OUT="$PLAIN.enc"
NAME="$(basename "$PLAIN")"

echo "[$(date -u +%FT%TZ)] backup starting -> $(basename "$OUT")"

# Cron runs at 03:15, which collides with unattended-upgrades and Docker
# restarts. Wait for Postgres to accept connections rather than producing an
# empty dump that verification then throws away.
for i in $(seq 1 30); do
  if docker exec "$CONTAINER" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
    break
  fi
  [ "$i" = "1" ] && echo "[$(date -u +%FT%TZ)] waiting for postgres..."
  [ "$i" = "30" ] && fail "postgres not ready after 5 minutes"
  sleep 10
done

# -Fc = custom format: compressed, and pg_restore can do selective restores
# Dump and verify INSIDE the container via the /backups bind mount.
# Piping through /dev/stdin fails: pg_restore needs a seekable file for
# custom-format archives, and a pipe is not seekable.
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" "$CONTAINER" \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl \
  -f "/backups/$NAME"

if ! docker exec "$CONTAINER" pg_restore --list "/backups/$NAME" >/dev/null 2>&1; then
  docker exec "$CONTAINER" rm -f "/backups/$NAME"
  fail "dump failed verification (pg_restore --list)"
fi

# Encrypt at rest, then drop the plaintext — only the .enc file (and its
# sha256, computed on the ENCRYPTED bytes so integrity checks validate
# what's actually stored) ever lands outside the container or gets
# synced anywhere.
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -k "$BACKUP_ENCRYPTION_KEY" \
  -in "$PLAIN" -out "$OUT" 2>/dev/null \
  || { docker exec "$CONTAINER" rm -f "/backups/$NAME"; fail "encryption failed"; }
docker exec "$CONTAINER" rm -f "/backups/$NAME"
sha256sum "$OUT" > "$OUT.sha256"
# Cron runs this as root but the weekly restore test runs as the directory's
# owner, so that group needs read. The contents are encrypted either way.
chgrp --reference="$BACKUP_DIR" "$OUT" "$OUT.sha256"
chmod 640 "$OUT" "$OUT.sha256"

SIZE=$(du -h "$OUT" | cut -f1)
echo "[$(date -u +%FT%TZ)] ok — $SIZE, encrypted and verified"

# Sync to the second location — best-effort does NOT apply here: if this
# fails, the "second location" promise is broken for this backup and
# that needs to surface, not be swallowed.
if ! sync_backup upload "$OUT" "$(basename "$OUT")"; then
  fail "sync to second location failed for $(basename "$OUT")"
fi
sync_backup upload "$OUT.sha256" "$(basename "$OUT.sha256")" \
  || fail "sync of checksum file failed for $(basename "$OUT.sha256")"

# ---- retention: 7 daily / 4 weekly / 3 monthly, local and remote alike --
# Single pass, oldest-first: the oldest surviving backup of each ISO week
# (once it's aged out of the daily window) becomes that week's keeper,
# same idea for months past the weekly window. Re-evaluated fresh every
# night, so it converges to the right shape over time rather than needing
# to get it exactly right in one run.
now_epoch=$(date -u +%s)
declare -A seen_week=() seen_month=()
PRUNED_LOCAL=0
PRUNED_REMOTE=0

for f in $(ls -1 "$BACKUP_DIR"/venturelyx_*.dump.enc 2>/dev/null | sort); do
  base="$(basename "$f")"
  ts="${base#venturelyx_}"; ts="${ts%.dump.enc}"
  fdate="${ts%%T*}"
  file_epoch=$(date -u -d "$fdate" +%s 2>/dev/null) || continue
  age_days=$(( (now_epoch - file_epoch) / 86400 ))
  week_key=$(date -u -d "$fdate" +%G-%V)
  month_key=$(date -u -d "$fdate" +%Y-%m)

  # Age ranges are mutually exclusive on purpose: a file aged 21 days is
  # squarely in the weekly range and must be decided there (kept if it's
  # that week's first survivor, deleted otherwise) — it must never fall
  # through to the monthly check just because 21 <= RETAIN_MONTHLY_DAYS
  # is also true. A single flat elif chain combining age+dedup in one
  # condition got this wrong (confirmed with a 120-day synthetic backlog:
  # a non-first weekly file kept slipping through as "that month's
  # survivor" instead of being pruned) — nesting the dedup check inside
  # each age bracket is what makes the ranges actually exclusive.
  keep=0
  if [ "$age_days" -le "$RETAIN_DAILY" ]; then
    keep=1
  elif [ "$age_days" -le "$RETAIN_WEEKLY_DAYS" ]; then
    if [ -z "${seen_week[$week_key]:-}" ]; then keep=1; seen_week[$week_key]=1; fi
  elif [ "$age_days" -le "$RETAIN_MONTHLY_DAYS" ]; then
    if [ -z "${seen_month[$month_key]:-}" ]; then keep=1; seen_month[$month_key]=1; fi
  fi

  if [ "$keep" -eq 0 ]; then
    rm -f "$f" "$f.sha256"
    sync_backup delete "$base" || echo "[$(date -u +%FT%TZ)] WARNING: could not delete $base from second location"
    sync_backup delete "$base.sha256" || true
    PRUNED_LOCAL=$((PRUNED_LOCAL + 1))
  fi
done
[ "$PRUNED_LOCAL" -gt 0 ] && echo "[$(date -u +%FT%TZ)] pruned $PRUNED_LOCAL backup(s) (local + second location)"

# Catches drift the loop above can't: a key that exists on the second
# location but never locally (e.g. a prior run died after upload but
# before this host's own retention pass).
for remote_key in $(sync_backup list venturelyx_ 2>/dev/null | grep '\.dump\.enc$' || true); do
  [ -f "$BACKUP_DIR/$remote_key" ] && continue
  sync_backup delete "$remote_key" || true
  sync_backup delete "${remote_key}.sha256" || true
  PRUNED_REMOTE=$((PRUNED_REMOTE + 1))
done
[ "$PRUNED_REMOTE" -gt 0 ] && echo "[$(date -u +%FT%TZ)] pruned $PRUNED_REMOTE orphaned second-location backup(s)"

# disk guard — a full disk stops Postgres accepting writes
AVAIL=$(df --output=pcent /opt/venturelyx | tail -1 | tr -dc '0-9')
[ "$AVAIL" -gt 85 ] && echo "[$(date -u +%FT%TZ)] WARNING: disk ${AVAIL}% full"

cron_health 1 "$SIZE, encrypted, synced"
ls -1t "$BACKUP_DIR"/venturelyx_*.dump.enc 2>/dev/null | head -5 | sed 's/^/  /'
exit 0
