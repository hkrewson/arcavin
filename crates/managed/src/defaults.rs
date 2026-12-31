use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveDefault {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub value: Value,
}

// A constant cannot supply distinct values on successive inserts.
pub(crate) async fn compatible(
    tx: &mut Transaction<'_, Postgres>,
    field: &FieldView,
    rules: &FieldRules,
    value: &Value,
) -> Result<(), ServiceError> {
    if rules.unique || (rules.required && value.as_str().is_some_and(|s| s.trim().is_empty())) {
        return Err(ServiceError::InvalidInput);
    }
    if rules.minimum.is_some() || rules.maximum.is_some() {
        let ty = if field.kind == FieldKind::Date {
            "date"
        } else {
            "numeric"
        };
        let query = format!(
            "SELECT ($2::text IS NULL OR $1::text::{ty} >= $2::text::{ty}) AND ($3::text IS NULL OR $1::text::{ty} <= $3::text::{ty})"
        );
        if !sqlx::query_scalar::<_, bool>(sqlx::AssertSqlSafe(query))
            .bind(value.as_str())
            .bind(&rules.minimum)
            .bind(&rules.maximum)
            .fetch_one(&mut **tx)
            .await?
        {
            return Err(ServiceError::InvalidInput);
        }
    }
    Ok(())
}

pub async fn save_default(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    field: FieldId,
    input: SaveDefault,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "field.default",
        &(ws, id, field, &input),
    )
    .await?;
    let mut table =
        catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    let f = table
        .fields
        .iter_mut()
        .find(|f| f.id == field)
        .ok_or(ServiceError::NotFound)?;
    if table.mirror.is_some()
        || f.read_only
        || f.source_column.is_some()
        || f.kind.related()
        || matches!(f.kind, FieldKind::Formula | FieldKind::Attachment)
    {
        return Err(ServiceError::Forbidden);
    }
    if let Some(done) = cmd.replay().await? {
        return Ok(done);
    }
    if input.expected_version != table.version {
        return Err(ServiceError::Conflict);
    }
    let value = if input.value.is_null() {
        None
    } else {
        let v = values::validate(f, &input.value)?;
        if let Some(rules) = &f.validation {
            compatible(&mut cmd.tx, f, rules, &v).await?
        }
        Some(v)
    };
    sqlx::query("UPDATE metadata.catalog_fields SET default_value=$1,version=version+1 WHERE table_id=$2 AND id=$3").bind(&value).bind(id.0).bind(field.0).execute(&mut *cmd.tx).await?;
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    let enabled = value.is_some();
    f.default_value = value;
    f.version += 1;
    table.version += 1;
    cmd.finish(
        table,
        "field.default",
        field.0,
        json!({"table_id":id,"enabled":enabled}),
    )
    .await
}
