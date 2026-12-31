//! Leased full and incremental snapshots. The worker owns plan creation and publication.
//! All frame writes serialize on the run and commit before acknowledgement.
use super::*;
use arcavin_agent_protocol::transfer::{self as wire, Frame, Message, Plan};
use arcavin_agents::{CertificateIdentity, hash};
use serde_json::{Value, json};

// Capture is bounded to eight seconds. Allow two ten-second delivery attempts.
const IDLE_SECONDS: f64 = 30.0;
const MAX_ATTEMPTS: i32 = 3;

pub(super) enum Recovery {
    Waiting,
    Replaced,
    Exhausted,
}

// The worker holds the mirror and run locks in the same order as frame delivery.
// Deletion, including dependent partial data, and lease rotation commit together.
pub(super) async fn recover(
    tx: &mut Transaction<'_, Postgres>,
    run: Uuid,
) -> Result<Recovery, ServiceError> {
    let expired: Option<i32> = sqlx::query_scalar(
        "DELETE FROM metadata.sync_attempts WHERE run_id=$1 AND dispatched_at IS NOT NULL
        AND COALESCE(last_progress_at,dispatched_at) + make_interval(secs=>$2) <= clock_timestamp()
        RETURNING attempt_number",
    )
    .bind(run)
    .bind(IDLE_SECONDS)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(number) = expired else {
        return Ok(Recovery::Waiting);
    };
    if number >= MAX_ATTEMPTS {
        return Ok(Recovery::Exhausted);
    }
    sqlx::query("INSERT INTO metadata.sync_attempts(run_id,attempt_number) VALUES($1,$2)")
        .bind(run)
        .bind(number + 1)
        .execute(&mut **tx)
        .await?;
    Ok(Recovery::Replaced)
}

fn schema(plan: &Plan) -> DiscoveredTable {
    DiscoveredTable {
        table: plan.table.clone(),
        columns: plan.columns.clone(),
        readable: true,
        unsupported_columns: vec![],
    }
}

