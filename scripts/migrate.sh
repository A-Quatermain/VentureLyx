#!/usr/bin/env bash
# =============================================================================
# Venturelyx :: migration runner
#
#   ./scripts/migrate.sh --target staging             apply all pending migrations
#   ./scripts/migrate.sh --target prod                 apply all pending migrations
#   ./scripts/migrate.sh --target staging --status     show what is applied / pending
#   ./scripts/migrate.sh --target prod --verify        run the tenant isolation assertions
#
# --target is required and has no default, on purpose: this used to read an
# overridable ENVFILE/CONTAINER pair from the environment, which meant a
# typo'd flag (e.g. --env staging, not a flag this script ever recognized)
# silently fell through to the production defaults instead of erroring —
# applying a migration to prod when staging was intended. Explicit
# --target staging|prod, with any unrecognized flag a hard error, closes
# that hole; there is no environment-variable escape hatch anymore.
#
# Migrations are applied in filename order, once, inside a transaction, and
# recorded with a checksum. A previously-applied file whose contents changed
# is skipped (never re-applied) with a loud warning, rather than either
# silently drifting or aborting the whole run — the drift is almost always
# in one old file (a comment fixed, whitespace reformatted) that has nothing
# to do with whatever new, unrelated migrations are actually pending; those
# must still go in. The run still exits non-zero (2) when a drift was found,
# so CI/automation notices even though the apply itself succeeded.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGDIR="$ROOT/db/migrations"

usage() {
  cat <<'USAGE'
Usage: ./scripts/migrate.sh --target <staging|prod> [--status|--verify]

  --target staging|prod   required, no default — which stack to run against
  --status                show applied / pending migrations, don't apply
  --verify                run the tenant isolation assertions, don't apply
  (no mode flag)           apply all pending migrations
USAGE
}

TARGET=""
MODE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      shift
      TARGET="${1:-}"
      [ -n "$TARGET" ] || { echo "FATAL: --target requires a value (staging or prod)."; usage; exit 1; }
      shift
      ;;
    --status|--verify)
      [ -z "$MODE" ] || { echo "FATAL: --status and --verify are mutually exclusive."; exit 1; }
      MODE="$1"
      shift
      ;;
    *)
      echo "FATAL: unknown flag '$1'."
      usage
      exit 1
      ;;
  esac
done

case "$TARGET" in
  staging)
    ENVFILE="$ROOT/infra/staging/.env"
    CONTAINER="vx-staging-postgres"
    ;;
  prod)
    ENVFILE="$ROOT/infra/.env"
    CONTAINER="vx-postgres"
    ;;
  "")
    echo "FATAL: --target is required (staging or prod). No default — this is deliberate."
    usage
    exit 1
    ;;
  *)
    echo "FATAL: unknown --target '$TARGET' (expected staging or prod)."
    exit 1
    ;;
esac

[ -f "$ENVFILE" ] || { echo "FATAL: $ENVFILE not found. Copy .env.example first."; exit 1; }
set -a; . "$ENVFILE"; set +a

if [ "$(hostname)" != "acxnet07" ]; then
  echo "FATAL: expected acxnet07, running on $(hostname). Aborting."
  exit 1
fi

docker inspect "$CONTAINER" >/dev/null 2>&1 || {
  echo "FATAL: $CONTAINER is not running. Start it with ./scripts/deploy.sh"; exit 1; }

echo "Target: $TARGET  (container=$CONTAINER, db=$POSTGRES_DB)"
echo

psql_run() {
  docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" "$CONTAINER" \
    psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"
}

# --- tracking table -----------------------------------------------------------
psql_run -q <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename    text PRIMARY KEY,
  checksum    text NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now(),
  duration_ms int
);
SQL

