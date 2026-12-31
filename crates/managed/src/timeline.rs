// The visible interval is half-open. A record's end date is inclusive.
use crate::*;
use chrono::NaiveDate;
use serde::Serialize;
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct TimelinePage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dependencies: Option<dependencies::TimelineDependencies>,
    pub matches: i64,
    pub missing: i64,
    pub reversed: i64,
    pub page: i64,
    pub size: i64,
}

impl layout::Plan {
    pub(crate) async fn timeline(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        field: Uuid,
        q: &views::ViewQuery,
    ) -> Result<(RecordPage, TimelinePage), ServiceError> {
        use ServiceError::InvalidInput as Invalid;
        let get = |id| {
            table
                .fields
                .iter()
                .find(|f| f.id.0 == id)
                .ok_or(ServiceError::Forbidden)
        };
        let from = get(field)?;
        let to = get(q.finish.unwrap_or(field))?;
        let days = q.days.ok_or(Invalid)?;
        let raw = q.start.as_deref().ok_or(Invalid)?;
        let start = NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| Invalid)?;
        if from.kind != FieldKind::Date
            || to.kind != FieldKind::Date
            || q.finish == Some(field)
            || !matches!(days, 7 | 28 | 84)
            || raw.len() != 10
            || raw.starts_with("0000")
            || start.to_string() != raw
        {
            return Err(Invalid);
        }
        let group = if let Some(id) = q.timeline_group {
            let f = get(id)?;
            if !matches!(
                f.kind,
                FieldKind::SingleSelect | FieldKind::Checkbox | FieldKind::Text
            ) {
                return Err(Invalid);
            }
            format!("{} NULLS LAST,", column(f.id))
        } else {
            String::new()
        };
        let first = column(from.id);
        let last = column(to.id);
        let name = physical(table.id);
        let missing = format!("({first} IS NULL OR {last} IS NULL)");
        let reversed = format!("({last} < {first})");
        let overlaps =
            format!("({first} <= {last} AND {first} < $2::date + $3::integer AND {last} >= $2)");
        let predicate = format!("$1::jsonb IS NOT NULL AND ({})", self.predicate);
        let sql = format!(
            "SELECT count(*) FILTER (WHERE {overlaps}),count(*) FILTER (WHERE {missing}),count(*) FILTER (WHERE {reversed}) FROM {name} WHERE {predicate}"
        );
        let (matches, missing_count, reversed_count): (i64, i64, i64) =
            sqlx::query_as(sqlx::AssertSqlSafe(sql))
                .bind(&self.params)
                .bind(start)
                .bind(days as i32)
                .fetch_one(&mut **tx)
                .await?;
        let issues = q.issues.unwrap_or(false);
        let total = if issues {
            missing_count + reversed_count
        } else {
            matches
        };
        let size = 50i64;
        let page = i64::from(q.timeline_page.unwrap_or(0)).min((total - 1).max(0) / size);
        // Select IDs before projecting attachments and calculating derived values.
        let sql = format!(
            "WITH slice AS MATERIALIZED (
        SELECT id FROM {name} WHERE {predicate}
        AND CASE WHEN $4::boolean THEN ({missing} OR {reversed}) ELSE {overlaps} END
        ORDER BY {group}{} LIMIT $5 OFFSET $6)
        SELECT {} AS record FROM {name} JOIN slice USING(id) ORDER BY {group}{}",
            self.order,
            records::projection(table),
            self.order
        );
        let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(&self.params)
            .bind(start)
            .bind(days as i32)
            .bind(issues)
            .bind(size)
            .bind(page * size)
            .fetch_all(&mut **tx)
            .await?;
        let mut records = rows
            .into_iter()
            .map(records::decode)
            .collect::<Result<Vec<_>, _>>()?;
        jobs::calculate_or_cached(tx, table, &mut records).await?;
        Ok((
            RecordPage {
                records,
                next_cursor: None,
            },
            TimelinePage {
                dependencies: None,
                matches,
                missing: missing_count,
                reversed: reversed_count,
                page,
                size,
            },
        ))
    }
}
