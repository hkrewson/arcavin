//! A pair refresh owns both run slots until the pair reaches a terminal state.
use super::*;
use sha2::{Digest, Sha256};
use sqlx::Acquire;

#[path = "pair_cancel.rs"]
mod cancel;
pub use cancel::{CancelPairRefresh, cancel_pair_refresh};

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct StartPairRefresh {
    pub request_id: Uuid,
    pub id: Uuid,
    pub expected_version: i64,
    /// Use each mirror's saved method. Omit for two full snapshots.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub use_saved_methods: bool,
    /// Retry only while this remains the latest failed or cancelled run on both members.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_pair_run_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct PairRefresh {
    pub pair_run_id: Uuid,
    pub members: Vec<SyncRun>,
}

impl PairAuthorization {
    // Persist an equality check without copying source definitions into run history.
    fn fingerprint(&self, incremental: [bool; 2]) -> Result<Vec<u8>, ServiceError> {
        // Retain the original binding for queued full refreshes.
        let bytes = if incremental == [false; 2] {
            serde_json::to_vec(self)
        } else {
            serde_json::to_vec(&(self, incremental))
        }
        .map_err(|_| ServiceError::Unavailable)?;
        Ok(Sha256::digest(bytes).to_vec())
    }
}

pub async fn start_pair_refresh(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: StartPairRefresh,
) -> Result<PairRefresh, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.pair_refresh",
        &(ws, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    let guard =
        PairAuthorization::dispatch(&mut cmd.tx, &cmd.actor, input.id, input.expected_version)
            .await?;
    // Authorization holds both mirror locks. A successful refresh in another
    // session can supersede a retry without changing the pair version.
    if let Some(previous) = input.retry_pair_run_id {
        let current = sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM metadata.mirrors m JOIN LATERAL
             (SELECT pair_run_id,state FROM metadata.sync_runs WHERE table_id=m.table_id
              ORDER BY created_at DESC,id DESC LIMIT 1) r ON true
             JOIN metadata.pair_runs b ON b.id=r.pair_run_id AND b.pair_id=m.pair_id
             WHERE m.pair_id=$1 AND b.id=$2 AND r.state IN ('failed','cancelled')",
        )
        .bind(input.id)
        .bind(previous)
        .fetch_one(&mut *cmd.tx)
        .await?;
        if current != 2 {
            return Err(ServiceError::Conflict);
        }
    }
    let receipt = queue_pair(&mut cmd.tx, &guard, input.use_saved_methods, None).await?;
    let pair_run_id = receipt.pair_run_id;
    cmd.finish(
        receipt,
        "mirror.pair_refresh_requested",
        input.id,
        serde_json::json!({"pair_run_id":pair_run_id}),
    )
    .await
}

async fn queue_pair(
    tx: &mut Transaction<'_, Postgres>,
    guard: &PairAuthorization,
    use_saved_methods: bool,
    due: Option<DateTime<Utc>>,
) -> Result<PairRefresh, ServiceError> {
    let tables = guard.members.each_ref().map(|member| member.table.0);
    pairs::idle(tx, &tables).await?;
    let methods = guard
        .members
        .each_ref()
        .map(|m| use_saved_methods && m.incremental);
    let pair_run_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO metadata.pair_runs(id,pair_id,pair_version,binding,due_at) VALUES($1,$2,$3,$4,$5)",
    )
    .bind(pair_run_id)
    .bind(guard.pair)
    .bind(guard.version)
    .bind(guard.fingerprint(methods)?).bind(due)
    .execute(&mut **tx)
    .await?;
    let mut members = Vec::with_capacity(2);
    for (member, incremental) in guard.members.iter().zip(methods) {
        let (principal, token) = guard.identity(member);
        let row=sqlx::query(
            "INSERT INTO metadata.sync_runs(id,table_id,definition_version,source_version,agent_version,
             principal_id,token_id,state,incremental,scheduled,pair_run_id,created_at,checked_at,expires_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,'queued',$9,$10,$8,statement_timestamp(),statement_timestamp(),
             statement_timestamp()+interval '5 minutes')
             RETURNING *,false AS large_transfer,incremental AS run_incremental,scheduled AS run_scheduled,
             0 AS rows_received,NULL::integer AS attempt,0::bigint AS elapsed_seconds",
        ).bind(Uuid::new_v4()).bind(member.table.0).bind(member.definition).bind(guard.source_version)
        .bind(guard.agent_version).bind(principal.0).bind(token.0).bind(pair_run_id).bind(incremental).bind(guard.scheduled)
        .fetch_one(&mut **tx).await?;
        members.push(run_view(&row)?);
    }
    Ok(PairRefresh {
        pair_run_id,
        members,
    })
}

