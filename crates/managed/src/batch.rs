//! One versioned command and receipt per batch. Never cache exported values in receipts.
use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use utoipa::ToSchema;

#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RecordBatch {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub change: BatchChange,
}
#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RecordPatch {
    pub id: RecordId,
    pub expected_revision: i64,
    // An empty patch fences a fill source without changing its revision.
    pub values: BTreeMap<String, Value>,
}
#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct BatchTarget {
    pub id: RecordId,
    pub expected_revision: i64,
}
#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields, tag = "operation", rename_all = "snake_case")]
pub enum BatchChange {
    Patch {
        rows: Vec<RecordPatch>,
    },
    Create {
        rows: Vec<BTreeMap<String, Value>>,
    },
    Update {
        targets: Vec<BatchTarget>,
        values: BTreeMap<String, Value>,
    },
    Delete {
        targets: Vec<BatchTarget>,
    },
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct BatchResult {
    pub ids: Vec<RecordId>,
}
#[derive(Serialize, ToSchema)]
pub struct RecordExport {
    pub fields: Vec<FieldView>,
    pub records: Vec<RecordView>,
}

pub async fn batch_records(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: RecordBatch,
) -> Result<BatchResult, ServiceError> {
    execute_batch(pool, actor, ws, id, input, None).await
}

#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ViewPatch {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub table_version: i64,
    pub rows: Vec<RecordPatch>,
}

pub async fn patch_view(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: ViewPatch,
) -> Result<BatchResult, ServiceError> {
    let id = views::target(pool, actor, ws, view).await?;
    let batch = RecordBatch {
        request_id: input.request_id,
        expected_version: input.table_version,
        change: BatchChange::Patch { rows: input.rows },
    };
    execute_batch(
        pool,
        actor,
        ws,
        id,
        batch,
        Some((view, input.expected_version)),
    )
    .await
}

