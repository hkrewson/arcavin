use crate::*;
use serde_json::Value;

pub(crate) fn projection(table: &ManagedTable) -> String {
    let pairs = table
        .fields
        .iter()
        .filter(|f| f.kind != FieldKind::Formula && !f.kind.related())
        .map(|f| {
            format!(
                "'{}',to_jsonb({}{})",
                f.id.0,
                column(f.id),
                if matches!(
                    f.kind,
                    FieldKind::Decimal
                        | FieldKind::Rating
                        | FieldKind::Currency
                        | FieldKind::Percent
                ) {
                    "::text"
                } else {
                    ""
                }
            )
        })
        .collect::<Vec<_>>();
    let chunks = pairs
        .chunks(40)
        .map(|part| format!("jsonb_build_object({})", part.join(",")))
        .collect::<Vec<_>>();
    let fields = if chunks.is_empty() {
        "'{}'::jsonb".into()
    } else {
        chunks.join(" || ")
    };
    let provenance = if table.mirror.is_some() {
        format!(
            ",'source',(SELECT jsonb_build_object('present',m.present,'last_seen_run_id',m.last_seen_run_id,'last_seen_at',m.last_seen_at) FROM metadata.mirror_records m WHERE m.table_id='{}'::uuid AND m.record_id={}.id)",
            table.id.0,
            physical(table.id)
        )
    } else {
        String::new()
    };
    format!("jsonb_build_object('id',id,'revision',revision,'values',({fields}){provenance})")
}
pub(crate) fn decode(row: sqlx::postgres::PgRow) -> Result<RecordView, ServiceError> {
    serde_json::from_value(row.try_get::<Value, _>("record")?)
        .map_err(|_| ServiceError::Unavailable)
}
pub async fn list_records(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: RecordQuery,
) -> Result<RecordPage, ServiceError> {
    let limit = input.limit.unwrap_or(100);
    if !(1..=200).contains(&limit) {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let table = catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    // SAFETY: interpolated fragments contain only UUID-derived identifiers and fixed SQL vocabulary.
    let page = page(&mut tx, &table, input.after, limit).await?;
    tx.commit().await?;
    Ok(page)
}
pub(crate) async fn page(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    after: Option<Uuid>,
    limit: u32,
) -> Result<RecordPage, ServiceError> {
    filtered_page(tx, table, after, limit, None).await
}
pub(crate) async fn filtered_page(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    after: Option<Uuid>,
    limit: u32,
    selection: Option<&[Uuid]>,
) -> Result<RecordPage, ServiceError> {
    let id = table.id;
    let query = format!(
        "SELECT {} AS record FROM {} WHERE ($1::uuid IS NULL OR id>$1) AND ($3::uuid[] IS NULL OR id=ANY($3)) ORDER BY id LIMIT $2",
        projection(table),
        physical(id)
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(after)
        .bind(i64::from(limit) + 1)
        .bind(selection)
        .fetch_all(&mut **tx)
        .await?;
    let mut records = rows
        .into_iter()
        .map(decode)
        .collect::<Result<Vec<_>, _>>()?;
    jobs::calculate_or_cached(tx, table, &mut records).await?;
    let more = records.len() > limit as usize;
    records.truncate(limit as usize);
    let next_cursor = if more {
        records.last().map(|r| r.id.0)
    } else {
        None
    };

    Ok(RecordPage {
        records,
        next_cursor,
    })
}
pub async fn get_record(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
) -> Result<RecordView, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let table = catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    let query = format!(
        "SELECT {} AS record FROM {} WHERE id=$1",
        projection(&table),
        physical(id)
    );
    let row = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(record.0)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let mut result = decode(row)?;
    jobs::calculate_or_cached(&mut tx, &table, std::slice::from_mut(&mut result)).await?;
    tx.commit().await?;
    Ok(result)
}
pub async fn create_record(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: CreateRecord,
) -> Result<RecordView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "record.create",
        &(ws, id, &input),
    )
    .await?;
    let table = catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableWrite).await?;
    if table.mirror.is_some() {
        return Err(ServiceError::Forbidden);
    }
    check_write(&table, &input.values)?;
    if let Some(mut result) = cmd.replay::<RecordView>().await? {
        redact(&table, &mut result);
        return Ok(result);
    }
    let result = insert_record(&mut cmd.tx, &table, &input.values).await?;
    let record = result.id;
    cmd.finish(
        result,
        "record.created",
        record.0,
        serde_json::json!({"table_id":id,"revision":1}),
    )
    .await
}
pub async fn update_record(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
    input: UpdateRecord,
) -> Result<RecordView, ServiceError> {
    scoped_update(pool, actor, ws, id, record, input, None).await
}
pub(crate) async fn scoped_update(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
    input: UpdateRecord,
    view: Option<Uuid>,
) -> Result<RecordView, ServiceError> {
    let mut cmd = if let Some(v) = view {
        Command::begin(
            pool,
            actor,
            input.request_id,
            "view.update",
            &(ws, v, id, record, &input),
        )
        .await?
    } else {
        Command::begin(
            pool,
            actor,
            input.request_id,
            "record.update",
            &(ws, id, record, &input),
        )
        .await?
    };
    let table =
        catalog::load_scoped(&mut cmd.tx, &cmd.actor, ws, id, Action::TableWrite, view).await?;
    check_write(&table, &input.values)?;
    if let Some(mut result) = cmd.replay::<RecordView>().await? {
        redact(&table, &mut result);
        return Ok(result);
    }
    if let Some(view) = view {
        views::check_record(&mut cmd.tx, &table, view, record).await?;
    }
    let mut changes = history::Changes::default();
    let mut result = changes
        .update(
            &mut cmd.tx,
            &table,
            record,
            input.expected_revision,
            &input.values,
        )
        .await?;
    changes.save(&mut cmd, &table).await?;
    related::fill(&mut cmd.tx, &table, std::slice::from_mut(&mut result)).await?;
    formulas::Calculation::load(&mut cmd.tx, &table)
        .await?
        .apply(&mut result);
    redact(&table, &mut result);
    let revision = result.revision;
    cmd.finish(
        result,
        "record.updated",
        record.0,
        serde_json::json!({"table_id":id,"revision":revision}),
    )
    .await
}
pub async fn delete_record(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
    input: DeleteRecord,
) -> Result<DeletedRecord, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "record.delete",
        &(ws, id, record, &input),
    )
    .await?;
    let table = catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableWrite).await?;
    if table.restricted || table.mirror.is_some() {
        return Err(ServiceError::Forbidden);
    }
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    apply_delete(&mut cmd.tx, id, record, input.expected_revision).await?;
    cmd.finish(
        DeletedRecord {
            id: record,
            deleted: true,
        },
        "record.deleted",
        record.0,
        serde_json::json!({"table_id":id,"revision":input.expected_revision}),
    )
    .await
}