pub(super) async fn prepare(
    tx: &mut Transaction<'_, Postgres>,
    run: Uuid,
    id: TableId,
) -> Result<(), ServiceError> {
    let row = sqlx::query("SELECT r.transfer_plan,m.source_table,m.source_schema,s.connector
        FROM metadata.sync_runs r JOIN metadata.mirrors m USING(table_id)
        JOIN metadata.sources s ON s.id=m.source_id JOIN metadata.agents a ON a.id=s.agent_id
        WHERE r.id=$1 AND a.transfer_version=$2 AND s.connector=ANY(a.snapshot_connectors) AND (NOT r.incremental OR a.incremental_transfer) AND a.last_seen_at>clock_timestamp()-interval '30 seconds'
        AND r.created_at + make_interval(secs=>$3) > clock_timestamp()")
        .bind(run).bind(i32::from(wire::VERSION)).bind(f64::from(wire::MAX_SECONDS))
        .fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?;
    let plan: Plan =
        serde_json::from_value(row.get("transfer_plan")).map_err(|_| ServiceError::InvalidInput)?;
    let expected = storage::operation(tx, id, plan.table.clone(), false).await?;
    if (plan.incremental && plan.columns.is_empty())
        || plan.connector.name() != row.get::<String, _>("connector")
        || json!(plan.table) != row.get::<Value, _>("source_table")
        || (!plan.columns.is_empty() && !arcavin_agent_protocol::valid_projection(&plan.columns))
        || expected.columns().is_some_and(|c| c != plan.columns)
        || row
            .get::<Option<Value>, _>("source_schema")
            .is_some_and(|v| v != json!(schema(&plan)))
    {
        return Err(ServiceError::Conflict);
    }
    for c in &plan.columns {
        storage::kind(&c.data_type)?;
    }
    sqlx::query("INSERT INTO metadata.sync_attempts(run_id) VALUES($1)")
        .bind(run)
        .execute(&mut **tx)
        .await?;
    sqlx::query(
        "UPDATE metadata.sync_runs SET state='extracting',
        expires_at=LEAST(expires_at,created_at+make_interval(secs=>$2)) WHERE id=$1",
    )
    .bind(run)
    .bind(f64::from(wire::MAX_SECONDS))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

// Open asks for page zero. Ack(n) asks for page n+1, or confirms the
// final page. The active run excludes other publications on this mirror.
async fn checkpoint(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    frame: &Frame,
    plan: &Plan,
    previous: i32,
    done: bool,
) -> Result<Option<Frame>, ServiceError> {
    let page = match frame.message {
        Message::Open { .. } => 0,
        Message::Ack { sequence } => sequence as i32 + 1,
        _ => return Err(ServiceError::InvalidInput),
    };
    if page < previous || page > previous + 1 || done && page != previous + 1 {
        return Err(ServiceError::Conflict);
    }
    if done {
        return Ok(None);
    }
    let size = arcavin_agent_protocol::MAX_SNAPSHOT_ROWS;
    let offset = page as usize * size;
    let mut entries: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT record_id,source_hash FROM metadata.mirror_records
         WHERE table_id=$1 AND present AND source_hash IS NOT NULL AND source_bytes IS NOT NULL
         ORDER BY record_id LIMIT $2 OFFSET $3",
    )
    .bind(id.0)
    .bind((size + 1) as i64)
    .bind(offset as i64)
    .fetch_all(&mut **tx)
    .await?;
    if offset + entries.len() > wire::MAX_ROWS && !entries.is_empty() {
        return Err(ServiceError::Conflict);
    }
    let complete = page > 0 && entries.is_empty();
    let reply = if complete {
        None
    } else {
        let last = entries.len() <= size;
        entries.truncate(size);
        let response = Frame {
            message: Message::Checkpoint {
                sequence: page as u32,
                known: entries.into_iter().collect(),
                last,
            },
            ..*frame
        };
        response
            .encode(plan)
            .map_err(|_| ServiceError::InvalidInput)?;
        Some(response)
    };
    if page > previous {
        sqlx::query("UPDATE metadata.sync_attempts SET checkpoint_page=$2,checkpoint_done=$3,last_progress_at=clock_timestamp() WHERE run_id=$1")
            .bind(frame.run_id).bind(if complete {previous}else{page}).bind(complete).execute(&mut **tx).await?;
    }
    Ok(reply)
}

pub async fn receive_transfer(
    pool: &PgPool,
    cert: &CertificateIdentity,
    frame: Frame,
) -> Result<Option<Frame>, ServiceError> {
    let run = frame.run_id;
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    // Match the worker's token -> agent -> source -> mirror -> run lock order.
    let binding = sqlx::query(
        "SELECT r.*,m.workspace_id,m.source_id FROM metadata.sync_runs r
        JOIN metadata.mirrors m USING(table_id) JOIN metadata.sources s ON s.id=m.source_id
        JOIN metadata.agents a ON a.id=s.agent_id WHERE r.id=$1 AND r.transfer_plan IS NOT NULL
        AND a.certificate_sha256=$2 AND a.enrolled_at IS NOT NULL AND a.revoked_at IS NULL",
    )
    .bind(run)
    .bind(&cert.0)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    let original = worker::actor(&binding)?;
    let id = TableId(binding.get("table_id"));
    let actor = if binding.get::<bool, _>("scheduled") {
        arcavin_metadata::locked_schedule_actor(&mut tx, &original, id.0).await?
    } else {
        arcavin_metadata::locked_actor(&mut tx, &original).await?
    };
    manage(&actor, original.workspace_id)?;
    let source = binding.get("source_id");
    let versions = source_lock(&mut tx, original.workspace_id, source).await?;
    if versions != (binding.get("source_version"), binding.get("agent_version")) {
        return Err(ServiceError::Conflict);
    }
    let current = sqlx::query(
        "SELECT r.state,r.transfer_plan,r.transfer_finish_hash,
        r.expires_at<=clock_timestamp() AS expired
        FROM metadata.mirrors m JOIN metadata.sync_runs r USING(table_id)
        WHERE r.id=$1 AND m.enabled AND m.source_id=$2 AND m.version=r.definition_version
        FOR UPDATE OF m,r",
    )
    .bind(run)
    .bind(source)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ServiceError::Conflict)?;
    let mut plan: Plan = serde_json::from_value(current.get("transfer_plan"))
        .map_err(|_| ServiceError::InvalidInput)?;
    let initial = plan.columns.is_empty();
    if initial && let Message::Begin { plan: captured, .. } = &frame.message {
        plan.columns.clone_from(&captured.columns);
        for c in &plan.columns {
            storage::kind(&c.data_type)?;
        }
    }
    let digest = hash(
        &frame
            .encode(&plan)
            .map_err(|_| ServiceError::InvalidInput)?,
    );
    let state = current.get::<String, _>("state");
    if matches!(state.as_str(), "staged" | "published")
        && matches!(frame.message, Message::Finish { .. })
        && current
            .get::<Option<String>, _>("transfer_finish_hash")
            .as_ref()
            == Some(&digest)
    {
        return Ok(None);
    }
    if state != "extracting" || current.get::<bool, _>("expired") {
        return Err(ServiceError::Conflict);
    }
    let attempt = sqlx::query(
        "SELECT begin_hash,captured_at,source_snapshot,checkpoint_page,checkpoint_done FROM metadata.sync_attempts
        WHERE run_id=$1 AND attempt_id=$2 AND lease_token=$3 AND dispatched_at IS NOT NULL
        AND COALESCE(last_progress_at,dispatched_at) + make_interval(secs=>$4) > clock_timestamp() FOR UPDATE",
    )
    .bind(run)
    .bind(frame.attempt_id)
    .bind(frame.lease_token)
    .bind(IDLE_SECONDS)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ServiceError::Conflict)?;
    let started = attempt.get::<Option<String>, _>("begin_hash");
    if plan.incremental && !matches!(frame.message, Message::Abort { .. }) {
        let done = attempt.get("checkpoint_done");
        if started.is_none() && matches!(frame.message, Message::Open { .. } | Message::Ack { .. })
        {
            let reply = checkpoint(
                &mut tx,
                id,
                &frame,
                &plan,
                attempt.get("checkpoint_page"),
                done,
            )
            .await?;
            tx.commit().await?;
            return Ok(reply);
        }
        if !done {
            return Err(ServiceError::Conflict);
        }
    }
    let mut ack = None;
    match &frame.message {
        Message::Begin {
            source_snapshot,
            captured_at,
            ..
        } => {
            if let Some(previous) = started {
                if previous != digest {
                    return Err(ServiceError::Conflict);
                }
            } else {
                if initial {
                    sqlx::query("UPDATE metadata.sync_runs SET transfer_plan=$2 WHERE id=$1")
                        .bind(run)
                        .bind(sqlx::types::Json(&plan))
                        .execute(&mut *tx)
                        .await?;
                }
                sqlx::query("UPDATE metadata.sync_attempts SET last_progress_at=clock_timestamp(),begin_hash=$2,captured_at=$3,source_snapshot=$4 WHERE run_id=$1")
                    .bind(run).bind(digest).bind(captured_at).bind(source_snapshot).execute(&mut *tx).await?;
            }
        }
        Message::Abort { code } => {
            worker::reject(tx, &actor, id, run, worker::connector_error(*code)).await?;
            return Ok(None);
        }
        _ if started.is_none() => return Err(ServiceError::Conflict),
        Message::Batch { sequence, .. } => {
            stage_batch(&mut tx, id, &frame, &plan, &digest).await?;
            ack = Some(Frame {
                message: Message::Ack {
                    sequence: *sequence,
                },
                ..frame
            });
        }
        Message::Finish {
            batches,
            rows,
            row_bytes,
        } => {
            let totals = verified_totals(&mut tx, run).await.map_err(|e| match e {
                ServiceError::InvalidInput => ServiceError::Conflict,
                other => other,
            })?;
            if totals.batches != *batches as usize
                || totals.rows != *rows
                || totals.bytes != *row_bytes
            {
                return Err(ServiceError::Conflict);
            }
            sqlx::query("UPDATE metadata.sync_runs SET state='staged',snapshot_schema=$2,
                captured_at=$3,source_snapshot=$4,record_count=$5,transfer_finish_hash=$6 WHERE id=$1")
                .bind(run).bind(json!(schema(&plan))).bind(attempt.get::<DateTime<Utc>,_>("captured_at"))
                .bind(attempt.get::<String,_>("source_snapshot")).bind(*rows as i32).bind(digest)
                .execute(&mut *tx).await?;
        }
        _ => return Err(ServiceError::InvalidInput),
    }
    tx.commit().await?;
    Ok(ack)
}

