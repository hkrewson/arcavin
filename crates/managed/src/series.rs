// Calendar dates are civil dates. Only the current-period anchor uses a time zone.
use crate::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Period {
    Day,
    Week,
    Month,
    Quarter,
    Year,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct TimeSeries {
    pub period: Period,
    pub periods: u32,
    // Without a zone the window ends at the latest matching non-null date.
    pub time_zone: Option<String>,
}

impl TimeSeries {
    pub(crate) async fn validate(
        &self,
        tx: &mut Transaction<'_, Postgres>,
    ) -> Result<(), ServiceError> {
        if !(1..=100).contains(&self.periods) {
            return Err(ServiceError::InvalidInput);
        }
        if let Some(zone) = &self.time_zone
            && (zone.len() > 100
                || (zone != "UTC" && !zone.contains('/'))
                || !sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT FROM pg_timezone_names WHERE name=$1)",
                )
                .bind(zone)
                .fetch_one(&mut **tx)
                .await?)
        {
            return Err(ServiceError::InvalidInput);
        }
        Ok(())
    }

    pub(crate) fn parts(&self) -> (&'static str, &'static str) {
        match self.period {
            Period::Day => ("day", "1 day"),
            Period::Week => ("week", "1 week"),
            Period::Month => ("month", "1 month"),
            Period::Quarter => ("quarter", "3 months"),
            Period::Year => ("year", "1 year"),
        }
    }
    pub(crate) fn sql(&self, source: &str, key: &str, columns: &[String]) -> String {
        let (part, step) = self.parts();
        // Aggregate before joining the calendar. Synthetic periods have no numeric observations.
        let metrics = columns
            .iter()
            .enumerate()
            .skip(2)
            .map(|(i, c)| format!(", {c} AS m{i}"))
            .collect::<String>();
        let values = (2..columns.len())
            .map(|i| format!(", m{i}"))
            .collect::<String>();
        format!("WITH buckets AS (
            SELECT date_trunc('{part}',{key}::timestamp) AS bucket, count(*) AS records {metrics}
            FROM {source} AND {key} IS NOT NULL GROUP BY 1
        ), anchor AS (
            SELECT CASE WHEN $2::text IS NULL THEN max(bucket)
              ELSE date_trunc('{part}',current_timestamp AT TIME ZONE $2) END AS last_period FROM buckets
        )
        SELECT to_char(t,'YYYY-MM-DD'),coalesce(records,0) {values}
        FROM anchor CROSS JOIN LATERAL generate_series(
          last_period - ($3::integer-1)*interval '{step}',last_period,interval '{step}') AS calendar(t)
        LEFT JOIN buckets ON bucket=t ORDER BY t")
    }
}