pub(crate) async fn raw_record(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    id: RecordId,
) -> Result<RecordView, ServiceError> {
    let query = format!(
        "SELECT {} AS record FROM {} WHERE id=$1",
        projection(table),
        physical(table.id)
    );
    let row = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(id.0)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    decode(row)
}

pub(crate) async fn insert_record(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    input: &std::collections::BTreeMap<String, Value>,
) -> Result<RecordView, ServiceError> {
    if table.mirror.is_some() {
        return Err(ServiceError::Forbidden);
    }
    let id = table.id;
    let mut values = values::values(table, input)?;
    for f in &table.fields {
        if !f.read_only
            && f.source_column.is_none()
            && let Some(default) = &f.default_value
            && let std::collections::btree_map::Entry::Vacant(entry) =
                values.entry(f.id.0.to_string())
        {
            entry.insert(values::validate(f, default)?);
        }
    }
    let fields = table
        .fields
        .iter()
        .filter(|f| values.contains_key(&f.id.0.to_string()))
        .collect::<Vec<_>>();
    let columns = fields
        .iter()
        .map(|f| format!(",{}", column(f.id)))
        .collect::<String>();
    let casts = fields
        .iter()
        .map(|f| format!(",($2->>'{}')::{}", f.id.0, f.kind.sql_type()))
        .collect::<String>();
    let record = RecordId::new();
    // Always reference $2 so empty records still have a fully typed parameter list.
    let query = format!(
        "INSERT INTO {} (id{columns}) SELECT $1{casts} FROM (SELECT $2::jsonb) AS input RETURNING {} AS record",
        physical(id),
        projection(table)
    );
    let row = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(record.0)
        .bind(serde_json::to_value(values).map_err(|_| ServiceError::InvalidInput)?)
        .fetch_one(&mut **tx)
        .await?;
    let mut result = decode(row)?;
    related::fill(tx, table, std::slice::from_mut(&mut result)).await?;
    formulas::Calculation::load(tx, table)
        .await?
        .apply(&mut result);
    redact(table, &mut result);
    Ok(result)
}

