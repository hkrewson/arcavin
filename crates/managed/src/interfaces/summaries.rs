//! Aggregate the authorized saved view, independent of the browsing cursor.
use super::*;
use arcavin_formula::DecimalStats;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SummaryKind {
    Count,
    Sum,
    Average,
    Minimum,
    Maximum,
    Bars,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SummaryBlock {
    kind: SummaryKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) field: Option<Uuid>,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SummaryQuery {
    publication: Option<PublicationRef>,
    expected_version: i64,
    #[serde(default)]
    filters: Vec<layout::LinkedFilter>,
    blocks: Vec<SummaryBlock>,
}
#[derive(Serialize, ToSchema)]
pub struct SummaryBar {
    label: Option<String>,
    count: i64,
}
#[derive(Serialize, ToSchema, Default)]
pub struct SummaryResult {
    /// Values are evaluated in this snapshot even while the formula cache catches up.
    #[serde(skip_serializing_if = "Option::is_none")]
    calculation_pending: Option<bool>,
    value: Option<String>,
    records: i64,
    included: i64,
    errors: i64,
    overflow: bool,
    bars: Vec<SummaryBar>,
    other: i64,
}

pub(super) fn validate_blocks(
    blocks: &[SummaryBlock],
    table: &ManagedTable,
    visible: &HashSet<Uuid>,
) -> Result<(), ServiceError> {
    if blocks.len() > 8 {
        return Err(ServiceError::InvalidInput);
    }
    for block in blocks {
        let kind = block
            .field
            .filter(|id| visible.contains(id))
            .and_then(|id| table.fields.iter().find(|f| f.id.0 == id))
            .map(|f| f.kind);
        let valid = match block.kind {
            SummaryKind::Count => block.field.is_none(),
            SummaryKind::Bars => matches!(
                kind,
                Some(
                    FieldKind::Text
                        | FieldKind::Date
                        | FieldKind::SingleSelect
                        | FieldKind::Checkbox
                        | FieldKind::Rating
                )
            ),
            _ => kind.is_some_and(|k| k.numeric() || k == FieldKind::Formula),
        };
        if !valid {
            return Err(ServiceError::InvalidInput);
        }
    }
    Ok(())
}

#[derive(Default)]
struct Indicator {
    stats: DecimalStats,
    included: i64,
    errors: i64,
}

// Reuse record calculation and redaction, including uncached formula revisions.
// Keyset batches avoid ranking all records again for every page.
async fn indicators(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    plan: &layout::Plan,
    metrics: &mut BTreeMap<String, Indicator>,
) -> Result<(), ServiceError> {
    let query = format!(
        "SELECT {} AS record FROM {} WHERE $1::jsonb IS NOT NULL AND ({}) AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 128",
        records::projection(table),
        physical(table.id),
        plan.predicate
    );
    let mut cursor: Option<Uuid> = None;
    loop {
        let mut rows = sqlx::query(sqlx::AssertSqlSafe(query.as_str()))
            .bind(&plan.params)
            .bind(cursor)
            .fetch_all(&mut **tx)
            .await?
            .into_iter()
            .map(records::decode)
            .collect::<Result<Vec<_>, _>>()?;
        if rows.is_empty() {
            break;
        }
        jobs::calculate_or_cached(tx, table, &mut rows).await?;
        for row in &rows {
            for (key, metric) in metrics.iter_mut() {
                if row.formula_errors.contains_key(key) {
                    metric.errors += 1;
                } else if let Some(value) = row.values.get(key).and_then(|v| v.as_str()) {
                    if metric.stats.push(value).is_err() {
                        metric.errors += 1;
                    } else {
                        metric.included += 1;
                    }
                }
            }
        }
        if rows.len() < 128 {
            break;
        }
        cursor = rows.last().map(|r| r.id.0);
    }
    Ok(())
}
pub async fn summaries(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: SummaryQuery,
) -> Result<Vec<SummaryResult>, ServiceError> {
    if input.blocks.is_empty() {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    let (table, visible, mut plan, version) = projection(&mut tx, &actor, ws, view).await?;
    if version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    plan.narrow(&table, &dashboard::hidden(&table, &visible), &input.filters)?;
    validate_blocks(&input.blocks, &table, &visible)?;
    if let Some(release) = input.publication {
        let layout = release
            .resolve(&mut tx, &actor, view, &table, &visible)
            .await?;
        ensure_same(&layout.summaries, &input.blocks)?;
    }
    calculate(&mut tx, &table, &plan, input.blocks).await
}

pub(super) async fn calculate(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    plan: &layout::Plan,
    blocks: Vec<SummaryBlock>,
) -> Result<Vec<SummaryResult>, ServiceError> {
    use SummaryKind::*;
    if blocks.is_empty() {
        return Ok(Vec::new());
    }
    let from = format!(
        "FROM {} WHERE $1::jsonb IS NOT NULL AND ({})",
        physical(table.id),
        plan.predicate
    );
    let records: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) {from}")))
        .bind(&plan.params)
        .fetch_one(&mut **tx)
        .await?;
    let mut metrics = BTreeMap::new();
    for id in blocks.iter().filter_map(|b| b.field) {
        if table
            .fields
            .iter()
            .any(|f| f.id.0 == id && f.kind == FieldKind::Formula)
        {
            metrics.insert(id.to_string(), Indicator::default());
        }
    }
    let calculation_pending = if metrics.is_empty() {
        None
    } else {
        indicators(tx, table, plan, &mut metrics).await?;
        Some(
            sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT FROM metadata.calculation_jobs
            WHERE table_id=$1 AND generation<>completed_generation)",
            )
            .bind(table.id.0)
            .fetch_one(&mut **tx)
            .await?,
        )
    };
    let mut results = Vec::new();
    for block in blocks {
        let mut out = SummaryResult {
            records,
            included: records,
            ..Default::default()
        };
        if let Some(id) = block.field {
            let col = column(FieldId(id));
            if block.kind == Bars {
                let query = format!(
                    "SELECT {col}::text AS label,count(*) AS n {from} GROUP BY 1 ORDER BY n DESC,label NULLS LAST LIMIT 10"
                );
                let rows: Vec<(Option<String>, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(query))
                    .bind(&plan.params)
                    .fetch_all(&mut **tx)
                    .await?;
                out.other = records;
                for (label, count) in rows {
                    out.other -= count;
                    out.bars.push(SummaryBar { label, count });
                }
            } else if let Some(metric) = metrics.get(&id.to_string()) {
                out.calculation_pending = calculation_pending;
                out.included = metric.included;
                out.errors = metric.errors;
                let value = match block.kind {
                    Sum => metric.stats.sum(),
                    Average => metric.stats.average(),
                    Minimum => metric.stats.min(),
                    Maximum => metric.stats.max(),
                    _ => return Err(ServiceError::InvalidInput),
                };
                out.overflow = value.is_err();
                out.value = value.unwrap_or_default();
            } else {
                let op = match block.kind {
                    Sum => "sum",
                    Average => "avg",
                    Minimum => "min",
                    Maximum => "max",
                    _ => return Err(ServiceError::InvalidInput),
                };
                let query = format!(
                    "SELECT count({col}),trim_scale(round({op}({col}::numeric),18))::text {from}"
                );
                (out.included, out.value) = sqlx::query_as(sqlx::AssertSqlSafe(query))
                    .bind(&plan.params)
                    .fetch_one(&mut **tx)
                    .await?;
            }
        } else {
            out.value = Some(records.to_string());
        }
        results.push(out);
    }
    Ok(results)
}
