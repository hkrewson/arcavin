use super::*;
use serde_json::{Value, json};
pub(super) fn kind(t: &str) -> Result<FieldKind, ServiceError> {
    Ok(match t {
        "uuid" => FieldKind::Uuid,
        "int2" | "int4" | "int8" | "numeric" => FieldKind::Decimal,
        "bool" => FieldKind::Checkbox,
        "text" | "varchar" | "bpchar" | "float4" | "float8" | "date" | "timestamp"
        | "timestamptz" | "time" | "timetz" | "json" | "jsonb" => FieldKind::Text,
        _ => return Err(ServiceError::InvalidInput),
    })
}
fn value(t: &str, v: &Option<String>) -> Result<Value, ServiceError> {
    let Some(v) = v else { return Ok(Value::Null) };
    if v.len() > 4096 || v.contains('\0') {
        return Err(ServiceError::InvalidInput);
    }
    Ok(match kind(t)? {
        FieldKind::Decimal => json!(values::decimal(v)?),
        FieldKind::Uuid => json!(
            Uuid::parse_str(v)
                .map_err(|_| ServiceError::InvalidInput)?
                .to_string()
        ),
        FieldKind::Checkbox => match v.as_str() {
            "t" => json!(true),
            "f" => json!(false),
            _ => return Err(ServiceError::InvalidInput),
        },
        _ => json!(v),
    })
}
pub(super) fn convert_row(
    columns: &[arcavin_agent_protocol::Column],
    row: &arcavin_agent_protocol::transfer::Row,
) -> Result<(Uuid, Value), ServiceError> {
    let pk = columns
        .iter()
        .find(|c| c.primary_key)
        .ok_or(ServiceError::InvalidInput)?;

    let raw = row
        .get(&pk.name)
        .and_then(|v| v.as_deref())
        .ok_or(ServiceError::InvalidInput)?;
    let key =
        arcavin_agent_protocol::source_key(&pk.data_type, raw).ok_or(ServiceError::InvalidInput)?;
    let mut converted = serde_json::Map::new();
    for c in columns {
        let raw = row.get(&c.name).ok_or(ServiceError::InvalidInput)?;
        if raw.is_none() && !c.nullable {
            return Err(ServiceError::InvalidInput);
        }
        converted.insert(c.name.clone(), value(&c.data_type, raw)?);
    }
    Ok((key, Value::Object(converted)))
}

