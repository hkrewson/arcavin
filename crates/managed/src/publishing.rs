//! Warehouse mapping validation and read-only comparisons.
mod preview;
use crate::*;
use arcavin_agent_protocol::DestinationOffer;
pub use preview::*;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use utoipa::ToSchema;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ColumnOwner {
    Match,
    InsertOnly,
    Warehouse,
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum NullPolicy {
    Reject,
    Clear,
    Preserve,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PublishField {
    // A null field ID selects the warehouse record UUID for a match key.
    pub field_id: Option<FieldId>,
    pub column: String,
    pub target_type: String,
    pub owner: ColumnOwner,
    pub nulls: NullPolicy,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PublishMapping {
    pub destination_version: i64,
    pub table_id: TableId,
    pub table_version: i64,
    pub insert: bool,
    pub update: bool,
    pub fields: Vec<PublishField>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveMapping {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub definition: Option<PublishMapping>,
    pub remove: bool,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct MappingView {
    pub version: i64,
    pub definition: Option<PublishMapping>,
    pub checked_rows: i64,
}
fn authorize(a: &Actor, ws: WorkspaceId) -> Result<(), ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceManage)?;
    if !Action::ALL.iter().all(|s| a.scopes.contains(s)) {
        return Err(ServiceError::Forbidden);
    }
    Ok(())
}
pub async fn get_mapping(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<MappingView, ServiceError> {
    let mut tx = pool.begin().await?;
    authorize(&arcavin_metadata::locked_actor(&mut tx, a).await?, ws)?;
    let row=sqlx::query("SELECT m.version,m.definition,m.checked_rows FROM metadata.destinations d LEFT JOIN metadata.publish_mappings m ON m.destination_id=d.id AND m.workspace_id=d.workspace_id AND m.active WHERE d.workspace_id=$1 AND d.id=$2")
 .bind(ws.0).bind(id).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
    Ok(MappingView {
        version: row
            .try_get::<Option<i64>, _>("version")?
            .unwrap_or_default(),
        definition: row
            .try_get::<Option<sqlx::types::Json<PublishMapping>>, _>("definition")?
            .map(|v| v.0),
        checked_rows: row
            .try_get::<Option<i64>, _>("checked_rows")?
            .unwrap_or_default(),
    })
}

// Only identifiers generated from field UUIDs and fixed SQL fragments are used.
fn converted(kind: FieldKind, target: &str, name: &str) -> Result<String, ServiceError> {
    use FieldKind::*;
    if kind.numeric() {
        let bounds = match target {
            "int2" => Some(("-32768", "32767", "smallint")),
            "int4" => Some(("-2147483648", "2147483647", "integer")),
            "int8" => Some(("-9223372036854775808", "9223372036854775807", "bigint")),
            "numeric" => return Ok(name.into()),
            _ => None,
        };
        if let Some((lo, hi, ty)) = bounds {
            return Ok(format!(
                "CASE WHEN {name}=trunc({name}) AND {name} BETWEEN {lo} AND {hi} THEN {name}::{ty} END"
            ));
        }
    }
    match (kind, target) {
        (Uuid, "uuid") | (Checkbox, "bool") | (Date, "date") => Ok(name.into()),
        (Text | SingleSelect | Uuid | Checkbox | Decimal | Rating | Currency | Percent, "text") => {
            Ok(format!("{name}::text"))
        }
        (Date, "text") => Ok(format!("to_char({name},'YYYY-MM-DD')")),
        _ => Err(ServiceError::InvalidInput),
    }
}

async fn validate(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    offer: &DestinationOffer,
    m: &PublishMapping,
) -> Result<(i64, Vec<String>, String), ServiceError> {
    let mut expressions = vec![];
    let invalid = ServiceError::InvalidInput;
    if m.fields.len() < 2
        || m.fields.len() > 64
        || !(m.insert || m.update)
        || offer.columns.iter().filter(|c| c.primary_key).count() != 1
    {
        return Err(invalid);
    }
    let mut seen = HashSet::new();
    let mut key = None;
    let mut checks = Vec::new();
    let mut writes = false;
    for f in &m.fields {
        let c = offer
            .columns
            .iter()
            .find(|c| c.name == f.column)
            .ok_or(ServiceError::InvalidInput)?;
        if !seen.insert(&f.column)
            || c.generated
            || c.data_type != f.target_type
            || c.primary_key != (f.owner == ColumnOwner::Match)
            || (f.owner == ColumnOwner::InsertOnly && !m.insert)
            || (f.owner == ColumnOwner::Warehouse && !m.update)
            || (f.nulls == NullPolicy::Clear && !c.nullable)
            || (f.nulls == NullPolicy::Preserve
                && (f.owner != ColumnOwner::Warehouse
                    || (m.insert && !c.nullable && !c.has_default)))
        {
            return Err(invalid);
        }
        let (name, kind) = if let Some(id) = f.field_id {
            let field = table
                .fields
                .iter()
                .find(|v| v.id == id)
                .ok_or(ServiceError::InvalidInput)?;
            (column(id), field.kind)
        } else if c.primary_key {
            ("id".to_string(), FieldKind::Uuid)
        } else {
            return Err(invalid);
        };
        let expr = converted(kind, &c.data_type, &name)?;
        if c.primary_key {
            if f.nulls != NullPolicy::Reject
                || !matches!(
                    c.data_type.as_str(),
                    "uuid" | "text" | "int2" | "int4" | "int8"
                )
                || (kind.numeric() && c.data_type == "text")
            {
                return Err(invalid);
            }
            key = Some(expr.clone());
        } else if f.owner == ColumnOwner::Warehouse {
            writes = true
        }
        expressions.push(match c.data_type.as_str() {
            "numeric" => format!("trim_scale({expr})::text"),
            "date" => format!("to_char({expr},'YYYY-MM-DD')"),
            _ => format!("({expr})::text"),
        });
        checks.push(if f.nulls == NullPolicy::Reject {
            format!("({expr}) IS NULL")
        } else {
            format!("({name} IS NOT NULL AND ({expr}) IS NULL)")
        });
    }
    if m.update && !writes
        || m.insert
            && offer
                .columns
                .iter()
                .any(|c| !c.generated && !c.has_default && !c.nullable && !seen.contains(&c.name))
    {
        return Err(invalid);
    }
    let key = key.ok_or(ServiceError::InvalidInput)?;
    let filter = if table.mirror.is_some() {
        format!(
            "WHERE id IN (SELECT record_id FROM metadata.mirror_records WHERE table_id='{}'::uuid AND present)",
            table.id.0
        )
    } else {
        String::new()
    };
    let sql = format!(
        "SELECT count(*),count(DISTINCT ({key})),count(*) FILTER(WHERE {}) FROM {} {filter}",
        checks.join(" OR "),
        physical(table.id)
    );
    let (total, distinct, bad) = sqlx::query_as::<_, (i64, i64, i64)>(sqlx::AssertSqlSafe(sql))
        .fetch_one(&mut **tx)
        .await?;
    if total != distinct || bad != 0 {
        return Err(invalid);
    }
    Ok((total, expressions, filter))
}

pub async fn save_mapping(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: SaveMapping,
) -> Result<MappingView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "publish.mapping",
        &(ws, id, &input),
    )
    .await?;
    authorize(&cmd.actor, ws)?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    if input.remove != input.definition.is_none() {
        return Err(ServiceError::InvalidInput);
    }
    let d=sqlx::query("SELECT d.*,COALESCE(a.last_seen_at>now()-interval '60 seconds' AND a.revoked_at IS NULL AND a.enrolled_at IS NOT NULL,false) online FROM metadata.destinations d JOIN metadata.agents a ON a.id=d.agent_id WHERE d.workspace_id=$1 AND d.id=$2 FOR UPDATE OF d").bind(ws.0).bind(id).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::NotFound)?;
    let version: Option<i64> = sqlx::query_scalar(
        "SELECT version FROM metadata.publish_mappings WHERE destination_id=$1 AND active",
    )
    .bind(id)
    .fetch_optional(&mut *cmd.tx)
    .await?;
    if version.unwrap_or_default() != input.expected_version || (input.remove && version.is_none())
    {
        return Err(ServiceError::Conflict);
    }
    let (digest, checked_rows) = if let Some(m) = &input.definition {
        let offer = d
            .try_get::<sqlx::types::Json<DestinationOffer>, _>("offer")?
            .0;
        if m.destination_version != d.try_get::<i64, _>("version")? {
            return Err(ServiceError::Conflict);
        }
        if !d.try_get::<bool, _>("online")?
            || !d.try_get::<bool, _>("advertised")?
            || !offer.verified
            || (m.insert && !d.try_get::<bool, _>("allow_insert")?)
            || (m.update && !d.try_get::<bool, _>("allow_update")?)
        {
            return Err(ServiceError::Forbidden);
        }
        let table = load_table(&mut cmd.tx, &cmd.actor, ws, m.table_id, Action::TableRead).await?;
        if table.version != m.table_version || offer.relation_digest.is_none() {
            return Err(ServiceError::Conflict);
        }
        let (n, _, _) = validate(&mut cmd.tx, &table, &offer, m).await?;
        (offer.relation_digest, n)
    } else {
        (None, 0)
    };
    sqlx::query(
        "UPDATE metadata.publish_mappings SET active=false WHERE destination_id=$1 AND active",
    )
    .bind(id)
    .execute(&mut *cmd.tx)
    .await?;
    let result = MappingView {
        version: input.expected_version + 1,
        definition: input.definition,
        checked_rows,
    };
    let saved=sqlx::query("INSERT INTO metadata.publish_mappings(destination_id,workspace_id,version,relation_digest,definition,checked_rows) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING")
 .bind(id).bind(ws.0).bind(result.version).bind(digest).bind(result.definition.as_ref().map(sqlx::types::Json)).bind(checked_rows).execute(&mut *cmd.tx).await?;
    if saved.rows_affected() != 1 {
        return Err(ServiceError::Conflict);
    }
    cmd.finish(
        result,
        "destination.mapping",
        id,
        json!({"version":input.expected_version+1,"removed":input.remove}),
    )
    .await
}
