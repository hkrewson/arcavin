// Calendar days are civil dates. The final bucket holds undated records.
use crate::*;
use chrono::NaiveDate;
use serde::Serialize;
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct CalendarPage {
    pub field: Uuid,
    pub start: String,
    pub counts: Vec<i64>,
    pub day: u32,
    pub agenda: i64,
    pub size: i64,
}

impl layout::Plan {
    pub(crate) async fn calendar(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        field: Uuid,
        q: &views::ViewQuery,
    ) -> Result<(RecordPage, CalendarPage), ServiceError> {
        use ServiceError::InvalidInput as Invalid;
        let f = table
            .fields
            .iter()
            .find(|f| f.id.0 == field)
            .ok_or(ServiceError::Forbidden)?;
        let days = q.days.ok_or(Invalid)?;
        let day = q.day.ok_or(Invalid)?;
        let raw = q.start.as_deref().ok_or(Invalid)?;
        let start = NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| Invalid)?;
        if f.kind != FieldKind::Date
            || !matches!(days, 7 | 28 | 35 | 42)
            || day > days
            || raw.len() != 10
            || raw.starts_with("0000")
            || start.to_string() != raw
        {
            return Err(Invalid);
        }
        let name = physical(table.id);
        let col = column(f.id);
        let size = 25i64;
        // Rank IDs once under the saved sort. Fetch two previews per other day
        // and clamp the selected page when the last item moves or disappears.
        let sql = format!(
            "WITH ranked AS (
 SELECT id, coalesce({col}-$2::date,$3::integer) AS bucket,
 count(*) OVER (PARTITION BY {col}) AS total,
 row_number() OVER (PARTITION BY {col} ORDER BY {})-1 AS pos
 FROM {name} WHERE $1::jsonb IS NOT NULL AND ({}) AND
 ({col} IS NULL OR ({col}>=$2 AND {col}<$2+$3))
 )
 SELECT {} AS record,bucket,total FROM ranked JOIN {name} USING(id)
 WHERE CASE WHEN bucket=$4 THEN pos/$5::bigint=least($6::bigint,(total-1)/$5) ELSE pos<2 END
 ORDER BY bucket,pos",
            self.order,
            self.predicate,
            records::projection(table)
        );
        let requested = i64::from(q.agenda.unwrap_or(0));
        let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(&self.params)
            .bind(start)
            .bind(days as i32)
            .bind(day as i32)
            .bind(size)
            .bind(requested)
            .fetch_all(&mut **tx)
            .await?;
        let mut counts = vec![0i64; days as usize + 1];
        let mut records = Vec::with_capacity(rows.len());
        for row in rows {
            let index = row.try_get::<i32, _>("bucket")? as usize;
            counts[index] = row.try_get("total")?;
            records.push(records::decode(row)?);
        }
        jobs::calculate_or_cached(tx, table, &mut records).await?;
        let agenda = requested.min(counts[day as usize].saturating_sub(1).max(0) / size);
        Ok((
            RecordPage {
                records,
                next_cursor: None,
            },
            CalendarPage {
                field,
                start: raw.into(),
                counts,
                day,
                agenda,
                size,
            },
        ))
    }
}