pub(super) async fn stage(
    tx: &mut Transaction<'_, Postgres>,
    run: Uuid,
    id: TableId,
    output: Output,
    incremental: bool,
) -> Result<(), ServiceError> {
    let Output::Snapshot {
        schema,
        rows,
        unchanged,
        source_snapshot,
        captured_at,
    } = output
    else {
        return Err(ServiceError::InvalidInput);
    };
    let (expected,driver): (serde_json::Value,String) =
        sqlx::query_as("SELECT m.source_table,s.connector FROM metadata.mirrors m JOIN metadata.sources s ON s.id=m.source_id WHERE m.table_id=$1")
            .bind(id.0)
            .fetch_one(&mut **tx)
            .await?;
    let op = operation(
        tx,
        id,
        serde_json::from_value(expected).map_err(|_| ServiceError::Unavailable)?,
        incremental,
    )
    .await?;
    let output = Output::Snapshot {
        schema: schema.clone(),
        rows: rows.clone(),
        unchanged: unchanged.clone(),
        source_snapshot: source_snapshot.clone(),
        captured_at: captured_at.clone(),
    };
    let driver = serde_json::from_value(json!(driver)).map_err(|_| ServiceError::Unavailable)?;
    if !arcavin_agents::valid_for(driver, &op, &output)
        || serde_json::to_vec(&output)
            .map_err(|_| ServiceError::InvalidInput)?
            .len()
            > arcavin_agent_protocol::MAX_RESULT_BYTES
    {
        return Err(ServiceError::InvalidInput);
    }
    let previous: Option<Value> =
        sqlx::query_scalar("SELECT source_schema FROM metadata.mirrors WHERE table_id=$1")
            .bind(id.0)
            .fetch_one(&mut **tx)
            .await?;
    let schema_json = serde_json::to_value(&schema).map_err(|_| ServiceError::InvalidInput)?;
    if previous.is_some_and(|v| v != schema_json) {
        return Err(ServiceError::Conflict);
    }
    for c in &schema.columns {
        kind(&c.data_type)?;
    }
    for row in &rows {
        let (key, converted) = convert_row(&schema.columns, row)?;
        sqlx::query("INSERT INTO metadata.sync_staging(run_id,record_id,values,source_hash,source_bytes) VALUES($1,$2,$3,$4,$5)")
            .bind(run)
            .bind(key)
            .bind(converted).bind(arcavin_agent_protocol::row_hash(row)).bind(serde_json::to_vec(row).map_err(|_|ServiceError::InvalidInput)?.len() as i32)
            .execute(&mut **tx)
            .await?;
    }
    let captured = DateTime::parse_from_rfc3339(&captured_at)
        .map_err(|_| ServiceError::InvalidInput)?
        .with_timezone(&Utc);
    let same = unchanged.unwrap_or_default();
    sqlx::query("UPDATE metadata.sync_runs SET unchanged_ids=$6,state='staged',snapshot_schema=$2,source_snapshot=$3,captured_at=$4,record_count=$5 WHERE id=$1").bind(run).bind(schema_json).bind(source_snapshot).bind(captured).bind((rows.len()+same.len()) as i32).bind(&same).execute(&mut **tx).await?;
    Ok(())
}
pub(super) async fn publish(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    run: Uuid,
    id: TableId,
) -> Result<(), ServiceError> {
    let mut table =
        catalog::load_table(tx, actor, actor.workspace_id, id, Action::TableSchema).await?;
    let row = sqlx::query(
        "SELECT snapshot_schema,captured_at,unchanged_ids,transfer_plan IS NOT NULL AS transfer_run FROM metadata.sync_runs WHERE id=$1 AND state='staged'",
    )
    .bind(run)
    .fetch_one(&mut **tx)
    .await?;
    let mut same: Vec<Uuid> = row.try_get("unchanged_ids")?;
    let schema_json: Value = row.try_get("snapshot_schema")?;
    let schema: DiscoveredTable =
        serde_json::from_value(schema_json.clone()).map_err(|_| ServiceError::Unavailable)?;
    let captured: DateTime<Utc> = row.try_get("captured_at")?;
    let previous: Option<Value> =
        sqlx::query_scalar("SELECT source_schema FROM metadata.mirrors WHERE table_id=$1")
            .bind(id.0)
            .fetch_one(&mut **tx)
            .await?;
    if let Some(previous) = previous {
        if previous != schema_json {
            return Err(ServiceError::Conflict);
        }
    } else {
        provision(tx, &mut table, &schema).await?;
    }
    let fields = table
        .fields
        .iter()
        .filter(|f| f.source_column.is_some())
        .collect::<Vec<_>>();
    if fields.len() != schema.columns.len() {
        return Err(ServiceError::Conflict);
    }
    // Fresh staging and mirror IDs can both estimate one row. A nested loop
    // then rescans the entire mirror for each staged key before autoanalyze.
    if row.try_get::<bool, _>("transfer_run")? {
        sqlx::query("SET LOCAL enable_nestloop = off")
            .execute(&mut **tx)
            .await?;
    }
    let rows = sqlx::query(
        "SELECT s.record_id,s.values,s.source_hash,m.record_id IS NULL AS new_row,
        m.present AND m.source_hash=s.source_hash AS identical
        FROM metadata.sync_staging s LEFT JOIN metadata.mirror_records m
        ON m.table_id=$2 AND m.record_id=s.record_id WHERE s.run_id=$1 ORDER BY s.record_id",
    )
    .bind(run)
    .bind(id.0)
    .fetch_all(&mut **tx)
    .await?;
    let cols = fields.iter().map(|f| column(f.id)).collect::<Vec<_>>();
    // All SQL identifiers and JSON keys below are generated field UUIDs, never source names.
    let casts = fields
        .iter()
        .map(|f| format!("($2->>'{}')::{}", f.id.0, f.kind.sql_type()))
        .collect::<Vec<_>>();
    let assignments = cols
        .iter()
        .map(|c| format!("{c}=EXCLUDED.{c}"))
        .collect::<Vec<_>>();
    let query = format!(
        "INSERT INTO {} AS current(id,{}) VALUES($1,{}) ON CONFLICT(id) DO UPDATE SET {},revision=current.revision+1",
        physical(id),
        cols.join(","),
        casts.join(","),
        assignments.join(",")
    );
    let mut inserted = 0i32;
    let mut updated = 0i32;
    for row in rows {
        let key: Uuid = row.try_get("record_id")?;
        if row.try_get::<Option<bool>, _>("identical")? == Some(true) {
            same.push(key);
            continue;
        }
        if row.try_get::<bool, _>("new_row")? {
            inserted += 1
        } else {
            updated += 1
        }
        let data: Value = row.try_get("values")?;
        let mut mapped = serde_json::Map::new();
        for f in &fields {
            mapped.insert(
                f.id.0.to_string(),
                data.get(f.source_column.as_ref().ok_or(ServiceError::Unavailable)?)
                    .ok_or(ServiceError::Unavailable)?
                    .clone(),
            );
        }
        sqlx::query(sqlx::AssertSqlSafe(query.as_str()))
            .bind(key)
            .bind(Value::Object(mapped))
            .execute(&mut **tx)
            .await?;
        sqlx::query("INSERT INTO metadata.mirror_records(table_id,record_id,present,last_seen_run_id,last_seen_at,source_hash) VALUES($1,$2,true,$3,$4,$5)
        ON CONFLICT(table_id,record_id) DO UPDATE SET present=true,last_seen_run_id=$3,last_seen_at=$4,source_hash=$5,warehouse_hash=NULL")
        .bind(id.0).bind(key).bind(run).bind(captured).bind(row.try_get::<Option<String>,_>("source_hash")?).execute(&mut **tx).await?;
    }
    // Refresh lengths even for identical values on the first post-upgrade transfer.
    sqlx::query(
        "UPDATE metadata.mirror_records m SET source_bytes=s.source_bytes
      FROM metadata.sync_staging s WHERE m.table_id=$1 AND s.run_id=$2 AND m.record_id=s.record_id
      AND m.source_bytes IS DISTINCT FROM s.source_bytes",
    )
    .bind(id.0)
    .bind(run)
    .execute(&mut **tx)
    .await?;
    let digest = warehouse_digest(tx, id).await?;
    sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE metadata.mirror_records m SET warehouse_hash={digest} FROM {} w WHERE m.table_id=$1 AND m.record_id=w.id AND m.last_seen_run_id=$2",physical(id))))
    .bind(id.0).bind(run).execute(&mut **tx).await?;
    let touched=sqlx::query("UPDATE metadata.mirror_records SET last_seen_run_id=$2,last_seen_at=$3 WHERE table_id=$1 AND present AND record_id=ANY($4)")
      .bind(id.0).bind(run).bind(captured).bind(&same).execute(&mut **tx).await?.rows_affected();
    if touched != same.len() as u64 {
        return Err(ServiceError::Conflict);
    }
    let absent:Vec<Uuid>=sqlx::query_scalar("SELECT record_id FROM metadata.mirror_records m WHERE table_id=$1 AND present AND last_seen_run_id<>$2 ORDER BY record_id").bind(id.0).bind(run).fetch_all(&mut **tx).await?;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE {} SET revision=revision+1 WHERE id=ANY($1)",
        physical(id)
    )))
    .bind(&absent)
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "UPDATE metadata.mirror_records SET present=false WHERE table_id=$1 AND record_id=ANY($2)",
    )
    .bind(id.0)
    .bind(&absent)
    .execute(&mut **tx)
    .await?;
    sqlx::query("UPDATE metadata.mirrors SET published_run_id=$2,next_run_at=CASE WHEN pair_id IS NULL THEN COALESCE(next_run_at,now()+make_interval(mins=>interval_minutes)) END,published_at=now(),captured_at=$3,last_error=NULL WHERE table_id=$1").bind(id.0).bind(run).bind(captured).execute(&mut **tx).await?;
    sqlx::query("UPDATE metadata.sync_runs SET state='published',finished_at=now(),unchanged_ids='{}',inserted_count=$2,updated_count=$3,unchanged_count=$4,absent_count=$5 WHERE id=$1")
        .bind(run).bind(inserted).bind(updated).bind(same.len() as i32).bind(absent.len() as i32)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM metadata.sync_staging WHERE run_id=$1")
        .bind(run)
        .execute(&mut **tx)
        .await?;
    arcavin_metadata::event(
        tx,
        actor,
        "table.sync_published",
        id.0,
        json!({"run_id":run,"inserted":inserted,"updated":updated,"unchanged":same.len(),"absent":absent.len()}),
    )
    .await?;
    Ok(())
}
async fn column_mapping(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
) -> Result<Option<Vec<ImportColumn>>, ServiceError> {
    let mapping: Option<sqlx::types::Json<Vec<ImportColumn>>> =
        sqlx::query_scalar("SELECT column_mapping FROM metadata.mirrors WHERE table_id=$1")
            .bind(id.0)
            .fetch_one(&mut **tx)
            .await?;
    Ok(mapping.map(|m| m.0))
}
pub(super) async fn operation(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    table: TableRef,
    incremental: bool,
) -> Result<Operation, ServiceError> {
    let columns = column_mapping(tx, id)
        .await?
        .map(|mapping| mapping.into_iter().map(|m| m.source).collect());
    if !incremental {
        return Ok(Operation::Snapshot { table, columns });
    }
    let known:Vec<(Uuid,String)>=sqlx::query_as("SELECT record_id,source_hash FROM metadata.mirror_records WHERE table_id=$1 AND present AND source_hash IS NOT NULL ORDER BY record_id")
 .bind(id.0).fetch_all(&mut **tx).await?;
    Ok(Operation::Incremental {
        table,
        columns,
        known: known.into_iter().collect(),
    })
}
// Sort by immutable field ID so layout and label changes never cause conflicts.
pub(super) async fn warehouse_digest(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
) -> Result<String, ServiceError> {
    let fields:Vec<Uuid>=sqlx::query_scalar("SELECT id FROM metadata.catalog_fields WHERE table_id=$1 AND source_column IS NOT NULL ORDER BY id")
 .bind(id.0).fetch_all(&mut **tx).await?;
    let columns = fields
        .into_iter()
        .map(|f| format!("w.{}", column(FieldId(f))))
        .collect::<Vec<_>>()
        .join(",");
    Ok(format!(
        "sha256(convert_to(jsonb_build_array({columns})::text,'UTF8'))"
    ))
}
pub(super) async fn diverged(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
) -> Result<Option<Uuid>, ServiceError> {
    sqlx::query("SELECT id FROM metadata.catalog_tables WHERE id=$1 FOR UPDATE")
        .bind(id.0)
        .execute(&mut **tx)
        .await?;
    let digest = warehouse_digest(tx, id).await?;
    // Lock rows in ID order before checking source-owned values. Local annotations are excluded.
    let query = format!(
        "WITH owned AS MATERIALIZED (
 SELECT w.id,{digest} AS hash FROM {} w ORDER BY w.id FOR UPDATE
 ) SELECT COALESCE(w.id,m.record_id) FROM owned w FULL JOIN
 (SELECT record_id,warehouse_hash FROM metadata.mirror_records WHERE table_id=$1) m
 ON w.id=m.record_id WHERE w.id IS NULL OR m.record_id IS NULL OR
 (m.warehouse_hash IS NOT NULL AND m.warehouse_hash<>w.hash) ORDER BY 1 LIMIT 1",
        physical(id)
    );
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(query))
        .bind(id.0)
        .fetch_optional(&mut **tx)
        .await?)
}

