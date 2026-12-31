//! Durable generation queue, lease fencing and calculation publication.
//! API reads always authorize first and only use a fully published generation.
use crate::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct CalculationStatus {
    #[serde(default)]
    pub access_version: i64,
    pub generation: i64,
    pub completed_generation: i64,
    pub state: String,
    pub attempts: i32,
}
pub async fn status(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<CalculationStatus, ServiceError> {
    let mut tx = pool.begin().await?;
    catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    let row=sqlx::query("SELECT generation,completed_generation,attempts,CASE WHEN completed_generation=generation THEN 'current' WHEN last_error IS NOT NULL THEN 'retrying' WHEN lease_until>now() THEN 'calculating' ELSE 'pending' END AS state FROM metadata.calculation_jobs WHERE table_id=$1").bind(id.0).fetch_one(&mut *tx).await?;
    Ok(CalculationStatus {
        access_version: sqlx::query_scalar(
            "SELECT access_version FROM metadata.workspaces WHERE id=$1",
        )
        .bind(ws.0)
        .fetch_one(&mut *tx)
        .await?,
        generation: row.try_get("generation")?,
        completed_generation: row.try_get("completed_generation")?,
        state: row.try_get("state")?,
        attempts: row.try_get("attempts")?,
    })
}

struct Lease {
    table: TableId,
    generation: i64,
    token: Uuid,
    cursor: Option<Uuid>,
}
async fn claim(pool: &PgPool) -> Result<Option<Lease>, ServiceError> {
    let token = Uuid::new_v4();
    let row=sqlx::query("WITH candidate AS (SELECT table_id FROM metadata.calculation_jobs WHERE completed_generation<generation AND available_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY available_at,updated_at,table_id FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE metadata.calculation_jobs j SET lease_token=$1,lease_until=now()+interval '30 seconds' FROM candidate c WHERE j.table_id=c.table_id RETURNING j.table_id,j.generation,j.cursor_id")
        .bind(token).fetch_optional(pool).await?;
    row.map(|r| {
        Ok(Lease {
            table: TableId(r.try_get("table_id")?),
            generation: r.try_get("generation")?,
            cursor: r.try_get("cursor_id")?,
            token,
        })
    })
    .transpose()
}

/// Process at most 100 rows. A crash leaves an expiring lease and durable cursor.
/// Returns false when idle; errors retain work with bounded retry backoff.
pub async fn run_once(pool: &PgPool) -> Result<bool, ServiceError> {
    let Some(lease) = claim(pool).await? else {
        return Ok(false);
    };
    match page(pool, &lease).await {
        Ok(()) => Ok(true),
        Err(error) => {
            sqlx::query("UPDATE metadata.calculation_jobs SET lease_token=NULL,lease_until=NULL,attempts=LEAST(attempts+1,1000000),last_error='calculation_unavailable',available_at=now()+make_interval(secs=>LEAST(60,power(2,LEAST(attempts,6)))::double precision),updated_at=now() WHERE table_id=$1 AND generation=$2 AND lease_token=$3")
                .bind(lease.table.0).bind(lease.generation).bind(lease.token).execute(pool).await?;
            Err(error)
        }
    }
}
async fn page(pool: &PgPool, lease: &Lease) -> Result<(), ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='10s'")
        .execute(&mut *tx)
        .await?;
    let generation: i64 =
        sqlx::query_scalar("SELECT generation FROM metadata.calculation_jobs WHERE table_id=$1")
            .bind(lease.table.0)
            .fetch_one(&mut *tx)
            .await?;
    if generation != lease.generation {
        return Ok(());
    }
    let table = catalog::calculation_table(&mut tx, lease.table).await?;
    let query = format!(
        "SELECT {} AS record FROM {} WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 101",
        records::projection(&table),
        physical(table.id)
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(lease.cursor)
        .fetch_all(&mut *tx)
        .await?;
    let mut records = rows
        .into_iter()
        .map(records::decode)
        .collect::<Result<Vec<_>, _>>()?;
    let more = records.len() > 100;
    records.truncate(100);
    related::fill(&mut tx, &table, &mut records).await?;
    let calc = formulas::Calculation::load(&mut tx, &table).await?;
    for record in &mut records {
        calc.apply(record)
    }
    tx.commit().await?;
    publish(pool, lease, records, more).await
}
async fn publish(
    pool: &PgPool,
    lease: &Lease,
    records: Vec<RecordView>,
    more: bool,
) -> Result<(), ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='10s'")
        .execute(&mut *tx)
        .await?;
    // Lock only the job row; never lock a catalog/base row after this lock.
    // All source mutations advance generation before commit, so either they win
    // this lock and reject us, or they invalidate our result immediately after.
    let valid:Option<Uuid>=sqlx::query_scalar("SELECT table_id FROM metadata.calculation_jobs WHERE table_id=$1 AND generation=$2 AND lease_token=$3 AND lease_until>clock_timestamp() FOR UPDATE")
        .bind(lease.table.0).bind(lease.generation).bind(lease.token).fetch_optional(&mut *tx).await?;
    if valid.is_none() {
        return Ok(());
    }
    if lease.cursor.is_none() {
        sqlx::query("DELETE FROM metadata.calculated_records WHERE table_id=$1")
            .bind(lease.table.0)
            .execute(&mut *tx)
            .await?;
    }
    let cursor = records.last().map(|r| r.id.0).or(lease.cursor);
    for record in records {
        sqlx::query("INSERT INTO metadata.calculated_records(table_id,record_id,generation,result) VALUES($1,$2,$3,$4) ON CONFLICT(table_id,record_id) DO UPDATE SET generation=EXCLUDED.generation,result=EXCLUDED.result")
            .bind(lease.table.0).bind(record.id.0).bind(lease.generation).bind(serde_json::to_value(record).map_err(|_|ServiceError::Unavailable)?).execute(&mut *tx).await?;
    }
    sqlx::query("UPDATE metadata.calculation_jobs SET cursor_id=$2,completed_generation=CASE WHEN $3 THEN completed_generation ELSE generation END,completed_at=CASE WHEN $3 THEN completed_at ELSE now() END,lease_token=NULL,lease_until=NULL,last_error=NULL,attempts=0,available_at=now(),updated_at=now() WHERE table_id=$1")
        .bind(lease.table.0).bind(cursor).bind(more).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn calculate_or_cached(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    records: &mut [RecordView],
) -> Result<(), ServiceError> {
    let ids = records.iter().map(|r| r.id.0).collect::<Vec<_>>();
    let rows=sqlx::query("SELECT c.result FROM metadata.calculated_records c JOIN metadata.calculation_jobs j USING(table_id) WHERE c.table_id=$1 AND c.record_id=ANY($2) AND c.generation=j.generation AND j.completed_generation=j.generation")
        .bind(table.id.0).bind(ids).fetch_all(&mut **tx).await?;
    let cached = rows
        .into_iter()
        .map(|r| {
            serde_json::from_value::<RecordView>(r.get("result"))
                .map_err(|_| ServiceError::Unavailable)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut missing = Vec::new();
    for (index, record) in records.iter_mut().enumerate() {
        if let Some(value) = cached
            .iter()
            .find(|r| r.id == record.id && r.revision == record.revision)
        {
            *record = value.clone();
            records::redact(table, record);
        } else {
            missing.push((index, record.clone()))
        }
    }
    if missing.is_empty() {
        return Ok(());
    }
    let (indexes, mut fresh): (Vec<_>, Vec<_>) = missing.into_iter().unzip();
    related::fill(tx, table, &mut fresh).await?;
    let calc = formulas::Calculation::load(tx, table).await?;
    for (index, mut record) in indexes.into_iter().zip(fresh) {
        calc.apply(&mut record);
        records::redact(table, &mut record);
        records[index] = record;
    }
    Ok(())
}
