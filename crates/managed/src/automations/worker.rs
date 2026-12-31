use super::*;

// Keep the original cadence and process only the newest missed slot.
async fn schedule(pool: &PgPool) -> Result<bool, ServiceError> {
    let result=sqlx::query("WITH due AS (
   SELECT id,next_run_at + make_interval(mins=>interval_minutes)*floor(extract(epoch FROM now()-next_run_at)/(60*interval_minutes))::float8 AS slot
   FROM metadata.automations WHERE enabled AND next_run_at<=now() ORDER BY next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
 ), advanced AS (
   UPDATE metadata.automations a SET next_run_at=due.slot+make_interval(mins=>a.interval_minutes)
   FROM due WHERE due.id=a.id RETURNING a.id,a.version,due.slot
 ) INSERT INTO metadata.automation_runs(automation_id,version,origin,scheduled_at)
   SELECT id,version,'interval',slot FROM advanced ON CONFLICT(automation_id,scheduled_at) DO NOTHING")
   .execute(pool).await?;
    Ok(result.rows_affected() > 0)
}
type Outcome = (&'static str, Option<&'static str>, Option<i64>);
async fn evaluate(
    tx: &mut Transaction<'_, Postgres>,
    row: &PgRow,
    socket: Option<&str>,
) -> Result<Outcome, ServiceError> {
    authority(tx, row).await?;
    let ws: Uuid = row.try_get("workspace_id")?;
    let id = TableId(row.try_get("table_id")?);
    sqlx::query("SELECT 1 FROM metadata.catalog_tables WHERE id=$1 AND workspace_id=$2 AND storage_kind='managed' FOR SHARE")
 .bind(id.0).bind(ws).fetch_optional(&mut **tx).await?.ok_or(ServiceError::InvalidInput)?;
    if let Some(path) = socket {
        return scripts::execute(tx, row, id, path).await;
    }
    let filters = conditions(row)?;
    let record: Option<Uuid> = row.try_get("record_id")?;
    if record.is_some() && filters.is_empty() {
        return Ok(("matched", None, Some(1)));
    }
    let table = catalog::calculation_table(tx, id).await?;
    let plan = compile(filters, &table)?;
    let name = physical(id);
    let n = if let Some(record) = record {
        let query = format!(
            "SELECT revision,coalesce(({}),false) FROM {name} WHERE $1::jsonb IS NOT NULL AND id=$2",
            plan.predicate
        );
        let found: Option<(i64, bool)> = sqlx::query_as(sqlx::AssertSqlSafe(query))
            .bind(&plan.params)
            .bind(record)
            .fetch_optional(&mut **tx)
            .await?;
        let Some((revision, matches)) = found else {
            return Ok(("skipped", Some("record_missing"), None));
        };
        if Some(revision) != row.try_get("record_revision")? {
            return Ok(("skipped", Some("revision_changed"), None));
        }
        i64::from(matches)
    } else {
        let query = format!(
            "SELECT count(*) FROM {name} WHERE $1::jsonb IS NOT NULL AND ({})",
            plan.predicate
        );
        sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(&plan.params)
            .fetch_one(&mut **tx)
            .await?
    };
    Ok(if n > 0 {
        ("matched", None, Some(n))
    } else {
        ("skipped", Some("no_match"), Some(0))
    })
}