async fn execute_batch(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    mut input: RecordBatch,
    view: Option<(Uuid, i64)>,
) -> Result<BatchResult, ServiceError> {
    let mut cmd = if let Some(context) = view {
        Command::begin(
            pool,
            actor,
            input.request_id,
            "view.batch",
            &(ws, id, context, &input),
        )
        .await?
    } else {
        Command::begin(
            pool,
            actor,
            input.request_id,
            "record.batch",
            &(ws, id, &input),
        )
        .await?
    };
    let mut table = catalog::load_scoped(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        id,
        Action::TableWrite,
        view.map(|v| v.0),
    )
    .await?;
    let plan = if let Some((view, expected)) = view {
        let (layout, version) = views::definition(&mut cmd.tx, &table, view).await?;
        if version != expected {
            return Err(ServiceError::Conflict);
        }
        let plan = layout
            .compile(&table)
            .map_err(|_| ServiceError::Forbidden)?;
        for field in &mut table.fields {
            field.read_only |= layout.hidden.contains(&field.id.0);
        }
        Some(plan)
    } else {
        None
    };
    let (action, count) = match &input.change {
        BatchChange::Patch { rows } => {
            if rows.len() > 200 {
                return Err(ServiceError::InvalidInput);
            }
            for row in rows {
                records::check_write(&table, &row.values)?;
                if row.expected_revision < 1 {
                    return Err(ServiceError::InvalidInput);
                }
            }
            (
                "update",
                rows.iter().filter(|r| !r.values.is_empty()).count(),
            )
        }
        BatchChange::Create { rows } => {
            if table.mirror.is_some() {
                return Err(ServiceError::Forbidden);
            }
            for row in rows {
                records::check_write(&table, row)?;
                if row.is_empty() {
                    return Err(ServiceError::InvalidInput);
                }
            }
            ("create", rows.len())
        }
        BatchChange::Update { targets, values } => {
            records::check_write(&table, values)?;
            ("update", targets.len())
        }
        BatchChange::Delete { targets } => {
            if table.restricted || table.mirror.is_some() {
                return Err(ServiceError::Forbidden);
            }
            ("delete", targets.len())
        }
    };
    if !(1..=200).contains(&count) {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(done) = cmd.replay().await? {
        return Ok(done);
    }
    if input.expected_version != table.version {
        return Err(ServiceError::Conflict);
    }
    let mut ids = Vec::with_capacity(count);
    let mut revisions = Vec::with_capacity(count);
    let mut changes = history::Changes::default();
    match &mut input.change {
        BatchChange::Patch { rows } => {
            rows.sort_by_key(|row| row.id.0);
            if rows.windows(2).any(|pair| pair[0].id == pair[1].id) {
                return Err(ServiceError::InvalidInput);
            }
            let lock = format!(
                "SELECT revision FROM {} WHERE id=$1 FOR UPDATE",
                physical(id)
            );
            for row in rows {
                if let Some(plan) = &plan
                    && plan.lock_match(&mut cmd.tx, id, row.id).await? != row.expected_revision
                {
                    return Err(ServiceError::Conflict);
                }
                if row.values.is_empty() {
                    if plan.is_some() {
                        continue;
                    }
                    let actual = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(lock.clone()))
                        .bind(row.id.0)
                        .fetch_optional(&mut *cmd.tx)
                        .await?;
                    if actual != Some(row.expected_revision) {
                        return Err(ServiceError::Conflict);
                    }
                    continue;
                }
                changes
                    .update(
                        &mut cmd.tx,
                        &table,
                        row.id,
                        row.expected_revision,
                        &row.values,
                    )
                    .await?;
                ids.push(row.id);
                revisions.push(row.expected_revision + 1);
            }
        }
        BatchChange::Create { rows } => {
            for row in rows {
                revisions.push(1_i64);
                ids.push(records::insert_record(&mut cmd.tx, &table, row).await?.id);
            }
        }
        change => {
            let (targets, patch) = match change {
                BatchChange::Update { targets, values } => (targets, Some(values)),
                BatchChange::Delete { targets } => (targets, None),
                _ => unreachable!(),
            };
            targets.sort_by_key(|r| r.id.0);
            if targets.windows(2).any(|w| w[0].id == w[1].id) {
                return Err(ServiceError::InvalidInput);
            }
            for t in targets {
                if let Some(values) = &patch {
                    changes
                        .update(&mut cmd.tx, &table, t.id, t.expected_revision, values)
                        .await?;
                } else {
                    records::apply_delete(&mut cmd.tx, id, t.id, t.expected_revision).await?;
                }
                revisions.push(t.expected_revision + i64::from(patch.is_some()));
                ids.push(t.id);
            }
        }
    }
    changes.save(&mut cmd, &table).await?;
    let details = json!({"table_id":id,"operation":action,"count":count,"record_ids":ids,"revisions":revisions});
    cmd.finish(BatchResult { ids }, "record.batch", id.0, details)
        .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExportQuery {
    pub ids: Option<String>,
}

pub async fn export_records(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: ExportQuery,
) -> Result<RecordExport, ServiceError> {
    let selection = input
        .ids
        .map(|s| {
            let ids = s
                .split(',')
                .map(Uuid::parse_str)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| ServiceError::InvalidInput)?;
            if ids.len() > 100 {
                return Err(ServiceError::InvalidInput);
            }
            Ok(ids)
        })
        .transpose()?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let table = catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    let mut records = Vec::new();
    let mut cursor = None;
    let mut bytes = 0;
    loop {
        let page =
            records::filtered_page(&mut tx, &table, cursor, 25, selection.as_deref()).await?;
        bytes += serde_json::to_vec(&page.records)
            .map_err(|_| ServiceError::Unavailable)?
            .len();
        if bytes > 8 * 1024 * 1024 {
            return Err(ServiceError::InvalidInput);
        }
        records.extend(page.records);
        cursor = page.next_cursor;
        if cursor.is_none() {
            break;
        }
        if records.len() >= 1000 {
            return Err(ServiceError::InvalidInput);
        }
    }
    if selection.is_some_and(|ids| ids.len() != records.len()) {
        return Err(ServiceError::Conflict);
    }
    tx.commit().await?;
    Ok(RecordExport {
        fields: table.fields,
        records,
    })
}
