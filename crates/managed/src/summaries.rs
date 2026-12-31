// Aggregate the authorized stored columns in the same snapshot as the view page.
// Formula freshness and related values are resolved separately for individual rows.
use crate::*;
use serde::Serialize;
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct ViewSummaries {
    pub records: i64,
    pub fields: Vec<FieldSummary>,
}

#[derive(Serialize, ToSchema)]
pub struct FieldSummary {
    pub field: Uuid,
    pub filled: i64,
    pub checked: Option<i64>,
    pub sum: Option<String>,
    pub average: Option<String>,
    pub minimum: Option<String>,
    pub maximum: Option<String>,
}

impl layout::Plan {
    pub(crate) async fn summaries(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        hidden: &[Uuid],
    ) -> Result<ViewSummaries, ServiceError> {
        let mut columns = vec!["count(*)".to_owned()];
        let mut positions = Vec::new();
        for f in &table.fields {
            if f.kind.related() || f.kind == FieldKind::Formula || hidden.contains(&f.id.0) {
                continue;
            }
            let c = column(f.id);
            positions.push((f, columns.len()));
            columns.push(format!("count({c})"));
            if f.kind.numeric() {
                columns.extend(numeric_columns(&c));
            } else if f.kind == FieldKind::Checkbox {
                columns.push(format!("count(*) FILTER (WHERE {c})"));
            }
        }
        let sql = format!(
            "SELECT {} FROM {} WHERE $1::jsonb IS NOT NULL AND ({})",
            columns.join(","),
            physical(table.id),
            self.predicate
        );
        let row = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(&self.params)
            .fetch_one(&mut **tx)
            .await?;
        let mut fields = Vec::with_capacity(positions.len());
        for (f, i) in positions {
            let mut result = FieldSummary {
                field: f.id.0,
                filled: row.try_get(i)?,
                checked: None,
                sum: None,
                average: None,
                minimum: None,
                maximum: None,
            };
            if f.kind.numeric() {
                result.sum = row.try_get(i + 1)?;
                result.average = row.try_get(i + 2)?;
                result.minimum = row.try_get(i + 3)?;
                result.maximum = row.try_get(i + 4)?;
            } else if f.kind == FieldKind::Checkbox {
                result.checked = Some(row.try_get(i + 1)?);
            }
            fields.push(result);
        }
        Ok(ViewSummaries {
            records: row.try_get(0)?,
            fields,
        })
    }
}

// Keep fractional digits even for large whole numbers. Transmit decimal strings.
fn numeric_columns(c: &str) -> [String; 4] {
    [
        format!("trim_scale(sum({c}))::text"),
        format!("trim_scale(round(avg({c} * 1.000000000000000000),18))::text"),
        format!("trim_scale(min({c}))::text"),
        format!("trim_scale(max({c}))::text"),
    ]
}

#[derive(Serialize, ToSchema)]
pub struct ReportMirror {
    pub name: String,
    pub parent: bool,
    pub captured_at: Option<chrono::DateTime<chrono::Utc>>,
    pub published_at: Option<chrono::DateTime<chrono::Utc>>,
}

// Only the selected, authorized relationship contributes. Do not enumerate
// other edges, expose connection metadata or follow a pending capture.
async fn report_mirrors(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    parent: Option<&relationships::Relationship>,
) -> Result<(Vec<ReportMirror>, Option<bool>), ServiceError> {
    let mut paired_publication = None;
    let mut mirrors = Vec::new();
    if let Some(mirror) = &table.mirror {
        mirrors.push(ReportMirror {
            name: table.name.clone(),
            parent: false,
            captured_at: mirror.captured_at,
            published_at: mirror.published_at,
        });
    }
    if let Some(edge) = parent
        && edge.parent_table != table.id
    {
        let row = sqlx::query(
            "SELECT t.name,m.captured_at,m.published_at,
             CASE WHEN p.id IS NOT NULL THEN EXISTS(
               SELECT FROM metadata.pair_runs b
               JOIN metadata.sync_runs parent ON parent.pair_run_id=b.id AND parent.id=m.published_run_id
               JOIN metadata.sync_runs child ON child.pair_run_id=b.id AND child.id=c.published_run_id
               WHERE b.pair_id=p.id AND parent.table_id=m.table_id AND child.table_id=c.table_id
             ) END AS paired_publication
             FROM metadata.mirrors m
             JOIN metadata.catalog_tables t ON t.id=m.table_id AND t.workspace_id=m.workspace_id
             LEFT JOIN metadata.mirrors c ON c.table_id=$3 AND c.workspace_id=m.workspace_id
             LEFT JOIN metadata.mirror_pairs p ON p.id=m.pair_id AND p.id=c.pair_id AND p.relationship_id=$4
             WHERE m.workspace_id=$1 AND m.table_id=$2",
        )
        .bind(table.workspace_id.0)
        .bind(edge.parent_table.0).bind(table.id.0).bind(edge.id)
        .fetch_optional(&mut **tx)
        .await?;
        if let Some(row) = row {
            paired_publication = row.try_get("paired_publication")?;
            mirrors.push(ReportMirror {
                name: row.try_get("name")?,
                parent: true,
                captured_at: row.try_get("captured_at")?,
                published_at: row.try_get("published_at")?,
            });
        }
    }
    Ok((mirrors, paired_publication))
}