// Hold the job lock through the read and the terminal update. Crashes roll
// back the claim, leaving a queued run that any worker can take.
pub async fn run_once(pool: &PgPool) -> Result<bool, ServiceError> {
    crate::publishing::expire_deliveries(pool).await?;
    sqlx::query(
        "DELETE FROM metadata.publish_previews WHERE created_at<=now()-interval '10 minutes'",
    )
    .execute(pool)
    .await?;
    process(pool, None).await
}
pub async fn run_script_once(pool: &PgPool, path: &str) -> Result<bool, ServiceError> {
    sqlx::query("DELETE FROM metadata.preparation_previews WHERE expires_at<=now()")
        .execute(pool)
        .await?;
    process(pool, Some(path)).await
}
async fn process(pool: &PgPool, socket: Option<&str>) -> Result<bool, ServiceError> {
    use sqlx::Acquire;
    let scheduled = socket.is_none() && schedule(pool).await?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL lock_timeout='2s'")
        .execute(&mut *tx)
        .await?;
    let Some(row)=sqlx::query("SELECT a.*,r.id run_id,r.origin,r.record_id,r.record_revision,r.version run_version FROM metadata.automation_runs r
    JOIN metadata.automations a ON a.id=r.automation_id WHERE r.state='queued' AND (a.script IS NOT NULL)=$1 ORDER BY r.created_at,r.id LIMIT 1 FOR SHARE OF a SKIP LOCKED FOR UPDATE OF r SKIP LOCKED")
    .bind(socket.is_some()).fetch_optional(&mut *tx).await? else{return Ok(scheduled)};
    let run: Uuid = row.try_get("run_id")?;
    let (state, reason, matches) = if !row.get::<bool, _>("enabled")
        || row.get::<i64, _>("version") != row.get::<i64, _>("run_version")
    {
        ("cancelled", Some("definition_changed"), None)
    } else {
        let mut work = tx.begin().await?;
        match evaluate(&mut work, &row, socket).await {
            Ok(result) if result.0 == "failed" => {
                work.rollback().await?;
                result
            }
            Err(ServiceError::Conflict) => {
                work.rollback().await?;
                ("failed", Some("revision_conflict"), None)
            }
            Err(ServiceError::InvalidInput) if socket.is_some() => {
                work.rollback().await?;
                ("failed", Some("invalid_patch"), None)
            }
            Ok(result) => {
                work.commit().await?;
                result
            }
            Err(ServiceError::Forbidden) => {
                work.rollback().await?;
                ("failed", Some("authorization_changed"), None)
            }
            Err(ServiceError::InvalidInput) => {
                work.rollback().await?;
                ("failed", Some("invalid_conditions"), None)
            }
            Err(_) => {
                work.rollback().await?;
                ("failed", Some("evaluation_failed"), None)
            }
        }
    };
    let dest = if state == "matched" {
        row.try_get::<Option<sqlx::types::Json<Webhook>>, _>("webhook")?
            .map(|w| w.0.destination)
    } else {
        None
    };
    sqlx::query("UPDATE metadata.automation_runs SET destination=$5, delivery=CASE WHEN $5::text IS NOT NULL THEN 'pending' END, due_at=CASE WHEN $5 IS NOT NULL THEN now() END, state=$2,reason=$3,matches=$4,finished_at=clock_timestamp() WHERE id=$1")
  .bind(run).bind(state).bind(reason).bind(matches).bind(dest).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(true)
}

pub(super) async fn authority(
    tx: &mut Transaction<'_, Postgres>,
    row: &PgRow,
) -> Result<(), ServiceError> {
    let ws: Uuid = row.try_get("workspace_id")?;
    let principal: Uuid = row.try_get("principal_id")?;
    let token: Option<Uuid> = row.try_get("credential_id")?;
    let owner=sqlx::query("SELECT 1 FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id
    WHERE m.workspace_id=$1 AND m.principal_id=$2 AND m.role='owner' AND NOT p.disabled AND ($3::uuid IS NOT NULL OR p.kind='human') FOR SHARE OF m,p")
    .bind(ws).bind(principal).bind(token).fetch_optional(&mut **tx).await?;
    if owner.is_none() {
        return Err(ServiceError::Forbidden);
    }
    if let Some(token) = token {
        sqlx::query("SELECT 1 FROM metadata.access_tokens WHERE id=$1 AND workspace_id=$2 AND principal_id=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp()
      AND session_seen IS NULL AND table_ids IS NULL AND schedule_table IS NULL AND scopes @> ARRAY['workspace_read','workspace_manage','table_read','table_write','table_schema']::text[] FOR SHARE")
      .bind(token).bind(ws).bind(principal).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Forbidden)?;
    }
    Ok(())
}