struct Totals {
    batches: usize,
    rows: usize,
    bytes: usize,
}

// Reconcile receipts, progress and stored rows both at Finish and after a worker
// restart. A missing staged record must never become a source disappearance.
async fn verified_totals(
    tx: &mut Transaction<'_, Postgres>,
    run: Uuid,
) -> Result<Totals, ServiceError> {
    let row = sqlx::query(
        "SELECT a.next_sequence,a.row_count,a.row_bytes FROM metadata.sync_attempts a
         JOIN LATERAL (
           SELECT count(*) AS batches,COALESCE(max(sequence)+1,0) AS next,
             COALESCE(sum(row_count),0) AS rows,COALESCE(sum(row_bytes),0) AS bytes,
             COALESCE(sum(staging_bytes),0) AS storage
           FROM metadata.sync_batches WHERE run_id=a.run_id AND attempt_id=a.attempt_id
         ) b ON true
         WHERE a.run_id=$1 AND a.begin_hash IS NOT NULL
           AND a.next_sequence=b.batches AND b.next=b.batches
           AND a.row_count=b.rows AND a.row_bytes=b.bytes AND a.staging_bytes=b.storage
           AND a.row_count=(SELECT count(*) FROM metadata.sync_staging WHERE run_id=a.run_id)
           AND a.row_bytes=(SELECT COALESCE(sum(source_bytes+1),0) FROM metadata.sync_staging WHERE run_id=a.run_id)
           AND NOT EXISTS (SELECT FROM metadata.sync_staging s JOIN metadata.sync_runs r ON r.id=s.run_id
              LEFT JOIN metadata.mirror_records m ON m.table_id=r.table_id AND m.record_id=s.record_id
              WHERE s.run_id=a.run_id AND s.unchanged AND
              (NOT r.incremental OR NOT a.checkpoint_done OR m.present IS NOT TRUE
              OR m.source_hash IS DISTINCT FROM s.source_hash OR m.source_bytes IS DISTINCT FROM s.source_bytes))
           AND NOT EXISTS (SELECT FROM metadata.sync_staging WHERE run_id=a.run_id
                           AND attempt_id IS DISTINCT FROM a.attempt_id)",
    )
    .bind(run)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::InvalidInput)?;
    let rows = row.get::<i32, _>("row_count") as usize;
    Ok(Totals {
        batches: row.get::<i32, _>("next_sequence") as usize,
        rows,
        bytes: if rows == 0 {
            2
        } else {
            row.get::<i32, _>("row_bytes") as usize + 1
        },
    })
}