#[derive(Serialize, ToSchema)]
pub struct GroupedMeasures {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mirrors: Vec<ReportMirror>,
    /// Present only for the authorized pair. False until its first shared publication.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paired_publication: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub series: Option<TimeSeries>,
    pub group_by: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_relationship: Option<Uuid>,
    pub measure: Option<Uuid>,
    pub truncated: bool,
    pub groups: Vec<MeasureGroup>,
}

#[derive(Serialize, ToSchema)]
pub struct MeasureGroup {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drill: Option<String>,
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_record: Option<Uuid>,
    pub records: i64,
    pub values: Option<FieldSummary>,
    pub range: Option<String>,
}

impl layout::Plan {
    pub(crate) async fn grouped(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        group_by: Uuid,
        measure: Option<Uuid>,
        parent: Option<&relationships::Relationship>,
        series: Option<TimeSeries>,
    ) -> Result<GroupedMeasures, ServiceError> {
        const LIMIT: usize = 100;
        let resolve = |id| {
            table
                .fields
                .iter()
                .find(|f| f.id.0 == id)
                .ok_or(ServiceError::Forbidden)
        };
        if let Some(s) = &series {
            if parent.is_some() || !matches!(resolve(group_by)?.kind, FieldKind::Date) {
                return Err(ServiceError::InvalidInput);
            }
            s.validate(tx).await?;
        }
        let (source, key, by, order) = if let Some(r) = parent {
            (
                report_parents::source(r, &self.predicate, group_by),
                "report_label".to_owned(),
                "report_id,report_label".to_owned(),
                "report_label ASC NULLS LAST,report_id".to_owned(),
            )
        } else {
            let field = resolve(group_by)?;
            if !report_parents::scalar(field.kind) {
                return Err(ServiceError::InvalidInput);
            }
            let key = column(field.id);
            (
                format!(
                    "{} WHERE $1::jsonb IS NOT NULL AND ({})",
                    physical(table.id),
                    self.predicate
                ),
                key.clone(),
                key.clone(),
                key,
            )
        };
        // Keep the text projection from shadowing the native key in ORDER BY.
        let mut columns = vec![format!("{key}::text AS display_key"), "count(*)".into()];
        if let Some(id) = measure {
            let value = resolve(id)?;
            if !value.kind.numeric() {
                return Err(ServiceError::InvalidInput);
            }
            let c = column(value.id);
            columns.push(format!("count({c})"));
            columns.extend(numeric_columns(&c));
            columns.push(format!("trim_scale(max({c}) - min({c}))::text"));
        }
        if parent.is_some() {
            columns.push("report_id".to_owned());
        }
        let sql = if let Some(s) = &series {
            s.sql(&source, &key, &columns)
        } else {
            format!(
                "SELECT {} FROM {source} GROUP BY {by} ORDER BY count(*) DESC, {order} ASC NULLS LAST LIMIT {}",
                columns.join(","),
                LIMIT + 1
            )
        };
        let mut query = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(&self.params);
        if let Some(s) = &series {
            query = query.bind(&s.time_zone).bind(s.periods as i32);
        }
        let rows = query.fetch_all(&mut **tx).await?;
        let mut groups = Vec::new();
        for row in rows.iter().take(LIMIT) {
            let records: i64 = row.try_get(1)?;
            let (values, range) = if let Some(id) = measure.filter(|_| records > 0) {
                (
                    Some(FieldSummary {
                        field: id,
                        filled: row.try_get(2)?,
                        checked: None,
                        sum: row.try_get(3)?,
                        average: row.try_get(4)?,
                        minimum: row.try_get(5)?,
                        maximum: row.try_get(6)?,
                    }),
                    row.try_get(7)?,
                )
            } else {
                (None, None)
            };
            let mut group = MeasureGroup {
                drill: None,
                key: row.try_get(0)?,
                parent_record: if parent.is_some() {
                    row.try_get("report_id")?
                } else {
                    None
                },
                records,
                values,
                range,
            };
            if records > 0 {
                group.drill = Some(drill::mark(&group)?);
            }
            groups.push(group);
        }
        let (mirrors, paired_publication) = report_mirrors(tx, table, parent).await?;
        Ok(GroupedMeasures {
            mirrors,
            paired_publication,
            series,
            parent_relationship: parent.map(|r| r.id),
            group_by,
            measure,
            truncated: rows.len() > LIMIT,
            groups,
        })
    }
}