pending_migrations() {
  for f in "$MIGDIR"/*.sql; do
    b="$(basename "$f")"
    n=$(psql_run -tA -c "SELECT count(*) FROM schema_migrations WHERE filename='$b';")
    if [ "$n" = "0" ]; then echo "$b"; fi
  done
}

case "$MODE" in
  --status)
    echo "=== applied ==="
    psql_run -tA -c "SELECT filename||'  '||applied_at FROM schema_migrations ORDER BY filename;"
    echo "=== pending ==="
    pending_migrations
    exit 0
    ;;
  --verify)
    echo "=== structural checks ==="
    psql_run -c "
      SELECT c.relname AS unprotected_table
      FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='org_id'
      WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity;"
    psql_run -c "
      SELECT tablename, count(*) AS overlapping_policies
      FROM pg_policies WHERE schemaname='public'
      GROUP BY tablename HAVING count(*) > 1;"
    psql_run -tA -c "
      SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relkind='r')||' tables, '||
             (SELECT count(*) FROM pg_policies WHERE schemaname='public')||' policies';"
    echo "Both result sets above must be EMPTY."
    exit 0
    ;;
esac

# --- apply --------------------------------------------------------------------
echo "=== pending (about to apply) ==="
pending_list="$(pending_migrations)"
if [ -z "$pending_list" ]; then
  echo "(none)"
else
  echo "$pending_list"
fi
echo

applied=0
drifted=""
for f in "$MIGDIR"/*.sql; do
  b="$(basename "$f")"
  sum="$(sha256sum "$f" | cut -d' ' -f1)"
  prev="$(psql_run -tA -c "SELECT checksum FROM schema_migrations WHERE filename='$b';")"

  if [ -n "$prev" ]; then
    if [ "$prev" != "$sum" ]; then
      echo "  WARN   $b was already applied but its contents changed since — skipping it (NOT re-applied)."
      echo "         Applied migrations are immutable; write a new migration instead of editing an old one."
      drifted="$drifted $b"
    else
      echo "  skip   $b"
    fi
    continue
  fi

  echo "  apply  $b"
  # %s%3N (seconds + millis truncated from nanoseconds) assumes GNU date's
  # truncation behavior for the digit-count prefix; this box's `date` is
  # uutils coreutils, which doesn't truncate it and returns the full
  # nanosecond value instead — silently inflating duration_ms past
  # Postgres's int4 range on any migration slow enough to notice. Using
  # %s%N (always full nanoseconds, portable) and dividing down avoids
  # depending on that truncation behavior at all.
  start=$(date +%s%N)
  if ! docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" "$CONTAINER" \
        psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$f"; then
    echo "FATAL: $b failed. Nothing recorded; fix and re-run."
    exit 1
  fi
  dur=$(( ($(date +%s%N) - start) / 1000000 ))
  psql_run -q -c "INSERT INTO schema_migrations (filename,checksum,duration_ms)
                  VALUES ('$b','$sum',$dur);"
  echo "         ok (${dur}ms)"
  applied=$((applied+1))
done

# --- sync the app role password from .env (safe to repeat) --------------------
if [ -n "${APP_DB_PASSWORD:-}" ] && [ "$APP_DB_PASSWORD" != "GENERATE_ME" ]; then
  psql_run -q -c "ALTER ROLE ${APP_DB_USER} PASSWORD '${APP_DB_PASSWORD}';"
  echo "  app role password synced from .env"
fi
# LeadSource ingest's own restricted role (040_leadsource.sql) — same
# CHANGE_ME_AT_DEPLOY-then-sync pattern as the app role above.
if [ -n "${LEADSOURCE_WORKER_DB_PASSWORD:-}" ]; then
  psql_run -q -c "ALTER ROLE venturelyx_leadsource_worker PASSWORD '${LEADSOURCE_WORKER_DB_PASSWORD}';" 2>/dev/null \
    && echo "  leadsource worker role password synced from .env"
fi

echo
if [ -n "$drifted" ]; then
  n_drifted=$(wc -w <<<"$drifted")
  echo "⚠ $n_drifted already-applied migration(s) have drifted from what's recorded:$drifted"
  echo "  Skipped, not re-applied — investigate before trusting this environment's migration history."
fi
echo "$applied migration(s) applied. Run './scripts/migrate.sh --target $TARGET --verify' next."
[ -z "$drifted" ] || exit 2
