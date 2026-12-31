//! Schedule changes shared by worker transitions and agent identity changes.
use super::*;

// The caller holds the mirror lock. Skip whole slots both on admission and
// when a scheduled run spans another interval. A manual run owns no slot.
pub async fn advance_due(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    blocked: Option<&str>,
    completed_run: Option<Uuid>,
) -> Result<(), ServiceError> {
    sqlx::query(
        "WITH elapsed AS (
           SELECT table_id, 1+floor(extract(epoch FROM (statement_timestamp()-next_run_at))
             /(60*interval_minutes))::bigint AS slots
           FROM metadata.mirrors WHERE table_id=$1 AND enabled AND next_run_at<=statement_timestamp()
         )
         UPDATE metadata.mirrors m SET
           next_run_at=next_run_at+make_interval(mins=>interval_minutes)*elapsed.slots::float8,
           schedule_due_at=CASE WHEN $3::uuid IS NULL THEN next_run_at ELSE schedule_due_at END,
           schedule_blocked_reason=CASE WHEN $3 IS NULL THEN $2 ELSE schedule_blocked_reason END,
           missed_intervals=CASE WHEN $3 IS NOT NULL THEN missed_intervals+elapsed.slots
             WHEN $2::text IS NOT NULL THEN elapsed.slots ELSE elapsed.slots-1 END,
           last_error=CASE WHEN $3 IS NOT NULL THEN last_error WHEN $2 IS NOT NULL THEN $2
             WHEN last_error=schedule_blocked_reason THEN NULL ELSE last_error END
         FROM elapsed WHERE m.table_id=elapsed.table_id
         AND ($3 IS NULL OR EXISTS(
           SELECT FROM metadata.sync_runs r WHERE r.id=$3 AND r.table_id=m.table_id
           AND r.scheduled AND r.definition_version=m.version))",
    ).bind(id.0).bind(blocked).bind(completed_run).execute(&mut **tx).await?;
    Ok(())
}

/// The caller holds the agent lock. Lock mirrors before runs, as in publication.
/// The terminal transition removes the attempt, receipts and partial batches.
pub async fn cancel_agent_transfers(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    agent: Uuid,
    reason: &str,
) -> Result<(), ServiceError> {
    let mirrors = sqlx::query_scalar::<_, Uuid>(
        "SELECT m.table_id FROM metadata.mirrors m JOIN metadata.sources s ON s.id=m.source_id
         WHERE s.agent_id=$1 AND m.workspace_id=$2 AND EXISTS(
           SELECT FROM metadata.sync_runs r WHERE r.table_id=m.table_id AND r.scheduled
           AND r.transfer_plan IS NOT NULL AND r.state IN ('queued','extracting','staged'))
         ORDER BY m.table_id FOR UPDATE OF m",
    )
    .bind(agent)
    .bind(actor.workspace_id.0)
    .fetch_all(&mut **tx)
    .await?;
    for table in mirrors {
        let run = sqlx::query_scalar::<_,Uuid>(
            "UPDATE metadata.sync_runs SET state='cancelled',error=$2,finished_at=clock_timestamp(),
             unchanged_ids='{}' WHERE table_id=$1 AND scheduled AND transfer_plan IS NOT NULL
             AND state IN ('queued','extracting','staged') RETURNING id",
        ).bind(table).bind(reason).fetch_optional(&mut **tx).await?;
        if let Some(run) = run {
            advance_due(tx, TableId(table), None, Some(run)).await?;
            event(
                tx,
                actor,
                "table.sync_cancelled",
                table,
                serde_json::json!({"run_id":run,"reason":reason}),
            )
            .await?;
        }
    }
    Ok(())
}