pub(super) async fn verify_staged(
    tx: &mut Transaction<'_, Postgres>,
    run: Uuid,
    current: &sqlx::postgres::PgRow,
) -> Result<(), ServiceError> {
    let totals = verified_totals(tx, run).await?;
    let plan: Plan = serde_json::from_value(current.get("transfer_plan"))
        .map_err(|_| ServiceError::InvalidInput)?;
    if current.get::<Option<i32>, _>("record_count") != Some(totals.rows as i32)
        || current.get::<Option<Value>, _>("snapshot_schema") != Some(json!(schema(&plan)))
        || current
            .get::<Option<String>, _>("transfer_finish_hash")
            .is_none()
    {
        return Err(ServiceError::InvalidInput);
    }
    Ok(())
}

async fn stage_batch(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    frame: &Frame,
    plan: &Plan,
    digest: &str,
) -> Result<(), ServiceError> {
    let run = frame.run_id;
    let Message::Batch {
        sequence,
        rows,
        unchanged,
    } = &frame.message
    else {
        return Err(ServiceError::InvalidInput);
    };
    let seq = *sequence as i32;
    let previous:Option<String>=sqlx::query_scalar("SELECT digest FROM metadata.sync_batches WHERE run_id=$1 AND attempt_id=$2 AND sequence=$3")
        .bind(run).bind(frame.attempt_id).bind(seq).fetch_optional(&mut **tx).await?;
    if let Some(previous) = previous {
        return if previous == digest {
            Ok(())
        } else {
            Err(ServiceError::Conflict)
        };
    }
    let count = rows.len() + unchanged.len();
    let mut bytes = 0usize;
    let mut records = Vec::with_capacity(count);
    if !unchanged.is_empty() {
        // Resolve only present keys that were eligible for this checkpoint.
        let known: Vec<(Uuid, String, i32)> = sqlx::query_as(
            "SELECT record_id,source_hash,source_bytes FROM metadata.mirror_records
             WHERE table_id=$1 AND present AND record_id=ANY($2)
             AND source_hash IS NOT NULL AND source_bytes IS NOT NULL",
        )
        .bind(id.0)
        .bind(unchanged)
        .fetch_all(&mut **tx)
        .await?;
        if known.len() != unchanged.len() {
            return Err(ServiceError::Conflict);
        }
        for (key, hash, len) in known {
            bytes += len as usize + 1;
            records.push(json!({"id":key,"data":{},"hash":hash,"len":len,"same":true}));
        }
    }
    for row in rows {
        let (id, values) = storage::convert_row(&plan.columns, row)?;
        let len = serde_json::to_vec(row)
            .map_err(|_| ServiceError::InvalidInput)?
            .len();
        bytes += len + 1;
        records.push(json!({"id":id,"data":values,"hash":arcavin_agent_protocol::row_hash(row),"len":len,"same":false}));
    }
    // Charge normalized row envelopes plus conservative fixed metadata per row and receipt.
    let charge = serde_json::to_vec(&records)
        .map_err(|_| ServiceError::InvalidInput)?
        .len()
        + 64 * count
        + 256;
    // Reserve one byte for the array opening bracket and one frame for run metadata.
    // Advance the counters in the same transaction as the receipt and normalized rows.
    let advanced = sqlx::query(
        "UPDATE metadata.sync_attempts SET last_progress_at=clock_timestamp(),next_sequence=next_sequence+1,
        row_count=row_count+$3, row_bytes=row_bytes+$4, staging_bytes=staging_bytes+$5
        WHERE run_id=$1 AND next_sequence=$2 AND row_count+$3<=$6 AND row_bytes+$4<$7
        AND staging_bytes+$5<=$8",
    )
    .bind(run)
    .bind(seq)
    .bind(count as i32)
    .bind(bytes as i32)
    .bind(charge as i32)
    .bind(wire::MAX_ROWS as i32)
    .bind(wire::MAX_ROW_BYTES as i32)
    .bind((wire::MAX_STAGING_BYTES - arcavin_agent_protocol::MAX_RESULT_BYTES) as i32)
    .execute(&mut **tx)
    .await?;
    if advanced.rows_affected() != 1 {
        return Err(ServiceError::Conflict);
    }
    sqlx::query("INSERT INTO metadata.sync_batches(run_id,attempt_id,sequence,digest,row_count,row_bytes,staging_bytes)
        VALUES($1,$2,$3,$4,$5,$6,$7)")
        .bind(run).bind(frame.attempt_id).bind(seq).bind(digest).bind(count as i32)
        .bind(bytes as i32).bind(charge as i32).execute(&mut **tx).await?;
    let inserted=sqlx::query("INSERT INTO metadata.sync_staging(run_id,attempt_id,sequence,record_id,values,source_hash,source_bytes,unchanged)
        SELECT $1,$2,$3,id,data,hash,len,same FROM jsonb_to_recordset($4) AS r(id uuid,data jsonb,hash text,len integer,same boolean)
        ON CONFLICT DO NOTHING")
        .bind(run).bind(frame.attempt_id).bind(seq).bind(Value::Array(records)).execute(&mut **tx).await?;
    if inserted.rows_affected() != count as u64 {
        return Err(ServiceError::Conflict);
    }
    Ok(())
}

// An unmapped first import has no known columns. Bind the complete catalog
// projection at Begin under the run lock, then require that schema on refresh.
pub(super) async fn snapshot_plan(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    connector: arcavin_agent_protocol::Connector,
    incremental: bool,
) -> Result<Plan, ServiceError> {
    let row = sqlx::query(
        "SELECT source_table,source_schema,published_run_id FROM metadata.mirrors WHERE table_id=$1 FOR UPDATE",
    )
    .bind(id.0)
    .fetch_one(&mut **tx)
    .await?;
    if incremental
        && (row.get::<Option<Uuid>, _>("published_run_id").is_none()
            || row.get::<Option<Value>, _>("source_schema").is_none())
    {
        return Err(ServiceError::Conflict);
    }
    let table: TableRef =
        serde_json::from_value(row.get("source_table")).map_err(|_| ServiceError::InvalidInput)?;
    let op = storage::operation(tx, id, table.clone(), false).await?;
    let columns = if let Some(selected) = op.columns() {
        selected.to_vec()
    } else if let Some(previous) = row.get::<Option<Value>, _>("source_schema") {
        serde_json::from_value::<DiscoveredTable>(previous)
            .map_err(|_| ServiceError::InvalidInput)?
            .columns
    } else {
        vec![]
    };
    Ok(Plan {
        connector,
        table,
        columns,
        incremental,
    })
}

// Persist the selected method and plan in the transaction that queues the run.
pub(super) async fn attach_plan(
    tx: &mut Transaction<'_, Postgres>,
    run: Uuid,
    plan: Plan,
) -> Result<(), ServiceError> {
    sqlx::query(
        "UPDATE metadata.sync_runs SET transfer_plan=$2,incremental=$3,
        expires_at=LEAST(expires_at,created_at+make_interval(secs=>$4)) WHERE id=$1",
    )
    .bind(run)
    .bind(sqlx::types::Json(&plan))
    .bind(plan.incremental)
    .bind(f64::from(wire::MAX_SECONDS))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn claim_snapshot(
    pool: &PgPool,
    cert: &CertificateIdentity,
) -> Result<Option<wire::Assignment>, ServiceError> {
    let mut tx = pool.begin().await?;
    let Some(row) = sqlx::query(
        "SELECT r.*,m.source_id,m.workspace_id FROM metadata.sync_attempts x
        JOIN metadata.sync_runs r ON x.run_id=r.id JOIN metadata.mirrors m USING(table_id)
        JOIN metadata.sources s ON s.id=m.source_id JOIN metadata.agents a ON a.id=s.agent_id
        WHERE x.dispatched_at IS NULL AND a.certificate_sha256=$1 AND s.connector=ANY(a.snapshot_connectors) AND (NOT r.incremental OR a.incremental_transfer)
        AND r.state='extracting' AND r.expires_at>clock_timestamp()
        AND (NOT r.scheduled OR (m.schedule_transfer='large' AND m.incremental=r.incremental))
        ORDER BY r.created_at LIMIT 1",
    )
    .bind(&cert.0)
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(None);
    };
    let original = worker::actor(&row)?;
    let actor = if row.get::<bool, _>("scheduled") {
        arcavin_metadata::locked_schedule_actor(&mut tx, &original, row.get("table_id")).await?
    } else {
        arcavin_metadata::locked_actor(&mut tx, &original).await?
    };
    manage(&actor, original.workspace_id)?;
    let source = row.get("source_id");
    let versions = source_lock(&mut tx, original.workspace_id, source).await?;
    if versions != (row.get("source_version"), row.get("agent_version")) {
        return Ok(None);
    }
    let run_id: Uuid = row.get("id");
    let Some(lease) = sqlx::query(
        "SELECT x.attempt_id,x.lease_token,r.transfer_plan,s.local_name,s.target_digest,
        m.column_mapping IS NULL AS all_columns FROM metadata.sync_attempts x
        JOIN metadata.sync_runs r ON x.run_id=r.id JOIN metadata.mirrors m USING(table_id)
        JOIN metadata.sources s ON s.id=m.source_id JOIN metadata.agents a ON a.id=s.agent_id
        WHERE x.run_id=$1 AND x.dispatched_at IS NULL AND r.state='extracting'
        AND r.expires_at>clock_timestamp() AND m.enabled AND m.version=r.definition_version
        AND m.source_id=$2 AND a.certificate_sha256=$3 AND s.connector=ANY(a.snapshot_connectors) AND (NOT r.incremental OR a.incremental_transfer)
        AND a.transfer_version=$4
        AND (NOT r.scheduled OR (m.schedule_transfer='large' AND m.incremental=r.incremental))
        FOR UPDATE OF m,r,x SKIP LOCKED",
    )
    .bind(run_id)
    .bind(source)
    .bind(&cert.0)
    .bind(i32::from(wire::VERSION))
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(None);
    };
    let plan: Plan = serde_json::from_value(lease.get("transfer_plan"))
        .map_err(|_| ServiceError::InvalidInput)?;
    let assignment = wire::Assignment {
        local_source: lease.get("local_name"),
        target_digest: lease.get("target_digest"),
        all_columns: lease.get("all_columns"),
        open: Frame {
            version: wire::VERSION,
            run_id,
            attempt_id: lease.get("attempt_id"),
            lease_token: lease.get("lease_token"),
            message: Message::Open { plan },
        },
    };
    sqlx::query(
        "UPDATE metadata.sync_attempts SET dispatched_at=clock_timestamp() WHERE run_id=$1",
    )
    .bind(run_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Some(assignment))
}