enum Step {
    Waiting,
    Advanced,
    Reject(&'static str, Option<(TableId, Uuid)>),
}

impl Step {
    fn reject(reason: &'static str) -> Self {
        Self::Reject(reason, None)
    }
}

pub(in crate::sync) async fn advance_pair(
    pool: &PgPool,
    actor: &Actor,
    id: Uuid,
) -> Result<bool, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL lock_timeout='2s'")
        .execute(&mut *tx)
        .await?;
    let claimed = sqlx::query_scalar::<_, bool>(
        "SELECT pg_try_advisory_xact_lock(hashtextextended('pair-run:' || $1::uuid::text,0))",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if !claimed {
        return Ok(false);
    }
    let rows = sqlx::query(
        "SELECT *,expires_at<=clock_timestamp() AS expired FROM metadata.sync_runs
         WHERE pair_run_id=$1 AND state IN ('queued','extracting','staged') ORDER BY table_id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    if rows.is_empty() {
        return Ok(false);
    }
    // Keep the claim across rollback. A rejected second write must undo the
    // first write and its history before recording failure on both runs.
    let mut attempt = tx.begin().await?;
    let outcome = match step(&mut attempt, actor, id, &rows).await {
        Ok(result) => result,
        Err(ServiceError::Unavailable) => return Err(ServiceError::Unavailable),
        Err(ServiceError::Unauthenticated | ServiceError::Forbidden) => {
            Step::reject("authorization_changed")
        }
        Err(ServiceError::NotFound) => Step::reject("source_unavailable"),
        Err(ServiceError::Conflict) => Step::reject("definition_or_schema_changed"),
        Err(_) => Step::reject("snapshot_rejected"),
    };
    let work = match outcome {
        Step::Reject(reason, conflict) => {
            attempt.rollback().await?;
            finish_clock(&mut tx, id).await?;
            cancel::discard_jobs(&mut tx, id).await?;
            for row in rows {
                let table = TableId(row.try_get("table_id")?);
                let run: Uuid = row.try_get("id")?;
                sqlx::query("SELECT table_id FROM metadata.mirrors WHERE table_id=$1 FOR UPDATE")
                    .bind(table.0)
                    .execute(&mut *tx)
                    .await?;
                let changed = sqlx::query(
                    "UPDATE metadata.sync_runs SET state='failed',unchanged_ids='{}',error=$2,conflict_record_id=$3,finished_at=now()
                    WHERE id=$1 AND state IN ('queued','extracting','staged')",
                )
                .bind(run)
                .bind(reason)
                .bind(conflict.filter(|(id, _)| *id == table).map(|(_, key)| key))
                .execute(&mut *tx)
                .await?
                .rows_affected();
                if changed == 1 {
                    let original = Actor {
                        principal_id: PrincipalId(row.try_get("principal_id")?),
                        token_id: TokenId(row.try_get("token_id")?),
                        ..actor.clone()
                    };
                    worker::failed(&mut tx, &original, table, run, reason).await?;
                }
            }
            true
        }
        Step::Waiting | Step::Advanced => {
            attempt.commit().await?;
            matches!(outcome, Step::Advanced)
        }
    };
    tx.commit().await?;
    Ok(work)
}

async fn step(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    id: Uuid,
    rows: &[sqlx::postgres::PgRow],
) -> Result<Step, ServiceError> {
    let [first, second] = rows else {
        return Err(ServiceError::Conflict);
    };
    let (pair, version, binding,scheduled) = sqlx::query_as::<_, (Uuid, i64, Vec<u8>,bool)>(
        "SELECT pair_id,pair_version,binding,due_at IS NOT NULL FROM metadata.pair_runs WHERE id=$1",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let guard = PairAuthorization::authorize(
        tx,
        actor.workspace_id,
        (!scheduled).then_some(actor),
        pair,
        version,
    )
    .await?;
    let methods = [
        first.try_get("incremental")?,
        second.try_get("incremental")?,
    ];
    let use_saved_methods = scheduled || methods.contains(&true);
    if guard.fingerprint(methods)? != binding
        || (use_saved_methods && methods != guard.members.each_ref().map(|m| m.incremental))
    {
        return Err(ServiceError::Conflict);
    }
    let state = first.try_get::<&str, _>("state")?;
    let runs = [first.try_get::<Uuid, _>("id")?, second.try_get("id")?];
    for (member, row) in guard.members.iter().zip(rows) {
        let (principal, token) = guard.identity(member);
        if row.try_get::<bool, _>("expired")? {
            return Ok(Step::reject("run_expired"));
        }
        if row.try_get::<&str, _>("state")? != state
            || row.try_get::<Uuid, _>("table_id")? != member.table.0
            || row.try_get::<i64, _>("definition_version")? != member.definition
            || row.try_get::<i64, _>("source_version")? != guard.source_version
            || row.try_get::<i64, _>("agent_version")? != guard.agent_version
            || row.try_get::<Uuid, _>("token_id")? != token.0
            || row.try_get::<Uuid, _>("principal_id")? != principal.0
            || row.try_get::<bool, _>("scheduled")? != scheduled
        {
            return Err(ServiceError::Conflict);
        }
    }
    sqlx::query("UPDATE metadata.sync_runs SET checked_at=clock_timestamp() WHERE pair_run_id=$1")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    match state {
        "queued" => {
            let jobs = guard.enqueue_snapshots(tx, runs, use_saved_methods).await?;
            for (run, job) in runs.into_iter().zip(jobs) {
                sqlx::query(
                    "UPDATE metadata.sync_runs SET state='extracting',agent_job_id=$2 WHERE id=$1",
                )
                .bind(run)
                .bind(job)
                .execute(&mut **tx)
                .await?;
            }
        }
        "extracting" => {
            let mut outputs = Vec::with_capacity(2);
            for (row, run) in rows.iter().zip(runs) {
                let job=sqlx::query("SELECT status,result,expires_at<=clock_timestamp() AS expired FROM metadata.agent_jobs
                    WHERE id=$1 AND request_id=$2 AND source_id=$3 AND actor_id=$4 AND token_id=$5")
                    .bind(row.try_get::<Uuid,_>("agent_job_id")?).bind(run).bind(guard.source)
                    .bind(row.try_get::<Uuid,_>("principal_id")?).bind(row.try_get::<Uuid,_>("token_id")?).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?;
                if job.try_get::<bool, _>("expired")? {
                    return Ok(Step::reject("agent_timeout"));
                }
                match job.try_get::<&str, _>("status")? {
                    "pending" | "running" => continue,
                    "complete" => {}
                    _ => return Err(ServiceError::InvalidInput),
                }
                let output = serde_json::from_value(job.try_get("result")?)
                    .map_err(|_| ServiceError::InvalidInput)?;
                if let Output::Error { code } = output {
                    return Ok(Step::reject(worker::connector_error(code)));
                }
                outputs.push(output);
            }
            if outputs.len() != 2 {
                return Ok(Step::Waiting);
            }
            for (((member, run), output), incremental) in
                guard.members.iter().zip(runs).zip(outputs).zip(methods)
            {
                storage::stage(tx, run, member.table, output, incremental).await?;
            }
        }
        "staged" => {
            for (member, run) in guard.members.iter().zip(runs) {
                let intact=sqlx::query_scalar::<_,bool>("SELECT record_count=cardinality(unchanged_ids)+(SELECT count(*) FROM metadata.sync_staging WHERE run_id=$1)
                    FROM metadata.sync_runs WHERE id=$1").bind(run).fetch_one(&mut **tx).await?;
                if !intact {
                    return Err(ServiceError::Conflict);
                }
                if let Some(key) = storage::diverged(tx, member.table).await? {
                    return Ok(Step::Reject(
                        "warehouse_conflict",
                        Some((member.table, key)),
                    ));
                }
            }
            for (member, run) in guard.members.iter().zip(runs) {
                let owner = guard.member_actor(tx, member).await?;
                storage::publish(tx, &owner, run, member.table).await?;
            }
            finish_clock(tx, id).await?;
        }
        _ => return Err(ServiceError::Conflict),
    }
    guard.recheck(tx).await?;
    // A lock wait or either provisional write can cross the run deadline.
    // Reject inside the savepoint so neither publication survives.
    if state == "staged" && sqlx::query_scalar::<_,bool>(
        "SELECT EXISTS(SELECT FROM metadata.sync_runs WHERE pair_run_id=$1 AND expires_at<=clock_timestamp())"
    ).bind(id).fetch_one(&mut **tx).await? {
        return Ok(Step::reject("run_expired"));
    }
    Ok(Step::Advanced)
}

// The pair row serializes admission with manual requests and cadence edits.
// A second statement after taking the lock sees any just-committed reservation.
pub(in crate::sync) async fn schedule_pair(pool: &PgPool) -> Result<bool, ServiceError> {
    if !pairs::enabled() {
        return Ok(false);
    }
    let mut tx = pool.begin().await?;
    let candidate = sqlx::query_as::<_, (Uuid, i64, Uuid, DateTime<Utc>)>(
        "SELECT p.id,p.version,r.workspace_id,p.next_run_at FROM metadata.mirror_pairs p
         JOIN metadata.relationships r ON r.id=p.relationship_id
         WHERE p.next_run_at<=statement_timestamp() AND NOT EXISTS (
           SELECT FROM metadata.mirrors m JOIN metadata.sync_runs s USING(table_id)
           WHERE m.pair_id=p.id AND s.state IN ('queued','extracting','staged'))
         ORDER BY p.next_run_at,p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some((pair, version, workspace, due)) = candidate else {
        return Ok(false);
    };
    if sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT FROM metadata.mirrors m JOIN metadata.sync_runs s USING(table_id)
       WHERE m.pair_id=$1 AND s.state IN ('queued','extracting','staged'))",
    )
    .bind(pair)
    .fetch_one(&mut *tx)
    .await?
    {
        return Ok(false);
    }
    let guard =
        match PairAuthorization::authorize(&mut tx, WorkspaceId(workspace), None, pair, version)
            .await
        {
            Ok(guard) => guard,
            Err(ServiceError::Unavailable) => return Err(ServiceError::Unavailable),
            Err(_) => {
                advance_clock(&mut tx, pair, version, true, true).await?;
                tx.commit().await?;
                return Ok(false);
            }
        };
    let receipt = queue_pair(&mut tx, &guard, true, Some(due)).await?;
    advance_clock(&mut tx, pair, version, true, false).await?;
    for (member, run) in guard.members.iter().zip(receipt.members) {
        let actor = guard.member_actor(&mut tx, member).await?;
        arcavin_metadata::event(
            &mut tx,
            &actor,
            "table.sync_requested",
            member.table.0,
            serde_json::json!({"run_id":run.id,"pair_run_id":receipt.pair_run_id,"scheduled":true,
              "large_transfer":false,"incremental":run.incremental,"due_at":due,
              "queue_delay_ms":(run.created_at-due).num_milliseconds()}),
        )
        .await?;
    }
    guard.recheck(&mut tx).await?;
    tx.commit().await?;
    Ok(true)
}

// Skip slots crossed while either type of refresh held the reservation.
async fn finish_clock(tx: &mut Transaction<'_, Postgres>, run: Uuid) -> Result<(), ServiceError> {
    let (pair, version) = sqlx::query_as::<_, (Uuid, i64)>(
        "SELECT pair_id,pair_version FROM metadata.pair_runs WHERE id=$1",
    )
    .bind(run)
    .fetch_one(&mut **tx)
    .await?;
    advance_clock(tx, pair, version, false, false).await
}

async fn advance_clock(
    tx: &mut Transaction<'_, Postgres>,
    pair: Uuid,
    version: i64,
    admission: bool,
    blocked: bool,
) -> Result<(), ServiceError> {
    sqlx::query("WITH elapsed AS (
        SELECT id,1+floor(extract(epoch FROM (statement_timestamp()-next_run_at))/(60*interval_minutes))::bigint slots
        FROM metadata.mirror_pairs WHERE id=$1 AND version=$2 AND next_run_at<=statement_timestamp() FOR UPDATE)
        UPDATE metadata.mirror_pairs p SET
        next_run_at=next_run_at+make_interval(mins=>interval_minutes)*elapsed.slots::float8,
        schedule_due_at=CASE WHEN $3 THEN next_run_at ELSE schedule_due_at END,
        missed_intervals=CASE WHEN NOT $3 THEN missed_intervals+elapsed.slots
            WHEN $4 THEN elapsed.slots ELSE elapsed.slots-1 END,
        schedule_blocked_reason=CASE WHEN NOT $3 THEN schedule_blocked_reason
            WHEN $4 THEN 'schedule_authorization_unavailable' ELSE NULL END
        FROM elapsed WHERE elapsed.id=p.id")
        .bind(pair).bind(version).bind(admission).bind(blocked).execute(&mut **tx).await?;
    Ok(())
}