pub(crate) fn check_write(
    table: &ManagedTable,
    input: &std::collections::BTreeMap<String, Value>,
) -> Result<(), ServiceError> {
    if input.keys().any(|key| {
        !table
            .fields
            .iter()
            .any(|f| !f.read_only && f.id.0.to_string() == *key)
    }) {
        return Err(if table.restricted {
            ServiceError::Forbidden
        } else {
            ServiceError::InvalidInput
        });
    }
    Ok(())
}
pub(crate) fn redact(table: &ManagedTable, record: &mut RecordView) {
    if !table.restricted {
        return;
    }
    // A receipt can predate an expression change. Even unchanged downstream
    // formulas may contain values calculated from previously visible inputs.
    let current = table.fields.iter().all(|field| {
        field.formula.as_ref().is_none_or(|formula| {
            record.formula_revisions.get(&field.id.0.to_string()) == Some(&formula.version)
        })
    });
    let keys = table
        .fields
        .iter()
        .filter(|field| current || field.formula.is_none())
        .map(|field| field.id.0.to_string())
        .collect::<std::collections::HashSet<_>>();
    let visible = |key: &str| keys.contains(key);
    if !current {
        record.variable_revisions.clear();
    }
    record.values.retain(|k, _| visible(k));
    record.formula_errors.retain(|k, _| visible(k));
    record.formula_revisions.retain(|k, _| visible(k));
    record.variable_revisions.retain(|k, _| {
        table
            .fields
            .iter()
            .filter_map(|f| f.formula.as_ref())
            .any(|expr| {
                expr.variable_dependencies
                    .iter()
                    .any(|id| id.0.to_string() == *k)
            })
    });
}

pub(crate) async fn apply_update(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    record: RecordId,
    revision: i64,
    cells: &std::collections::BTreeMap<String, Value>,
) -> Result<sqlx::postgres::PgRow, ServiceError> {
    let id = table.id;
    if revision < 1 || cells.is_empty() {
        return Err(ServiceError::InvalidInput);
    }
    let values = values::values(table, cells)?;
    let assignments = table
        .fields
        .iter()
        .filter(|f| values.contains_key(&f.id.0.to_string()))
        .map(|f| {
            format!(
                ",{}=($3->>'{}')::{}",
                column(f.id),
                f.id.0,
                f.kind.sql_type()
            )
        })
        .collect::<String>();
    let query = format!(
        "UPDATE {} SET revision=revision+1{assignments} WHERE id=$1 AND revision=$2 RETURNING {} AS record",
        physical(id),
        projection(table)
    );
    let row = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(record.0)
        .bind(revision)
        .bind(serde_json::to_value(values).map_err(|_| ServiceError::InvalidInput)?)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
    Ok(row)
}
pub(crate) async fn apply_delete(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    record: RecordId,
    revision: i64,
) -> Result<(), ServiceError> {
    if revision < 1 {
        return Err(ServiceError::InvalidInput);
    }
    relationships::lock_record(tx, id, record).await?;
    relationships::restrict_delete(tx, id, record).await?;
    sqlx::query("DELETE FROM metadata.record_comments WHERE table_id=$1 AND record_id=$2")
        .bind(id.0)
        .bind(record.0)
        .execute(&mut **tx)
        .await?;
    let query = format!("DELETE FROM {} WHERE id=$1 AND revision=$2", physical(id));
    let affected = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(record.0)
        .bind(revision)
        .execute(&mut **tx)
        .await?
        .rows_affected();
    if affected != 1 {
        return Err(ServiceError::Conflict);
    }
    Ok(())
}
