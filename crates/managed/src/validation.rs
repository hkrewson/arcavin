use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use utoipa::ToSchema;

#[derive(Clone, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FieldRules {
    pub required: bool,
    pub unique: bool,
    pub minimum: Option<String>,
    pub maximum: Option<String>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ValidationInput {
    pub expected_version: i64,
    pub rules: FieldRules,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveValidation {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub rules: FieldRules,
}
#[derive(Serialize, ToSchema)]
pub struct ValidationReport {
    total: i64,
    pub(crate) invalid: i64,
    missing: i64,
    duplicates: i64,
    outside: i64,
    examples: Vec<Uuid>,
}

pub(crate) async fn inspect(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    field: FieldId,
    version: i64,
    rules: &FieldRules,
) -> Result<ValidationReport, ServiceError> {
    if version != table.version {
        return Err(ServiceError::Conflict);
    }
    let f = table
        .fields
        .iter()
        .find(|f| f.id == field)
        .ok_or(ServiceError::NotFound)?;
    if f.read_only || f.source_column.is_some() || f.kind.related() || f.kind == FieldKind::Formula
    {
        return Err(ServiceError::Forbidden);
    }
    if (table.mirror.is_some() && rules.required)
        || (rules.unique
            && matches!(
                f.kind,
                FieldKind::MultiSelect | FieldKind::Attachment | FieldKind::Checkbox
            ))
    {
        return Err(ServiceError::InvalidInput);
    }
    let ty = if f.kind.numeric() {
        "numeric"
    } else if f.kind == FieldKind::Date {
        "date"
    } else {
        "text"
    };
    for bound in [&rules.minimum, &rules.maximum].into_iter().flatten() {
        if ty == "text" || bound.len() > 100 {
            return Err(ServiceError::InvalidInput);
        }
        values::validate(f, &Value::String(bound.clone()))?;
    }
    if let (Some(min), Some(max)) = (&rules.minimum, &rules.maximum) {
        let sql = format!("SELECT $1::text::{ty} <= $2::text::{ty}");
        if !sqlx::query_scalar::<_, bool>(sqlx::AssertSqlSafe(sql))
            .bind(min)
            .bind(max)
            .fetch_one(&mut **tx)
            .await?
        {
            return Err(ServiceError::InvalidInput);
        }
    }
    if let Some(value) = &f.default_value {
        defaults::compatible(tx, f, rules, value).await?;
    }
    let missing = if !rules.required {
        "false"
    } else if f.kind == FieldKind::Text {
        "v IS NULL OR v !~ '[^[:space:]]'"
    } else {
        "v IS NULL"
    };
    let duplicate = if rules.unique {
        "v IS NOT NULL AND count(*) OVER (PARTITION BY v)>1"
    } else {
        "false"
    };
    let outside = if ty == "text" {
        "false".to_string()
    } else {
        format!("v < $1::text::{ty} OR v > $2::text::{ty}")
    };
    let sql=format!("WITH checks AS (SELECT id,({missing}) AS missing,({duplicate}) AS duplicate,({outside}) AS outside FROM (SELECT id,{} AS v FROM {}) src),
        violations AS MATERIALIZED (SELECT *, missing OR duplicate OR outside AS bad FROM checks)
        SELECT count(*) AS total,count(*) FILTER(WHERE bad) AS invalid,
        count(*) FILTER(WHERE missing) AS missing,count(*) FILTER(WHERE duplicate) AS duplicates,
        count(*) FILTER(WHERE outside) AS outside,
        ARRAY(SELECT id FROM violations WHERE bad ORDER BY id LIMIT 10) AS examples FROM violations",column(field),physical(table.id));
    let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
    if ty != "text" {
        query = query.bind(&rules.minimum).bind(&rules.maximum)
    }
    let r = query.fetch_one(&mut **tx).await?;
    Ok(ValidationReport {
        total: r.try_get("total")?,
        invalid: r.try_get("invalid")?,
        missing: r.try_get("missing")?,
        duplicates: r.try_get("duplicates")?,
        outside: r.try_get("outside")?,
        examples: r.try_get("examples")?,
    })
}

pub async fn preview_validation(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    field: FieldId,
    input: ValidationInput,
) -> Result<ValidationReport, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    let table = catalog::load_table(&mut tx, &actor, ws, id, Action::TableSchema).await?;
    inspect(&mut tx, &table, field, input.expected_version, &input.rules).await
}

pub async fn save_validation(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    field: FieldId,
    input: SaveValidation,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "field.validation",
        &(ws, id, field, &input),
    )
    .await?;
    let mut table =
        catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if let Some(done) = cmd.replay().await? {
        return Ok(done);
    }
    let check = inspect(
        &mut cmd.tx,
        &table,
        field,
        input.expected_version,
        &input.rules,
    )
    .await?;
    if check.invalid > 0 {
        return Err(ServiceError::Conflict);
    }
    let f = table
        .fields
        .iter_mut()
        .find(|f| f.id == field)
        .ok_or(ServiceError::NotFound)?;
    let rules = (input.rules != FieldRules::default()).then_some(input.rules);
    sqlx::query("SELECT metadata.set_field_validation($1,$2)")
        .bind(field.0)
        .bind(rules.as_ref().map(sqlx::types::Json))
        .execute(&mut *cmd.tx)
        .await?;
    f.validation = rules.clone();
    f.version += 1;
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    table.version += 1;
    cmd.finish(
        table,
        "field.validation",
        field.0,
        json!({"table_id":id,"rules":rules}),
    )
    .await
}
