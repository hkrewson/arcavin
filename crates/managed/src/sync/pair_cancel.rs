//! Cancel the exact pair run, even when its read grants are no longer usable.
use super::*;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CancelPairRefresh {
    pub request_id: Uuid,
    pub pair_run_id: Uuid,
}

pub async fn cancel_pair_refresh(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: CancelPairRefresh,
) -> Result<PairRefresh, ServiceError> {
    let id = input.pair_run_id;
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.pair_cancel",
        &(ws, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    // Serialize with the worker before locking the pair and both mirrors.
    // A concurrent publication may win. Never cancel a later attempt.
    let pair = sqlx::query_scalar::<_, Uuid>(
        "SELECT b.pair_id FROM metadata.pair_runs b JOIN metadata.mirror_pairs p ON p.id=b.pair_id
         JOIN metadata.relationships r ON r.id=p.relationship_id
         WHERE b.id=$1 AND p.version=b.pair_version AND r.workspace_id=$2",
    )
    .bind(id)
    .bind(ws.0)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::Conflict)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('pair-run:' || $1::uuid::text,0))")
        .bind(id)
        .execute(&mut *cmd.tx)
        .await?;
    sqlx::query("SELECT id FROM metadata.mirror_pairs WHERE id=$1 FOR UPDATE")
        .bind(pair)
        .fetch_optional(&mut *cmd.tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
    let tables = sqlx::query_scalar::<_, Uuid>(
        "SELECT m.table_id FROM metadata.mirrors m JOIN metadata.sync_runs s USING(table_id)
         WHERE m.workspace_id=$1 AND m.pair_id=$2 AND s.pair_run_id=$3
         AND s.state IN ('queued','extracting','staged') ORDER BY m.table_id FOR UPDATE OF m",
    )
    .bind(ws.0)
    .bind(pair)
    .bind(id)
    .fetch_all(&mut *cmd.tx)
    .await?;
    if tables.len() != 2 {
        return Err(ServiceError::Conflict);
    }
    let changed = sqlx::query(
        "UPDATE metadata.sync_runs SET state='cancelled',unchanged_ids='{}',
         error='owner_cancelled',finished_at=statement_timestamp()
         WHERE pair_run_id=$1 AND state IN ('queued','extracting','staged')",
    )
    .bind(id)
    .execute(&mut *cmd.tx)
    .await?
    .rows_affected();
    if changed != 2 {
        return Err(ServiceError::Conflict);
    }
    discard_jobs(&mut cmd.tx, id).await?;
    sqlx::query(
        "DELETE FROM metadata.sync_staging WHERE run_id IN
        (SELECT id FROM metadata.sync_runs WHERE pair_run_id=$1)",
    )
    .bind(id)
    .execute(&mut *cmd.tx)
    .await?;
    let rows=sqlx::query("SELECT r.*,p.large_transfer,p.run_incremental,p.run_scheduled,p.rows_received,p.attempt,p.elapsed_seconds
        FROM metadata.sync_runs r JOIN metadata.sync_progress p ON p.id=r.id
        WHERE r.pair_run_id=$1 ORDER BY r.table_id")
        .bind(id).fetch_all(&mut *cmd.tx).await?;
    let members = rows.iter().map(run_view).collect::<Result<Vec<_>, _>>()?;
    if members.len() != 2 {
        return Err(ServiceError::Conflict);
    }
    for run in &members {
        arcavin_metadata::event(
            &mut cmd.tx,
            &cmd.actor,
            "table.sync_cancelled",
            run.table_id.0,
            serde_json::json!({"run_id":run.id,"pair_run_id":id,"reason":"owner_cancelled"}),
        )
        .await?;
    }
    finish_clock(&mut cmd.tx, id).await?;
    cmd.finish(
        PairRefresh {
            pair_run_id: id,
            members,
        },
        "mirror.pair_cancelled",
        pair,
        serde_json::json!({"pair_run_id":id}),
    )
    .await
}

// Drop even a completed sibling's private result when the pair is abandoned.
pub(super) async fn discard_jobs(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
) -> Result<(), ServiceError> {
    sqlx::query("UPDATE metadata.agent_jobs j SET status='cancelled',lease_token=NULL,lease_until=NULL,result=NULL
        FROM metadata.sync_runs r WHERE r.pair_run_id=$1 AND j.id=r.agent_job_id AND j.request_id=r.id")
        .bind(id).execute(&mut **tx).await?;
    Ok(())
}