pub(super) async fn provision(
    tx: &mut Transaction<'_, Postgres>,
    table: &mut ManagedTable,
    schema: &DiscoveredTable,
) -> Result<(), ServiceError> {
    let schema_json = serde_json::to_value(schema).map_err(|_| ServiceError::InvalidInput)?;
    let id = table.id;
    if table
        .fields
        .iter()
        .filter(|f| f.source_column.is_none())
        .count()
        + schema.columns.len()
        > 100
    {
        return Err(ServiceError::InvalidInput);
    }
    let mapping = column_mapping(tx, id).await?;
    for (index, c) in schema.columns.iter().enumerate() {
        if table
            .fields
            .iter()
            .any(|f| f.source_column.as_ref() == Some(&c.name))
        {
            continue;
        }
        let name = match &mapping {
            None => &c.name,
            Some(entries) => {
                &entries
                    .get(index)
                    .filter(|m| m.source == *c)
                    .ok_or(ServiceError::Conflict)?
                    .name
            }
        };
        // A source column colliding with a local label fails without changing either field.
        let field = FieldView {
            description: Default::default(),
            option_colors: vec![],
            default_value: None,
            validation: None,
            related: None,
            collaborators: Default::default(),
            read_only: false,
            id: FieldId::new(),
            name: validate_name(name)?,
            kind: kind(&c.data_type)?,
            options: vec![],
            version: 1,
            formula: None,
            source_column: Some(c.name.clone()),
        };
        sqlx::query("INSERT INTO metadata.catalog_fields(id,table_id,name,kind,options,position,source_column) VALUES($1,$2,$3,$4,$5,$6,$7)").bind(field.id.0).bind(id.0).bind(&field.name).bind(field.kind.as_str()).bind(&field.options).bind(table.fields.len() as i32).bind(&c.name).execute(&mut **tx).await?;
        sqlx::query("SELECT metadata.provision_managed_field($1)")
            .bind(field.id.0)
            .execute(&mut **tx)
            .await?;
        table.fields.push(field);
    }
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut **tx)
        .await?;
    sqlx::query("UPDATE metadata.mirrors SET source_schema=$2 WHERE table_id=$1")
        .bind(id.0)
        .bind(schema_json)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mapping_is_exact_and_fails_closed() {
        assert_eq!(
            value("numeric", &Some("9007199254740993.1200".into())).unwrap(),
            json!("9007199254740993.12")
        );
        assert!(value("numeric", &Some("1e20".into())).is_err());
        assert_eq!(value("bool", &Some("f".into())).unwrap(), json!(false));
        assert!(kind("bytea").is_err());
        assert_eq!(value("text", &None).unwrap(), Value::Null);
    }
}
