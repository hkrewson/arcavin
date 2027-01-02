#!/usr/bin/env bash
# Server rollback on isolated copies of an encrypted pre-upgrade archive.
set -euo pipefail
umask 077
archive=${1:?Supply an encrypted pre-upgrade archive}
candidate=${2:?Supply the candidate server image}
previous=${3:?Supply the previous server image}
mode=${4:-phase-four}
[[ $mode == phase-four || $mode == phase-five || $mode == phase-eight || $mode == phase-nine || $mode == phase-ten ]]
lab=ops/homelab/lab.sh
[[ -x $lab && -f $archive && $candidate != "$previous" ]]
for image in "$candidate" "$previous"; do docker image inspect "$image" >/dev/null; done
reports=$(mktemp -d)
trap 'rm -rf -- "$reports"' EXIT
sql() {
  "$lab" compose exec -T database psql -XqAt -v ON_ERROR_STOP=1 -U arcavin_bootstrap -d arcavin -c "$1" </dev/null
}
verify_restore() {
  [[ $(sql "SELECT max(version) FROM metadata._sqlx_migrations WHERE success") == "$1" ]]
  if [[ $mode == phase-four ]]; then
    # An older agent cannot safely interpret expanded destination offers.
    [[ $(sql "SELECT NOT EXISTS (SELECT FROM metadata.destinations
      WHERE offer ? 'connector' OR offer ? 'schema_digest')") == t ]]
  fi
  [[ $(sql "SELECT NOT EXISTS (SELECT FROM metadata.destinations WHERE advertised OR allow_insert OR allow_update)
    AND NOT EXISTS (SELECT FROM metadata.publish_controls WHERE NOT paused)
    AND NOT EXISTS (SELECT FROM metadata.publish_deliveries WHERE state IN ('issued','queued','unknown','unverified'))
    AND NOT EXISTS (SELECT FROM metadata.agents WHERE enrolled_at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM metadata.automations WHERE enabled)
    AND NOT EXISTS (SELECT FROM metadata.mirrors WHERE enabled OR next_run_at IS NOT NULL)") == t ]]
}
api() {
  { printf 'Authorization: Bearer '; cat "$site/access/owner.token"; echo; } |
    bash ops/homelab/rehearsal-curl.sh -fsS -H @- "http://127.0.0.1:8080/api/v1/$1" "${@:2}"
}
check_layout() {
  local row ws table field url request
  row=$(sql "SELECT t.workspace_id||'/'||t.id||'/'||f.id
    FROM metadata.catalog_tables t JOIN metadata.catalog_fields f ON f.table_id=t.id
    WHERE t.storage_kind='managed' ORDER BY t.id,f.id LIMIT 1")
  [[ -n $row ]] || return 0
  IFS=/ read -r ws table field <<< "$row"
  url="workspaces/$ws/grid-layouts/table/$table"
  request=$(node -e 'console.log(JSON.stringify({request_id:require("node:crypto").randomUUID(),
    expected_version:0,columns:[{field_id:process.argv[1],width:212,pinned:true}]}))' "$field")
  [[ $(api "$url" -X PUT -H 'Content-Type: application/json' --data "$request") == 1 ]]
  api "$url" | node -e 'const actual=JSON.parse(require("node:fs").readFileSync(0));
    require("node:assert/strict").deepEqual(actual,{version:1,columns:JSON.parse(process.argv[1]).columns})' "$request"
  echo 'Verified private layout round trip on the isolated candidate.'
}
check_release() {
  export ARCAVIN_IMAGE="$1"
  "$lab" compose up --wait -d api
  local cid
  cid=$("$lab" compose ps -q api)
  [[ $(docker inspect -f '{{.Image}}' "$cid") == "$(docker image inspect -f '{{.Id}}' "$1")" ]]
  # Use the isolated recovery credential over container loopback only.
  api me >/dev/null
  local pair
  for pair in $(sql "SELECT workspace_id||'/'||table_id FROM metadata.mirrors WHERE published_run_id IS NOT NULL ORDER BY table_id"); do
    api "workspaces/${pair%/*}/tables/${pair#*/}/sync/quality" |
      node -e 'const q=JSON.parse(require("fs").readFileSync(0)); console.log(JSON.stringify([q.present,q.retained,q.missing_keys,q.duplicate_keys,q.links]))'
  done
}
# Each run uses a new database. Never start the previous server on a newer schema.
exercise() (
  export ARCAVIN_SITE="rollback-$(openssl rand -hex 10)"
  export ARCAVIN_IMAGE="$1"
  site=".local/lab-$ARCAVIN_SITE"
  [[ ! -e $site ]]
  "$lab" prepare
  cleanup() {
    [[ $ARCAVIN_SITE =~ ^rollback-[a-f0-9]{20}$ ]] || exit 1
    "$lab" compose down -v && rm -rf -- "$site" || exit 1
  }
  trap cleanup EXIT
  "$lab" restore "$archive"
  verify_restore "$2"
  check_release "$1" >"$reports/$3"
  if [[ $mode == phase-four ]]; then
    check_release "$previous" >"$reports/previous"
  else
    if [[ $mode == phase-eight || $mode == phase-nine || $mode == phase-ten ]]; then
      node -e 'const lines = require("fs").readFileSync(0, "utf8").trim().split("\n").filter(Boolean);
        for (const line of lines) {
          const [, , missing, duplicates, links] = JSON.parse(line);
          if (missing !== 0 || duplicates !== 0 || links.some(link => link.unmatched !== 0))
            throw Error("Unexpected key or link quality on restored mirror");
        }
        console.log(lines.length, "published mirrors passed quality checks")' <"$reports/$3"
    fi
    # Compare row content and undo history without writing either to a report.
    local queries
    queries=$(sql "SELECT format('SELECT row_to_json(r) FROM workspace.%I r ORDER BY row_to_json(r)::text;',tablename)
      FROM pg_tables WHERE schemaname='workspace' ORDER BY tablename")
    sql "SELECT row_to_json(r) FROM metadata.record_history r ORDER BY id; $queries" |
      openssl dgst -sha256 >>"$reports/$3"
    if [[ $mode == phase-eight || $mode == phase-nine || $mode == phase-ten ]]; then
      [[ $(sql "SELECT count(*) FROM metadata.sync_runs WHERE state IN ('queued','extracting','staged')") == 0 ]]
      [[ $(sql "SELECT count(*) FROM metadata.sync_staging") == 0 ]]
      if [[ $3 == candidate || $mode == phase-nine || $mode == phase-ten ]]; then
        [[ $(sql "SELECT (SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)") == 0 ]]
      fi
      if [[ $mode == phase-nine || $mode == phase-ten ]]; then
        if [[ $mode == phase-ten ]]; then
          if [[ $3 == candidate ]]; then
            [[ $(sql "SELECT (SELECT count(*) FROM metadata.mirror_pairs)+(SELECT count(*) FROM metadata.pair_runs)+(SELECT count(*) FROM metadata.mirrors WHERE pair_id IS NOT NULL)") == 0 ]]
          else
            [[ $(sql "SELECT to_regclass('metadata.mirror_pairs') IS NULL") == t ]]
          fi
          sql "SELECT table_id,schedule_transfer,schedule_due_at,missed_intervals,schedule_blocked_reason FROM metadata.mirrors ORDER BY table_id" |
            openssl dgst -sha256 >>"$reports/$3"
        elif [[ $3 == candidate ]]; then
          [[ $(sql "SELECT count(*) FROM metadata.mirrors WHERE schedule_transfer<>'standard' OR schedule_due_at IS NOT NULL OR missed_intervals<>0 OR schedule_blocked_reason IS NOT NULL") == 0 ]]
        fi
        sql "SELECT table_id,interval_minutes,incremental,published_run_id,published_at,captured_at FROM metadata.mirrors ORDER BY table_id" |
          openssl dgst -sha256 >>"$reports/$3"
        echo "Verified schema $2 with paused schedules and no pending sync work."
      fi
      if [[ -n ${EXPECTED_DIGEST:-} ]]; then
        node ops/homelab/check-catalog.mjs
      fi
    elif [[ $3 == candidate ]]; then
      [[ $(sql 'SELECT count(*) FROM metadata.grid_layouts') == 0 ]]
      check_layout
    else
      [[ $(sql "SELECT to_regclass('metadata.grid_layouts') IS NULL") == t ]]
    fi
  fi
)
if [[ $mode == phase-ten ]]; then
  exercise "$candidate" 53 candidate
  exercise "$previous" 50 previous
elif [[ $mode == phase-nine ]]; then
  exercise "$candidate" 50 candidate
  exercise "$previous" 48 previous
elif [[ $mode == phase-eight ]]; then
  exercise "$candidate" 48 candidate
  exercise "$previous" 41 previous
elif [[ $mode == phase-five ]]; then
  exercise "$candidate" 39 candidate
  exercise "$previous" 38 previous
else
  exercise "$candidate" 35 candidate
fi
cmp "$reports/candidate" "$reports/previous"
echo 'Isolated API rollback passed with matching recovery reports.'
